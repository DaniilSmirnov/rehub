package adbbridge

import (
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

// adb reverse, answered by the bridge itself (lib/units/device/plugins/adb-reverse).
// Relaying reverse: to the provider's adb server would bind the forward on
// the provider host's loopback instead of the user's machine. Each bound
// forward gets a minirev stream: minirev listens on the device port and frames
// every connection as [connId u16][length u16][data]; length 0 ends one.

const reversePrefix = "reverse:"

func isReverse(name string) bool { return strings.HasPrefix(name, reversePrefix) }

type commandKind int

const (
	cmdBind commandKind = iota
	cmdUnbind
	cmdUnbindAll
	cmdList
	cmdUnknown
	cmdBadForward
	cmdBadKillforward
	cmdRebindRefused
	cmdUnsupported
	cmdListenerNotFound
)

type command struct {
	kind       commandKind
	remote     string
	local      string
	spec       string
	devicePort int
}

// forwards is one session's mirror of the user's reverse list, in bind order.
type forwards struct {
	remotes []string
	local   map[string]string
}

func (f *forwards) set(remote, local string) {
	if f.local == nil {
		f.local = map[string]string{}
	}
	if _, ok := f.local[remote]; !ok {
		f.remotes = append(f.remotes, remote)
	}
	f.local[remote] = local
}

func (f *forwards) delete(remote string) bool {
	if _, ok := f.local[remote]; !ok {
		return false
	}
	delete(f.local, remote)
	for i, r := range f.remotes {
		if r == remote {
			f.remotes = append(f.remotes[:i], f.remotes[i+1:]...)
			break
		}
	}
	return true
}

var digits = regexp.MustCompile(`^\d+$`)

func portFromSpec(spec string) int {
	rest, ok := strings.CutPrefix(spec, "tcp:")
	if !ok || !digits.MatchString(rest) {
		return 0
	}
	port, err := strconv.Atoi(rest)
	if err != nil || port < 1 || port > 65535 {
		return 0
	}
	return port
}

func (f *forwards) exec(name string) command {
	rest, ok := strings.CutPrefix(name, reversePrefix)
	if !ok {
		return command{kind: cmdUnknown}
	}
	switch {
	case rest == "killforward-all":
		f.remotes, f.local = nil, nil
		return command{kind: cmdUnbindAll}
	case rest == "list-forward":
		return command{kind: cmdList}
	case strings.HasPrefix(rest, "killforward:"):
		remote := strings.TrimPrefix(rest, "killforward:")
		if remote == "" || strings.Contains(remote, ";") {
			return command{kind: cmdBadKillforward, spec: remote}
		}
		if !f.delete(remote) {
			return command{kind: cmdListenerNotFound, remote: remote}
		}
		return command{kind: cmdUnbind, remote: remote}
	case strings.HasPrefix(rest, "forward:"):
		spec := strings.TrimPrefix(rest, "forward:")
		norebind := false
		if s, ok := strings.CutPrefix(spec, "norebind:"); ok {
			norebind, spec = true, s
		}
		pieces := strings.Split(spec, ";")
		if len(pieces) != 2 || pieces[0] == "" || pieces[1] == "" || strings.HasPrefix(pieces[1], "*") {
			return command{kind: cmdBadForward, spec: spec}
		}
		remote, local := pieces[0], pieces[1]
		if _, bound := f.local[remote]; norebind && bound {
			return command{kind: cmdRebindRefused, remote: remote}
		}
		port := portFromSpec(remote)
		if port == 0 {
			return command{kind: cmdUnsupported, remote: remote}
		}
		f.set(remote, local)
		return command{kind: cmdBind, remote: remote, local: local, devicePort: port}
	}
	return command{kind: cmdUnknown}
}

func protocolString(s string) []byte { return []byte(fmt.Sprintf("%04x%s", len(s), s)) }

func fail(reason string) []byte { return append([]byte("FAIL"), protocolString(reason)...) }

// reply is what a device answers to a reverse command (adb.cpp handle_forward_request).
func (f *forwards) reply(cmd command) []byte {
	switch cmd.kind {
	case cmdBind, cmdUnbind, cmdUnbindAll:
		return []byte("OKAY")
	case cmdList:
		var b strings.Builder
		for _, remote := range f.remotes {
			fmt.Fprintf(&b, "(reverse) %s %s\n", remote, f.local[remote])
		}
		return protocolString(b.String())
	case cmdBadForward:
		return fail("bad forward: " + cmd.spec)
	case cmdBadKillforward:
		return fail("bad killforward: " + cmd.spec)
	case cmdRebindRefused:
		return fail("cannot rebind existing socket")
	case cmdListenerNotFound:
		return fail(fmt.Sprintf("listener '%s' not found", cmd.remote))
	case cmdUnsupported:
		return fail("cannot bind listener: only tcp: specs are supported on this device")
	}
	return fail("not a reverse forwarding command")
}

type reverseSession struct {
	c     *Conn
	mu    sync.Mutex
	fw    forwards
	bound map[string]*reverseManager
}

func newReverseSession(c *Conn) *reverseSession {
	return &reverseSession{c: c, bound: map[string]*reverseManager{}}
}

func (r *reverseSession) resolve(remote string) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.fw.local[remote]
}

// serve answers one reverse: open with what adbd sends: OKAY, the reply, CLSE.
func (r *reverseSession) serve(theirID uint32, name string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	cmd := r.fw.exec(name)
	var reply []byte
	// A rebind keeps its listener: the manager resolves the target per connection
	if _, bound := r.bound[cmd.remote]; cmd.kind == cmdBind && !bound {
		// The listener goes up before the user hears OKAY, as on a device
		conn, err := r.open(cmd.devicePort)
		if err != nil {
			r.fw.exec(reversePrefix + "killforward:" + cmd.remote)
			reply = fail("cannot bind listener: " + err.Error())
		} else {
			m := &reverseManager{s: r, remote: cmd.remote, conn: conn, streams: map[uint16]*reverseStream{}}
			r.bound[cmd.remote] = m
			go m.read()
		}
	}
	switch cmd.kind {
	case cmdUnbind:
		if m := r.bound[cmd.remote]; m != nil {
			m.end()
			delete(r.bound, cmd.remote)
		}
	case cmdUnbindAll:
		for remote, m := range r.bound {
			m.end()
			delete(r.bound, remote)
		}
	}
	if reply == nil {
		reply = r.fw.reply(cmd)
	}
	localID := r.c.nextID()
	r.c.write(Assemble(AOkay, localID, theirID, nil))
	r.c.write(Assemble(AWrte, localID, theirID, reply))
	r.c.write(Assemble(AClse, localID, theirID, nil))
}

func (r *reverseSession) open(port int) (net.Conn, error) {
	if r.c.s.opts.Minirev == nil {
		return nil, fmt.Errorf("adb reverse is not available")
	}
	conn, err := r.c.s.opts.Minirev(r.c.s.ctx)
	if err != nil {
		return nil, err
	}
	var header [4]byte
	binary.LittleEndian.PutUint16(header[2:], uint16(port))
	if _, err := conn.Write(header[:]); err != nil {
		conn.Close()
		return nil, err
	}
	return conn, nil
}

func (r *reverseSession) end() {
	r.mu.Lock()
	defer r.mu.Unlock()
	for remote, m := range r.bound {
		m.end()
		delete(r.bound, remote)
	}
}

// reverseManager carries the connections of one bound forward.
type reverseManager struct {
	s       *reverseSession
	remote  string
	conn    net.Conn
	wmu     sync.Mutex
	mu      sync.Mutex
	ended   bool
	streams map[uint16]*reverseStream
}

func (m *reverseManager) read() {
	defer m.end()
	var header [4]byte
	for {
		if _, err := io.ReadFull(m.conn, header[:]); err != nil {
			return
		}
		id := binary.LittleEndian.Uint16(header[0:])
		length := binary.LittleEndian.Uint16(header[2:])
		var data []byte
		if length > 0 {
			data = make([]byte, length)
			if _, err := io.ReadFull(m.conn, data); err != nil {
				return
			}
		}
		m.packet(id, data)
	}
}

func (m *reverseManager) packet(id uint16, data []byte) {
	// Resolved first: the session lock is never taken under the manager's
	local := m.s.resolve(m.remote)
	m.mu.Lock()
	if m.ended {
		m.mu.Unlock()
		return
	}
	stream := m.streams[id]
	if stream == nil {
		if local == "" {
			m.mu.Unlock()
			return
		}
		stream = &reverseStream{m: m, connID: id, localID: m.s.c.nextID(), spec: local, needAck: true}
		m.streams[id] = stream
		m.mu.Unlock()
		if !m.s.c.insert(stream.localID, stream) {
			return
		}
		m.s.c.write(Assemble(AOpen, stream.localID, 0, append([]byte(local), 0)))
	} else {
		m.mu.Unlock()
	}
	if data != nil {
		stream.fromDevice(data)
	} else {
		stream.fromDeviceEnd()
	}
}

func (m *reverseManager) toDevice(id uint16, data []byte) {
	frame := make([]byte, 4+len(data))
	binary.LittleEndian.PutUint16(frame[0:], id)
	binary.LittleEndian.PutUint16(frame[2:], uint16(len(data)))
	copy(frame[4:], data)
	m.wmu.Lock()
	defer m.wmu.Unlock()
	m.conn.Write(frame)
}

func (m *reverseManager) end() {
	m.mu.Lock()
	if m.ended {
		m.mu.Unlock()
		return
	}
	m.ended = true
	streams := make([]*reverseStream, 0, len(m.streams))
	for _, s := range m.streams {
		streams = append(streams, s)
	}
	m.mu.Unlock()
	// minirev drops every connection of the port with its stream
	m.conn.Close()
	for _, s := range streams {
		s.end()
	}
}

// reverseStream is one connection a device app made to a reversed port,
// opened towards the user's adb server.
type reverseStream struct {
	m                  *reverseManager
	connID             uint16
	localID, remoteID  uint32
	spec               string
	mu                 sync.Mutex
	opened, needAck    bool
	ended, deviceEnded bool
	pending            [][]byte
}

func (s *reverseStream) handle(p *Packet) {
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return
	}
	switch p.Command {
	case AOkay:
		s.remoteID = p.Arg0
		s.opened = true
		s.needAck = false
		s.mu.Unlock()
		s.tryPush()
	case AClse:
		s.mu.Unlock()
		s.end()
	case AWrte:
		local, remote := s.localID, s.remoteID
		s.mu.Unlock()
		if len(p.Data) > 0 {
			s.m.toDevice(s.connID, p.Data)
		}
		s.m.s.c.write(Assemble(AOkay, local, remote, nil))
	default:
		s.mu.Unlock()
	}
}

func (s *reverseStream) fromDevice(data []byte) {
	s.mu.Lock()
	s.pending = append(s.pending, data)
	s.mu.Unlock()
	s.tryPush()
}

func (s *reverseStream) fromDeviceEnd() {
	s.mu.Lock()
	s.deviceEnded = true
	s.mu.Unlock()
	s.tryPush()
}

func (s *reverseStream) tryPush() {
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return
	}
	if !s.needAck && len(s.pending) > 0 {
		max := s.m.s.c.payload()
		chunk := s.pending[0]
		if len(chunk) <= max {
			s.pending = s.pending[1:]
		} else {
			s.pending[0] = chunk[max:]
			chunk = chunk[:max]
		}
		s.needAck = true
		local, remote := s.localID, s.remoteID
		s.mu.Unlock()
		s.m.s.c.write(Assemble(AWrte, local, remote, chunk))
		s.mu.Lock()
	}
	done := s.deviceEnded && len(s.pending) == 0
	s.mu.Unlock()
	if done {
		s.end()
	}
}

func (s *reverseStream) end() {
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return
	}
	s.ended = true
	local := s.localID
	if !s.opened {
		local = 0
	}
	remote := s.remoteID
	s.mu.Unlock()
	s.m.toDevice(s.connID, nil)
	s.m.s.c.write(Assemble(AClse, local, remote, nil))
	s.m.s.c.remove(s.localID, s)
	s.m.mu.Lock()
	if s.m.streams[s.connID] == s {
		delete(s.m.streams, s.connID)
	}
	s.m.mu.Unlock()
}
