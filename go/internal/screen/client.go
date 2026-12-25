package screen

import (
	"context"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// Client is one screen WebSocket. Sends never block the caller: they queue,
// and Buffered says how many bytes wait, like ws's bufferedAmount, so a stream
// can skip a client that falls behind.
type Client struct {
	ID   string
	Conn *websocket.Conn
	// Set once the token is checked
	Role Role
	// The query of the upgrade request
	Query map[string][]string

	mu       sync.Mutex
	cond     *sync.Cond
	queue    []outgoing
	closed   bool
	buffered atomic.Int64
	done     chan struct{}
	ctx      context.Context
	cancel   context.CancelFunc
	onClose  []func()
}

type outgoing struct {
	kind  websocket.MessageType
	data  []byte
	close *closeFrame
	sent  chan error
}

type closeFrame struct {
	code   websocket.StatusCode
	reason string
}

func newClient(id string, conn *websocket.Conn, query map[string][]string) *Client {
	ctx, cancel := context.WithCancel(context.Background())
	c := &Client{ID: id, Conn: conn, Query: query, done: make(chan struct{}), ctx: ctx, cancel: cancel}
	c.cond = sync.NewCond(&c.mu)
	go c.writeLoop()
	return c
}

func (c *Client) writeLoop() {
	defer c.finish()
	for {
		c.mu.Lock()
		for len(c.queue) == 0 && !c.closed {
			c.cond.Wait()
		}
		if len(c.queue) == 0 {
			c.mu.Unlock()
			return
		}
		item := c.queue[0]
		c.queue = c.queue[1:]
		c.mu.Unlock()

		var err error
		switch {
		case item.close != nil:
			err = c.Conn.Close(item.close.code, item.close.reason)
			c.reply(item, err)
			return
		default:
			ctx, cancel := context.WithTimeout(c.ctx, time.Minute)
			err = c.Conn.Write(ctx, item.kind, item.data)
			cancel()
			c.buffered.Add(-int64(len(item.data)))
		}
		c.reply(item, err)
		if err != nil {
			c.Conn.CloseNow()
			return
		}
	}
}

func (c *Client) reply(item outgoing, err error) {
	if item.sent != nil {
		item.sent <- err
	}
}

func (c *Client) finish() {
	c.mu.Lock()
	c.closed = true
	pending := c.queue
	c.queue = nil
	listeners := c.onClose
	c.onClose = nil
	c.mu.Unlock()
	for _, item := range pending {
		c.reply(item, context.Canceled)
	}
	c.cancel()
	close(c.done)
	for _, listener := range listeners {
		listener()
	}
}

func (c *Client) push(item outgoing) <-chan error {
	item.sent = make(chan error, 1)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		item.sent <- context.Canceled
		return item.sent
	}
	c.queue = append(c.queue, item)
	c.buffered.Add(int64(len(item.data)))
	c.cond.Signal()
	return item.sent
}

// SendText queues a text message. The channel gets the write's result.
func (c *Client) SendText(text string) <-chan error {
	return c.push(outgoing{kind: websocket.MessageText, data: []byte(text)})
}

// SendBinary queues a binary message. data must not change afterwards.
func (c *Client) SendBinary(data []byte) <-chan error {
	return c.push(outgoing{kind: websocket.MessageBinary, data: data})
}

// Ping sends a WebSocket ping and waits up to timeout for its pong; an error
// tells a dead peer. Someone must be reading the connection (ReadText).
func (c *Client) Ping(timeout time.Duration) error {
	ctx, cancel := context.WithTimeout(c.ctx, timeout)
	defer cancel()
	return c.Conn.Ping(ctx)
}

// Buffered is the number of queued bytes not yet written.
func (c *Client) Buffered() int64 {
	return c.buffered.Load()
}

// Close sends a close frame after what is already queued.
func (c *Client) Close(code int, reason string) {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return
	}
	c.queue = append(c.queue, outgoing{close: &closeFrame{websocket.StatusCode(code), reason}})
	c.cond.Signal()
	c.mu.Unlock()
}

// Terminate drops the connection without a close handshake.
func (c *Client) Terminate() {
	c.Conn.CloseNow()
	c.mu.Lock()
	c.closed = true
	c.cond.Signal()
	c.mu.Unlock()
}

// Done is closed once the connection is gone.
func (c *Client) Done() <-chan struct{} {
	return c.done
}

// OnClose registers a function run once the connection is gone.
func (c *Client) OnClose(listener func()) {
	c.mu.Lock()
	if c.closed && c.onClose == nil {
		select {
		case <-c.done:
			c.mu.Unlock()
			listener()
			return
		default:
		}
	}
	c.onClose = append(c.onClose, listener)
	c.mu.Unlock()
}

// Open reports whether the connection is still usable.
func (c *Client) Open() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return !c.closed
}
