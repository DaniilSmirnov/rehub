// Package adbtest is a fake adb server with one device, for tests: shell
// commands answer from a function, files pushed over sync stay in memory, and
// track-devices reports the device list.
package adbtest

import (
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
)

// File is a file pushed to the fake device.
type File struct {
	Data []byte
	Mode uint32
}

// Server is a fake adb server.
type Server struct {
	Addr   string
	Serial string
	// Shell answers a shell command; ok false fails the service
	Shell func(command string) (out string, ok bool)
	// KeepOpen keeps a shell command running (its connection open) until the
	// client closes it, like a server started over adb
	KeepOpen func(command string) bool
	// Local handles a socket the client opens (localabstract:…); nil fails it
	Local func(address string, conn net.Conn) bool
	// Host answers another host request (host:connect:…); nil fails it
	Host func(request string) (reply string, ok bool)

	listener net.Listener
	mu       sync.Mutex
	files    map[string]File
	trackers []net.Conn
	devices  string
}

// Start listens on a free port and reports serial as a usable device.
func Start(serial string) (*Server, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	s := &Server{Addr: listener.Addr().String(), Serial: serial, listener: listener,
		files: map[string]File{}, devices: serial + "\tdevice\n"}
	go s.accept()
	return s, nil
}

func (s *Server) Close() {
	s.listener.Close()
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.trackers {
		c.Close()
	}
}

// Put stores a file on the fake device.
func (s *Server) Put(path string, data []byte, mode uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.files[path] = File{Data: data, Mode: mode}
}

// File returns a pushed file.
func (s *Server) File(path string) (File, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, ok := s.files[path]
	return f, ok
}

// SetDevices changes the list that track-devices reports ("serial\tstate\n"…).
func (s *Server) SetDevices(list string) {
	s.mu.Lock()
	s.devices = list
	trackers := append([]net.Conn(nil), s.trackers...)
	s.mu.Unlock()
	for _, c := range trackers {
		fmt.Fprintf(c, "%04x%s", len(list), list)
	}
}

func (s *Server) accept() {
	for {
		conn, err := s.listener.Accept()
		if err != nil {
			return
		}
		go s.serve(conn)
	}
}

func readRequest(r io.Reader) (string, error) {
	length := make([]byte, 4)
	if _, err := io.ReadFull(r, length); err != nil {
		return "", err
	}
	n, err := strconv.ParseUint(string(length), 16, 32)
	if err != nil {
		return "", err
	}
	body := make([]byte, n)
	_, err = io.ReadFull(r, body)
	return string(body), err
}

func fail(conn net.Conn, message string) {
	fmt.Fprintf(conn, "FAIL%04x%s", len(message), message)
}

func (s *Server) serve(conn net.Conn) {
	keep := false
	defer func() {
		if !keep {
			conn.Close()
		}
	}()
	req, err := readRequest(conn)
	if err != nil {
		return
	}
	if req == "host:track-devices" {
		conn.Write([]byte("OKAY"))
		s.mu.Lock()
		s.trackers = append(s.trackers, conn)
		list := s.devices
		s.mu.Unlock()
		fmt.Fprintf(conn, "%04x%s", len(list), list)
		keep = true
		return
	}
	if req == "host:devices" {
		s.mu.Lock()
		list := s.devices
		s.mu.Unlock()
		fmt.Fprintf(conn, "OKAY%04x%s", len(list), list)
		return
	}
	if !strings.HasPrefix(req, "host:transport:") {
		if s.Host == nil {
			fail(conn, "unknown host service")
			return
		}
		reply, ok := s.Host(req)
		if !ok {
			fail(conn, reply)
			return
		}
		fmt.Fprintf(conn, "OKAY%04x%s", len(reply), reply)
		return
	}
	if req != "host:transport:"+s.Serial {
		fail(conn, "device '"+strings.TrimPrefix(req, "host:transport:")+"' not found")
		return
	}
	conn.Write([]byte("OKAY"))
	service, err := readRequest(conn)
	if err != nil {
		return
	}
	switch {
	case strings.HasPrefix(service, "shell:"):
		if s.Shell == nil {
			fail(conn, "closed")
			return
		}
		command := strings.TrimPrefix(service, "shell:")
		out, ok := s.Shell(command)
		if !ok {
			fail(conn, "closed")
			return
		}
		conn.Write([]byte("OKAY" + out))
		if s.KeepOpen != nil && s.KeepOpen(command) {
			io.Copy(io.Discard, conn)
		}
	case service == "sync:":
		conn.Write([]byte("OKAY"))
		s.sync(conn)
	default:
		if s.Local == nil {
			fail(conn, "closed")
			return
		}
		conn.Write([]byte("OKAY"))
		keep = s.Local(service, conn)
	}
}

func (s *Server) sync(conn net.Conn) {
	header := make([]byte, 8)
	for {
		if _, err := io.ReadFull(conn, header); err != nil {
			return
		}
		id, n := string(header[:4]), binary.LittleEndian.Uint32(header[4:])
		payload := make([]byte, n)
		if id != "DONE" {
			if _, err := io.ReadFull(conn, payload); err != nil {
				return
			}
		}
		switch id {
		case "STAT":
			s.mu.Lock()
			f, ok := s.files[string(payload)]
			s.mu.Unlock()
			answer := make([]byte, 16)
			copy(answer, "STAT")
			if ok {
				binary.LittleEndian.PutUint32(answer[4:], 0o100000|f.Mode)
				binary.LittleEndian.PutUint32(answer[8:], uint32(len(f.Data)))
			}
			conn.Write(answer)
		case "LIST":
			dir := strings.TrimSuffix(string(payload), "/") + "/"
			s.mu.Lock()
			for name, f := range s.files {
				rest, ok := strings.CutPrefix(name, dir)
				if !ok || strings.Contains(rest, "/") {
					continue
				}
				dent := make([]byte, 20)
				copy(dent, "DENT")
				binary.LittleEndian.PutUint32(dent[4:], 0o100000|f.Mode)
				binary.LittleEndian.PutUint32(dent[8:], uint32(len(f.Data)))
				binary.LittleEndian.PutUint32(dent[16:], uint32(len(rest)))
				conn.Write(append(dent, rest...))
			}
			s.mu.Unlock()
			conn.Write([]byte("DONE\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00"))
		case "RECV":
			s.mu.Lock()
			f, ok := s.files[string(payload)]
			s.mu.Unlock()
			if !ok {
				msg := "No such file or directory"
				head := []byte("FAIL\x00\x00\x00\x00")
				binary.LittleEndian.PutUint32(head[4:], uint32(len(msg)))
				conn.Write(append(head, msg...))
				continue
			}
			head := []byte("DATA\x00\x00\x00\x00")
			binary.LittleEndian.PutUint32(head[4:], uint32(len(f.Data)))
			conn.Write(append(head, f.Data...))
			conn.Write([]byte("DONE\x00\x00\x00\x00"))
		case "SEND":
			path, modeText, _ := strings.Cut(string(payload), ",")
			mode, _ := strconv.Atoi(modeText)
			var data []byte
			for {
				if _, err := io.ReadFull(conn, header); err != nil {
					return
				}
				n := binary.LittleEndian.Uint32(header[4:])
				if string(header[:4]) == "DONE" {
					break
				}
				chunk := make([]byte, n)
				if _, err := io.ReadFull(conn, chunk); err != nil {
					return
				}
				data = append(data, chunk...)
			}
			s.mu.Lock()
			s.files[path] = File{Data: data, Mode: uint32(mode)}
			s.mu.Unlock()
			conn.Write([]byte("OKAY\x00\x00\x00\x00"))
		default:
			return
		}
	}
}
