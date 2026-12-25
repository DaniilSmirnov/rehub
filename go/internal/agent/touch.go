package agent

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"math"
	"net"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

// SeqQueue replays input events in their cyclic seq order (wire/seqqueue.ts):
// events can arrive out of order, and after maxWaiting missing slots a gap
// is skipped so input never stalls.
type SeqQueue struct {
	size, maxWaiting int
	list             []func()
	lo, waiting      int
	locked           bool
}

func NewSeqQueue(size, maxWaiting int) *SeqQueue {
	return &SeqQueue{size: size, maxWaiting: maxWaiting, list: make([]func(), size), locked: true}
}

func (q *SeqQueue) Start(seq int) {
	q.locked = false
	q.lo = seq + 1
	q.consume()
}

func (q *SeqQueue) Stop() {
	q.locked = true
	q.consume()
}

func (q *SeqQueue) Push(seq int, handler func()) {
	if seq >= q.size || seq < 0 {
		return
	}
	q.list[seq] = handler
	q.waiting++
	q.consume()
}

func (q *SeqQueue) consume() {
	for !q.locked && q.waiting > 0 {
		if q.lo >= q.size {
			q.lo = 0
		}
		if handler := q.list[q.lo]; handler != nil {
			q.list[q.lo] = nil
			q.lo++
			q.waiting--
			handler()
		} else if q.waiting >= q.maxWaiting {
			q.lo++
			q.waiting--
		} else {
			return
		}
	}
}

// TouchBanner is what minitouch announces on its socket.
type TouchBanner struct {
	Version, MaxContacts, MaxX, MaxY, MaxPressure, PID int
}

// ReadTouchBanner reads the "v", "^" and "$" lines.
func ReadTouchBanner(r *bufio.Reader) (TouchBanner, error) {
	var b TouchBanner
	for _, want := range []string{"v", "^", "$"} {
		line, err := r.ReadString('\n')
		if err != nil {
			return b, err
		}
		args := strings.Fields(line)
		if len(args) == 0 || args[0] != want {
			return b, fmt.Errorf("unexpected minitouch output %q, expecting %q line", strings.TrimSpace(line), want)
		}
		n := func(i int) int {
			if i < len(args) {
				v, _ := strconv.Atoi(args[i])
				return v
			}
			return 0
		}
		switch want {
		case "v":
			b.Version = n(1)
		case "^":
			b.MaxContacts, b.MaxX, b.MaxY, b.MaxPressure = n(1), n(2), n(3), n(4)
		case "$":
			b.PID = n(1)
		}
	}
	return b, nil
}

// TouchPoint is a point of the UI, from 0 to 1 on both axes.
type TouchPoint struct {
	Contact  uint32
	X, Y     float32
	Pressure *float32
}

// Command is the minitouch line for a point ("d", "m").
func (b TouchBanner) Command(op string, p TouchPoint) string {
	pressure := float32(0.5)
	if p.Pressure != nil && *p.Pressure != 0 {
		pressure = *p.Pressure
	}
	ceil := func(v float32, max int) int { return int(math.Ceil(float64(v) * float64(max))) }
	return fmt.Sprintf("%s %d %d %d %d\n", op, p.Contact, ceil(p.X, b.MaxX), ceil(p.Y, b.MaxY), ceil(pressure, b.MaxPressure))
}

// Touch is the touch plugin (plugins/touch, resources/minitouch.ts).
type Touch struct {
	// Directory holding @devicefarmer/minitouch-prebuilt
	Root string
	bin  string

	mu     sync.Mutex
	banner TouchBanner
	socket net.Conn
	queued []func(TouchBanner) string
}

func (t *Touch) stopMinitouch(ctx context.Context, client *adb.Client) {
	pid := strings.TrimSpace(output(ctx, client, "pidof minitouch"))
	if pid == "" {
		return
	}
	client.ShellOutput(ctx, adb.Command("kill", "-9", pid))
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
		conn, err := client.OpenLocal(ctx, "localabstract:minitouch")
		if err != nil {
			return
		}
		conn.Close()
	}
}

func (t *Touch) Prepare(ctx context.Context, d *Device) error {
	abi := ABIOf(d.Props)
	suffix := ""
	if !abi.PIE {
		suffix = "-nopie"
	}
	var src string
	for _, a := range abi.All {
		p := filepath.Join(t.Root, "node_modules/@devicefarmer/minitouch-prebuilt/prebuilt", a, "bin", "minitouch"+suffix)
		if exists(p) {
			src = p
			break
		}
	}
	if src == "" {
		return fmt.Errorf("no minitouch for ABIs %v", abi.All)
	}
	t.stopMinitouch(ctx, d.ADB)
	for _, dest := range []string{"/data/local/tmp/minitouch", "/data/data/com.android.shell/minitouch"} {
		if st, err := d.ADB.Stat(ctx, dest); err == nil && st.Mode&0o100 != 0 {
			t.bin = dest
			return nil
		}
	}
	dest, err := install(ctx, d.ADB, &resource{src, []string{"/data/local/tmp/minitouch", "/data/data/com.android.shell/minitouch"}, 0o755})
	t.bin = dest
	return err
}

func (t *Touch) write(line func(TouchBanner) string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.socket == nil {
		t.queued = append(t.queued, line)
		return
	}
	t.socket.Write([]byte(line(t.banner)))
}

func (t *Touch) Down(p TouchPoint) { t.write(func(b TouchBanner) string { return b.Command("d", p) }) }
func (t *Touch) Move(p TouchPoint) { t.write(func(b TouchBanner) string { return b.Command("m", p) }) }
func (t *Touch) Up(contact uint32) {
	t.write(func(TouchBanner) string { return fmt.Sprintf("u %d\n", contact) })
}
func (t *Touch) Commit() { t.write(func(TouchBanner) string { return "c\n" }) }
func (t *Touch) Reset()  { t.write(func(TouchBanner) string { return "r\n" }) }

// session runs minitouch once, until it or its socket ends.
func (t *Touch) session(ctx context.Context, d *Device) error {
	out, err := d.ADB.Shell(ctx, "exec "+t.bin)
	if err != nil {
		return err
	}
	defer out.Close()
	fatal := make(chan error, 1)
	go func() {
		scanner := bufio.NewScanner(out)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if strings.Contains(line, "ERROR") {
				select {
				case fatal <- fmt.Errorf("minitouch error: %s", line):
				default:
				}
			} else if line != "" {
				d.Log.Info("minitouch says: " + line)
			}
		}
		select {
		case fatal <- errors.New("minitouch ended"):
		default:
		}
	}()

	var socket net.Conn
	delay := 100 * time.Millisecond
	for times := 7; ; times-- {
		socket, err = d.ADB.OpenLocal(ctx, "localabstract:minitouch")
		if err == nil {
			break
		}
		if !strings.Contains(err.Error(), "closed") || times <= 1 {
			return err
		}
		time.Sleep(delay)
		delay *= 2
	}
	defer socket.Close()
	reader := bufio.NewReader(socket)
	banner, err := ReadTouchBanner(reader)
	if err != nil {
		return err
	}
	t.mu.Lock()
	t.banner, t.socket = banner, socket
	for _, line := range t.queued {
		socket.Write([]byte(line(banner)))
	}
	t.queued = nil
	t.mu.Unlock()
	defer func() {
		t.mu.Lock()
		t.socket = nil
		t.mu.Unlock()
		if banner.PID > 0 {
			d.ADB.ShellOutput(context.WithoutCancel(ctx), adb.Command("kill", "-15", strconv.Itoa(banner.PID)))
		}
	}()
	go func() {
		// Unexpected output only
		scanner := bufio.NewScanner(reader)
		for scanner.Scan() {
			d.Log.Warn("unexpected output from minitouch socket: " + scanner.Text())
		}
		select {
		case fatal <- errors.New("minitouch socket ended"):
		default:
		}
	}()
	d.Log.Info("minitouch started", "maxX", banner.MaxX, "maxY", banner.MaxY, "contacts", banner.MaxContacts)
	select {
	case <-ctx.Done():
		return nil
	case err := <-fatal:
		return err
	}
}

func (t *Touch) Run(ctx context.Context, d *Device) error {
	queue := NewSeqQueue(100, 4)
	var qmu sync.Mutex
	on := func(example proto.Message, handle func(proto.Message)) {
		d.Transport.Router.On(example, func(_ string, m proto.Message, _ []byte) {
			qmu.Lock()
			defer qmu.Unlock()
			handle(m)
		})
	}
	point := func(contact uint32, x, y float32, pressure *float32) TouchPoint {
		return TouchPoint{Contact: contact, X: x, Y: y, Pressure: pressure}
	}
	on(&pb.GestureStartMessage{}, func(m proto.Message) { queue.Start(int(m.(*pb.GestureStartMessage).GetSeq())) })
	on(&pb.GestureStopMessage{}, func(m proto.Message) {
		queue.Push(int(m.(*pb.GestureStopMessage).GetSeq()), queue.Stop)
	})
	on(&pb.TouchDownMessage{}, func(m proto.Message) {
		msg := m.(*pb.TouchDownMessage)
		queue.Push(int(msg.GetSeq()), func() { t.Down(point(msg.GetContact(), msg.GetX(), msg.GetY(), msg.Pressure)) })
	})
	on(&pb.TouchMoveMessage{}, func(m proto.Message) {
		msg := m.(*pb.TouchMoveMessage)
		queue.Push(int(msg.GetSeq()), func() { t.Move(point(msg.GetContact(), msg.GetX(), msg.GetY(), msg.Pressure)) })
	})
	on(&pb.TouchUpMessage{}, func(m proto.Message) {
		msg := m.(*pb.TouchUpMessage)
		queue.Push(int(msg.GetSeq()), func() { t.Up(msg.GetContact()) })
	})
	on(&pb.TouchCommitMessage{}, func(m proto.Message) {
		queue.Push(int(m.(*pb.TouchCommitMessage).GetSeq()), t.Commit)
	})
	on(&pb.TouchResetMessage{}, func(m proto.Message) {
		queue.Push(int(m.(*pb.TouchResetMessage).GetSeq()), t.Reset)
	})

	failures := failures{limit: 3, window: 10 * time.Second}
	for {
		err := t.session(ctx, d)
		if ctx.Err() != nil {
			return nil
		}
		d.Log.Warn("minitouch stopped, restarting", "err", err)
		if failures.add(time.Now()) {
			return fmt.Errorf("touch failed more than %d times in %s: %w", failures.limit, failures.window, err)
		}
	}
}

// failures counts failures in a sliding window (util/failcounter.ts).
type failures struct {
	limit  int
	window time.Duration
	times  []time.Time
}

func (f *failures) add(now time.Time) bool {
	kept := f.times[:0]
	for _, t := range f.times {
		if now.Sub(t) < f.window {
			kept = append(kept, t)
		}
	}
	f.times = append(kept, now)
	return len(f.times) > f.limit
}
