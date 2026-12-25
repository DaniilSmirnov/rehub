package adbbridge

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net"
	"sync"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
)

const (
	authToken        = 1
	authSignature    = 2
	authRSAPublicKey = 3
	tokenLength      = 20
)

// Options configure a bridge for one device.
type Options struct {
	// Reaches the device through the local adb server
	ADB *adb.Client
	// The CNXN banner: "device::ro.product.name=…;ro.product.model=…;ro.product.device=…;"
	Banner string
	// Decides whether a key whose signature checked out may connect
	Auth func(key *PublicKey) error
	// Keys accepted on their signature alone, as a device accepts the keys in
	// its adb_keys: the client then reports "connected" instead of sending its
	// public key and failing to authenticate
	KnownKeys func() []*PublicKey
	// Called on every packet of a client
	OnActivity func()
	// Opens minirev on the device (localabstract:minirev); nil refuses adb reverse
	Minirev func(ctx context.Context) (net.Conn, error)
	Log     *slog.Logger
}

// Server accepts remote adb clients for one device.
type Server struct {
	opts     Options
	listener net.Listener
	ctx      context.Context
	cancel   context.CancelFunc
	mu       sync.Mutex
	conns    map[*Conn]struct{}
	wg       sync.WaitGroup
}

// Listen starts accepting clients on addr.
func Listen(addr string, opts Options) (*Server, error) {
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{opts: opts, listener: listener, ctx: ctx, cancel: cancel, conns: map[*Conn]struct{}{}}
	s.wg.Add(1)
	go s.accept()
	return s, nil
}

// Addr is where the server listens.
func (s *Server) Addr() net.Addr { return s.listener.Addr() }

func (s *Server) accept() {
	defer s.wg.Done()
	for {
		raw, err := s.listener.Accept()
		if err != nil {
			return
		}
		if tcp, ok := raw.(*net.TCPConn); ok {
			tcp.SetNoDelay(true)
		}
		c := newConn(s, raw)
		s.mu.Lock()
		s.conns[c] = struct{}{}
		s.mu.Unlock()
		s.opts.Log.Info("new remote ADB connection", "from", raw.RemoteAddr())
		s.wg.Add(1)
		go func() {
			defer s.wg.Done()
			c.run()
			s.mu.Lock()
			delete(s.conns, c)
			s.mu.Unlock()
		}()
	}
}

// Close stops listening and ends every connection.
func (s *Server) Close() {
	s.listener.Close()
	s.cancel()
	s.mu.Lock()
	conns := make([]*Conn, 0, len(s.conns))
	for c := range s.conns {
		conns = append(conns, c)
	}
	s.mu.Unlock()
	for _, c := range conns {
		c.end()
	}
	s.wg.Wait()
}

type service interface {
	handle(p *Packet)
	end()
}

// Conn is one remote adb client.
type Conn struct {
	s          *Server
	raw        net.Conn
	wmu        sync.Mutex
	mu         sync.Mutex
	ended      bool
	authorized bool
	version    uint32
	maxPayload uint32
	token      []byte
	signature  []byte
	syncToken  counter
	ids        counter
	services   map[uint32]service
	reverse    *reverseSession
}

func newConn(s *Server, raw net.Conn) *Conn {
	c := &Conn{s: s, raw: raw, version: 1, maxPayload: 4096, services: map[uint32]service{}}
	c.reverse = newReverseSession(c)
	return c
}

func (c *Conn) write(b []byte) {
	c.wmu.Lock()
	defer c.wmu.Unlock()
	c.raw.Write(b)
}

func (c *Conn) nextID() uint32 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.ids.next()
}

func (c *Conn) payload() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return int(c.maxPayload)
}

func (c *Conn) insert(id uint32, svc service) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.ended || c.services[id] != nil {
		return false
	}
	c.services[id] = svc
	return true
}

func (c *Conn) remove(id uint32, svc service) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.services[id] == svc {
		delete(c.services, id)
	}
}

func (c *Conn) end() {
	c.mu.Lock()
	if c.ended {
		c.mu.Unlock()
		return
	}
	c.ended = true
	services := c.services
	c.services = map[uint32]service{}
	c.mu.Unlock()
	c.raw.Close()
	c.reverse.end()
	for _, svc := range services {
		svc.end()
	}
}

func (c *Conn) run() {
	defer c.end()
	for {
		p, err := ReadPacket(c.raw)
		if err != nil {
			return
		}
		if c.s.opts.OnActivity != nil {
			c.s.opts.OnActivity()
		}
		if err := c.handle(p); err != nil {
			c.s.opts.Log.Warn("closing remote ADB connection", "err", err)
			return
		}
	}
}

var errUnauthorized = errors.New("unauthorized access")

func (c *Conn) handle(p *Packet) error {
	switch p.Command {
	case ASync:
		c.write(Assemble(ASync, 1, c.syncToken.next(), nil))
	case ACnxn:
		token := make([]byte, tokenLength)
		rand.Read(token)
		c.mu.Lock()
		c.version = swap32(p.Arg0)
		c.maxPayload = min(0xffff, p.Arg1)
		c.token = token
		c.mu.Unlock()
		c.write(Assemble(AAuth, authToken, 0, token))
	case AAuth:
		return c.auth(p)
	case AOpen:
		if !c.isAuthorized() {
			return errUnauthorized
		}
		if len(p.Data) < 2 {
			return errors.New("empty service name")
		}
		name := serviceName(p.Data)
		if isReverse(name) {
			go c.reverse.serve(p.Arg0, name)
			return nil
		}
		f := &forward{c: c, localID: c.nextID(), remoteID: p.Arg0, ack: make(chan struct{}, 1), done: make(chan struct{})}
		if !c.insert(f.localID, f) {
			return errors.New("remote id already in use")
		}
		go f.open(name)
	case AOkay, AWrte, AClse:
		if !c.isAuthorized() {
			return errUnauthorized
		}
		c.mu.Lock()
		svc := c.services[p.Arg1]
		c.mu.Unlock()
		if svc != nil {
			svc.handle(p)
		}
	default:
		return errors.New("unknown command")
	}
	return nil
}

func (c *Conn) isAuthorized() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.authorized
}

func (c *Conn) accept() {
	c.mu.Lock()
	c.authorized = true
	version, payload := c.version, c.maxPayload
	c.mu.Unlock()
	c.write(Assemble(ACnxn, swap32(version), payload, append([]byte(c.s.opts.Banner), 0)))
}

func (c *Conn) auth(p *Packet) error {
	c.mu.Lock()
	token := c.token
	c.mu.Unlock()
	switch p.Arg0 {
	case authSignature:
		c.mu.Lock()
		if c.signature == nil {
			c.signature = p.Data
		}
		signature := c.signature
		c.mu.Unlock()
		if c.s.opts.KnownKeys != nil && token != nil {
			for _, key := range c.s.opts.KnownKeys() {
				if key.Verify(token, signature) {
					c.accept()
					return nil
				}
			}
		}
		c.write(Assemble(AAuth, authToken, 0, token))
	case authRSAPublicKey:
		c.mu.Lock()
		signature := c.signature
		c.mu.Unlock()
		if signature == nil {
			return errors.New("public key sent before signature")
		}
		if len(p.Data) < 2 {
			return errors.New("empty RSA public key")
		}
		key, err := ParsePublicKey(string(p.Data[:len(p.Data)-1]))
		if err != nil {
			return err
		}
		if token == nil || !key.Verify(token, signature) {
			return errors.New("signature mismatch")
		}
		if c.s.opts.Auth != nil {
			if err := c.s.opts.Auth(key); err != nil {
				return err
			}
		}
		c.accept()
	default:
		return errors.New("unknown authentication method")
	}
	return nil
}

// serviceName strips every trailing NUL, as AOSP does
func serviceName(data []byte) string {
	end := len(data)
	for end > 0 && data[end-1] == 0 {
		end--
	}
	return string(data[:end])
}

// forward relays one stream to the device (adbkit's tcpusb Service).
type forward struct {
	c                 *Conn
	localID, remoteID uint32
	mu                sync.Mutex
	dev               net.Conn
	opened, ended     bool
	ack               chan struct{}
	done              chan struct{}
}

func (f *forward) open(name string) {
	dev, err := f.c.s.opts.ADB.Open(f.c.s.ctx, name)
	if err != nil {
		f.end()
		return
	}
	f.mu.Lock()
	if f.ended {
		f.mu.Unlock()
		dev.Close()
		return
	}
	f.dev = dev
	f.opened = true
	f.mu.Unlock()
	f.c.write(Assemble(AOkay, f.localID, f.remoteID, nil))
	buf := make([]byte, f.c.payload())
	for {
		n, err := dev.Read(buf)
		if n > 0 {
			f.c.write(Assemble(AWrte, f.localID, f.remoteID, buf[:n]))
			select {
			case <-f.ack:
			case <-f.done:
				return
			}
		}
		if err != nil {
			f.end()
			return
		}
	}
}

func (f *forward) handle(p *Packet) {
	f.mu.Lock()
	dev, ended := f.dev, f.ended
	f.mu.Unlock()
	if ended {
		return
	}
	if dev == nil {
		// A packet before the stream is open
		f.end()
		return
	}
	switch p.Command {
	case AOkay:
		select {
		case f.ack <- struct{}{}:
		default:
		}
	case AWrte:
		dev.Write(p.Data)
		f.c.write(Assemble(AOkay, f.localID, f.remoteID, nil))
	case AClse:
		f.end()
	}
}

func (f *forward) end() {
	f.mu.Lock()
	if f.ended {
		f.mu.Unlock()
		return
	}
	f.ended = true
	dev, opened := f.dev, f.opened
	f.mu.Unlock()
	close(f.done)
	if dev != nil {
		dev.Close()
	}
	local := f.localID
	if !opened {
		// Zero can only mean a failed open
		local = 0
	}
	f.c.write(Assemble(AClse, local, f.remoteID, nil))
	f.c.remove(f.localID, f)
}
