package zmq

import (
	"errors"
	"os"
	"regexp"
	"strconv"
	"sync"
	"time"

	zmq4 "github.com/pebbe/zmq4"
)

// Endpoints only this host can reach
var localEndpoint = regexp.MustCompile(`^(inproc|ipc)://|^tcp://(127\.[\d.]+|localhost|\[?::1\]?):`)

// CheckEndpoint refuses an unsecured connection beyond this host, like
// assertSecureEndpoint.
func CheckEndpoint(address string, secured bool) error {
	if !secured && !localEndpoint.MatchString(address) && os.Getenv("ZMQ_ALLOW_INSECURE") != "1" {
		return errors.New("ZMQ_SECRET is required for non-loopback endpoints; ZMQ_ALLOW_INSECURE=1 is for trusted development only")
	}
	return nil
}

// DealerOptions configure a DEALER.
type DealerOptions struct {
	RoutingID   string
	ProbeRouter bool
	// Keys from CurveKeys; nil runs without security
	Keys *Keys
}

// Dealer is a DEALER socket owned by one goroutine. Send may be called from
// any goroutine: libzmq sockets are not thread-safe, so sends queue and an
// inproc pair wakes the owner up.
type Dealer struct {
	socket  *zmq4.Socket
	wakeIn  *zmq4.Socket
	wakeOut *zmq4.Socket
	wakeMu  sync.Mutex
	secured bool

	mu      sync.Mutex
	pending [][][]byte
	closed  bool
	done    chan struct{}

	// Messages as received
	Frames chan [][]byte
}

var wakeCounter struct {
	sync.Mutex
	n int
}

func wakeAddress() string {
	wakeCounter.Lock()
	defer wakeCounter.Unlock()
	wakeCounter.n++
	return "inproc://rehub-dealer-wake-" + strconv.Itoa(wakeCounter.n)
}

// NewDealer creates the socket with the options of baseSocketOptions.
func NewDealer(options DealerOptions) (*Dealer, error) {
	socket, err := zmq4.NewSocket(zmq4.DEALER)
	if err != nil {
		return nil, err
	}
	d := &Dealer{socket: socket, secured: options.Keys != nil, done: make(chan struct{}), Frames: make(chan [][]byte, 1000)}
	set := []error{
		socket.SetLinger(0),
		socket.SetSndtimeo(time.Second),
		socket.SetHeartbeatIvl(5 * time.Second),
		socket.SetHeartbeatTimeout(15 * time.Second),
		socket.SetHeartbeatTtl(15 * time.Second),
		socket.SetHandshakeIvl(10 * time.Second),
		socket.SetConnectTimeout(5 * time.Second),
		socket.SetReconnectIvl(100 * time.Millisecond),
		socket.SetReconnectIvlMax(5 * time.Second),
		socket.SetSndhwm(1000),
		socket.SetRcvhwm(1000),
		socket.SetMaxmsgsize(8 * 1024 * 1024),
		socket.SetTcpKeepalive(1),
		socket.SetImmediate(true),
	}
	if options.RoutingID != "" {
		set = append(set, socket.SetIdentity(options.RoutingID))
	}
	if options.ProbeRouter {
		set = append(set, socket.SetProbeRouter(1))
	}
	if options.Keys != nil {
		set = append(set,
			socket.SetCurveServerkey(options.Keys.Server.Public),
			socket.SetCurvePublickey(options.Keys.Client.Public),
			socket.SetCurveSecretkey(options.Keys.Client.Secret),
		)
	}
	for _, err := range set {
		if err != nil {
			socket.Close()
			return nil, err
		}
	}
	address := wakeAddress()
	if d.wakeIn, err = zmq4.NewSocket(zmq4.PAIR); err == nil {
		err = d.wakeIn.Bind(address)
	}
	if err == nil {
		if d.wakeOut, err = zmq4.NewSocket(zmq4.PAIR); err == nil {
			err = d.wakeOut.Connect(address)
		}
	}
	if err != nil {
		d.closeSockets()
		return nil, err
	}
	return d, nil
}

// Connect starts connecting to address; the socket reconnects by itself.
func (d *Dealer) Connect(address string) error {
	if err := CheckEndpoint(address, d.secured); err != nil {
		return err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	// Before Run, the caller owns the socket
	return d.socket.Connect(address)
}

// Send queues a message. It returns false once the dealer is closed.
func (d *Dealer) Send(frames [][]byte) bool {
	d.mu.Lock()
	if d.closed {
		d.mu.Unlock()
		return false
	}
	d.pending = append(d.pending, frames)
	d.mu.Unlock()
	d.wake()
	return true
}

// Run receives and sends until Close. Call it once, on its own goroutine.
func (d *Dealer) Run() {
	defer close(d.done)
	defer close(d.Frames)
	poller := zmq4.NewPoller()
	poller.Add(d.socket, zmq4.POLLIN)
	poller.Add(d.wakeIn, zmq4.POLLIN)
	for {
		polled, err := poller.Poll(time.Second)
		if err != nil && zmq4.AsErrno(err) != zmq4.Errno(4) { // EINTR
			break
		}
		for _, p := range polled {
			switch p.Socket {
			case d.wakeIn:
				for {
					if _, err := d.wakeIn.Recv(zmq4.DONTWAIT); err != nil {
						break
					}
				}
			case d.socket:
				for {
					frames, err := d.socket.RecvMessageBytes(zmq4.DONTWAIT)
					if err != nil {
						break
					}
					select {
					case d.Frames <- frames:
					default:
						// The reader fell behind: drop rather than stall the socket
					}
				}
			}
		}
		d.mu.Lock()
		closed := d.closed
		pending := d.pending
		d.pending = nil
		d.mu.Unlock()
		for _, frames := range pending {
			d.send(frames)
		}
		if closed {
			break
		}
	}
	d.closeSockets()
}

func (d *Dealer) send(frames [][]byte) {
	parts := make([]any, len(frames))
	for i, f := range frames {
		parts[i] = f
	}
	d.socket.SendMessage(parts...)
}

// Close sends what is queued and closes the socket.
func (d *Dealer) Close() {
	d.mu.Lock()
	if d.closed {
		d.mu.Unlock()
		return
	}
	d.closed = true
	d.mu.Unlock()
	d.wake()
	<-d.done
}

func (d *Dealer) wake() {
	d.wakeMu.Lock()
	defer d.wakeMu.Unlock()
	if d.wakeOut != nil {
		d.wakeOut.Send("", zmq4.DONTWAIT)
	}
}

func (d *Dealer) closeSockets() {
	d.wakeMu.Lock()
	if d.wakeOut != nil {
		d.wakeOut.Close()
		d.wakeOut = nil
	}
	d.wakeMu.Unlock()
	for _, s := range []*zmq4.Socket{d.socket, d.wakeIn} {
		if s != nil {
			s.Close()
		}
	}
}
