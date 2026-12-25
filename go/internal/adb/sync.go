package adb

import (
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"path"
	"strconv"
	"strings"
	"time"
)

// The sync service's DATA chunks may not exceed this.
const syncChunk = 64 * 1024

func syncRequest(w io.Writer, id string, payload []byte) error {
	header := make([]byte, 8)
	copy(header, id)
	binary.LittleEndian.PutUint32(header[4:], uint32(len(payload)))
	if _, err := w.Write(header); err != nil {
		return err
	}
	_, err := w.Write(payload)
	return err
}

func syncFail(r io.Reader, id []byte) error {
	if string(id) != "FAIL" {
		return fmt.Errorf("adb sync: unexpected answer %q", id)
	}
	var n uint32
	if err := binary.Read(r, binary.LittleEndian, &n); err != nil {
		return err
	}
	message := make([]byte, n)
	if _, err := io.ReadFull(r, message); err != nil {
		return err
	}
	return &Error{Message: string(message)}
}

// Push copies data to path on the device with the given permission bits
// (sync: SEND, DATA…, DONE).
func (c *Client) Push(ctx context.Context, data io.Reader, path string, mode os.FileMode) error {
	conn, err := c.Open(ctx, "sync:")
	if err != nil {
		return err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()

	if err := syncRequest(conn, "SEND", []byte(path+","+strconv.Itoa(int(mode.Perm())))); err != nil {
		return err
	}
	chunk := make([]byte, syncChunk)
	for {
		n, err := data.Read(chunk)
		if n > 0 {
			if err := syncRequest(conn, "DATA", chunk[:n]); err != nil {
				return err
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
	}
	done := make([]byte, 8)
	copy(done, "DONE")
	binary.LittleEndian.PutUint32(done[4:], uint32(time.Now().Unix()))
	if _, err := conn.Write(done); err != nil {
		return err
	}
	answer := make([]byte, 4)
	if _, err := io.ReadFull(conn, answer); err != nil {
		return err
	}
	if string(answer) == "OKAY" {
		return nil
	}
	return syncFail(conn, answer)
}

// PushFile pushes a local file.
func (c *Client) PushFile(ctx context.Context, src, path string, mode os.FileMode) error {
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	return c.Push(ctx, f, path, mode)
}

// Stat is what the sync service tells about a path; Mode is 0 when it does not
// exist.
type Stat struct {
	Mode  uint32
	Size  uint32
	MTime uint32
}

// Stat looks up path on the device (sync: STAT).
func (c *Client) Stat(ctx context.Context, path string) (Stat, error) {
	conn, err := c.Open(ctx, "sync:")
	if err != nil {
		return Stat{}, err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if err := syncRequest(conn, "STAT", []byte(path)); err != nil {
		return Stat{}, err
	}
	answer := make([]byte, 16)
	if _, err := io.ReadFull(conn, answer); err != nil {
		return Stat{}, err
	}
	if string(answer[:4]) != "STAT" {
		return Stat{}, fmt.Errorf("adb sync: unexpected answer %q", answer[:4])
	}
	return Stat{
		Mode:  binary.LittleEndian.Uint32(answer[4:]),
		Size:  binary.LittleEndian.Uint32(answer[8:]),
		MTime: binary.LittleEndian.Uint32(answer[12:]),
	}, nil
}

// Install pushes the apk at src and installs it with pm, replacing an
// installed version (adbkit's install).
func (c *Client) Install(ctx context.Context, src string, flags ...string) error {
	const temp = "/data/local/tmp/_install.apk"
	if err := c.PushFile(ctx, src, temp, 0o644); err != nil {
		return err
	}
	defer c.ShellOutput(context.WithoutCancel(ctx), Command("rm", "-f", temp))
	args := append([]string{"pm", "install", "-r"}, flags...)
	out, err := c.ShellOutput(ctx, Command(append(args, temp)...))
	if err != nil {
		return err
	}
	if !strings.Contains(string(out), "Success") {
		return fmt.Errorf("pm install %s: %s", path.Base(src), strings.TrimSpace(string(out)))
	}
	return nil
}

// Entry is a directory entry of the device (sync: LIST).
type Entry struct {
	Name  string
	Mode  uint32
	Size  uint32
	MTime time.Time
}

// List reads a directory of the device; "." and ".." are left out.
func (c *Client) List(ctx context.Context, dir string) ([]Entry, error) {
	conn, err := c.Open(ctx, "sync:")
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if err := syncRequest(conn, "LIST", []byte(dir)); err != nil {
		return nil, err
	}
	entries := []Entry{}
	header := make([]byte, 20)
	for {
		if _, err := io.ReadFull(conn, header[:4]); err != nil {
			return nil, err
		}
		switch string(header[:4]) {
		case "DONE":
			return entries, nil
		case "DENT":
			if _, err := io.ReadFull(conn, header[4:20]); err != nil {
				return nil, err
			}
			name := make([]byte, binary.LittleEndian.Uint32(header[16:]))
			if _, err := io.ReadFull(conn, name); err != nil {
				return nil, err
			}
			if n := string(name); n != "." && n != ".." {
				entries = append(entries, Entry{
					Name:  n,
					Mode:  binary.LittleEndian.Uint32(header[4:]),
					Size:  binary.LittleEndian.Uint32(header[8:]),
					MTime: time.Unix(int64(binary.LittleEndian.Uint32(header[12:])), 0),
				})
			}
		default:
			return nil, syncFail(conn, header[:4])
		}
	}
}

// Pull reads a file of the device (sync: RECV). The reader ends with the
// file; closing it ends the transfer.
func (c *Client) Pull(ctx context.Context, path string) (io.ReadCloser, error) {
	conn, err := c.Open(ctx, "sync:")
	if err != nil {
		return nil, err
	}
	if err := syncRequest(conn, "RECV", []byte(path)); err != nil {
		conn.Close()
		return nil, err
	}
	pr, pw := io.Pipe()
	go func() {
		defer conn.Close()
		header := make([]byte, 8)
		for {
			if _, err := io.ReadFull(conn, header); err != nil {
				pw.CloseWithError(err)
				return
			}
			n := binary.LittleEndian.Uint32(header[4:])
			switch string(header[:4]) {
			case "DATA":
				if _, err := io.CopyN(pw, conn, int64(n)); err != nil {
					pw.CloseWithError(err)
					return
				}
			case "DONE":
				pw.Close()
				return
			case "FAIL":
				message := make([]byte, n)
				io.ReadFull(conn, message)
				pw.CloseWithError(&Error{Message: string(message)})
				return
			default:
				pw.CloseWithError(fmt.Errorf("adb sync: unexpected answer %q", header[:4]))
				return
			}
		}
	}()
	return pr, nil
}

// Reboot restarts the device (reboot: service).
func (c *Client) Reboot(ctx context.Context) error {
	conn, err := c.Open(ctx, "reboot:")
	if err != nil {
		return err
	}
	defer conn.Close()
	io.Copy(io.Discard, conn)
	return nil
}
