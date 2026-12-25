package device

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/anypb"
)

type fakeConn struct {
	mu   sync.Mutex
	sent [][][]byte
	in   chan [][]byte
}

func (f *fakeConn) Send(frames [][]byte) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sent = append(f.sent, frames)
	return true
}

func (f *fakeConn) Close() { close(f.in) }

// wait returns the decoded messages sent so far once there are n of them
func (f *fakeConn) wait(t *testing.T, n int) []sentMessage {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		f.mu.Lock()
		count := len(f.sent)
		f.mu.Unlock()
		if count >= n {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []sentMessage
	for _, frames := range f.sent {
		var envelope pb.Envelope
		proto.UnmarshalOptions{AllowPartial: true}.Unmarshal(frames[len(frames)-1], &envelope)
		message, _ := envelope.GetMessage().UnmarshalNew()
		out = append(out, sentMessage{kind: string(frames[0]), channel: envelope.GetChannel(), message: message})
	}
	if len(out) < n {
		t.Fatalf("%d messages sent, want %d", len(out), n)
	}
	return out
}

type sentMessage struct {
	kind    string
	channel string
	message proto.Message
}

func command(t *testing.T, channel string, message proto.Message) [][]byte {
	any, _ := anypb.New(message)
	envelope, err := proto.MarshalOptions{AllowPartial: true}.Marshal(&pb.Envelope{Message: any, Channel: proto.String(channel)})
	if err != nil {
		t.Fatal(err)
	}
	return [][]byte{[]byte("D"), []byte("p"), []byte("s"), []byte("processor"), envelope}
}

func newFake() (*fakeConn, *Transport) {
	conn := &fakeConn{in: make(chan [][]byte, 16)}
	return conn, NewTransport(conn, conn.in, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func TestGroupBooking(t *testing.T) {
	conn, transport := newFake()
	defer transport.Close()
	group := NewGroup("s", 900*time.Second, transport, slog.New(slog.NewTextHandler(io.Discard, nil)))
	var leaves []string
	group.OnLeave(func(owner Owner, reason string) {
		// Listeners still see the leaving owner
		if _, err := group.Owner(); err != nil {
			t.Error("owner gone before leave listeners ran")
		}
		leaves = append(leaves, owner.Email+" "+reason)
	})

	conn.in <- command(t, "txn_1", &pb.GroupMessage{
		Owner:   &pb.OwnerMessage{Email: proto.String("a@b.c"), Name: proto.String("A"), Group: proto.String("g")},
		Timeout: proto.Uint32(60000), Usage: proto.String("automation"),
	})
	sent := conn.wait(t, 2)
	join, ok := sent[0].message.(*pb.JoinGroupMessage)
	if sent[0].kind != "E" || !ok || join.GetOwner().GetEmail() != "a@b.c" || join.GetTimeout() != 60000 || join.GetUsage() != "automation" {
		t.Fatalf("join %+v", sent[0])
	}
	done, ok := sent[1].message.(*pb.TransactionDoneMessage)
	if sent[1].kind != "R" || sent[1].channel != "txn_1" || !ok || !done.GetSuccess() {
		t.Fatalf("reply %+v", sent[1])
	}
	if lease := group.Lease(); lease == nil || lease.Email != "a@b.c" || *lease.Usage != "automation" {
		t.Fatalf("lease %+v", lease)
	}

	conn.in <- command(t, "txn_2", &pb.UngroupMessage{})
	sent = conn.wait(t, 4)
	leave, ok := sent[2].message.(*pb.LeaveGroupMessage)
	if !ok || leave.GetReason() != "ungroup_request" || leave.GetOwner().GetEmail() != "a@b.c" {
		t.Fatalf("leave %+v", sent[2])
	}
	if group.Lease() != nil || len(leaves) != 1 || leaves[0] != "a@b.c ungroup_request" {
		t.Fatalf("after leave: %v %v", group.Lease(), leaves)
	}
}

func TestGroupTimeoutAndKeepalive(t *testing.T) {
	_, transport := newFake()
	defer transport.Close()
	group := NewGroup("s", time.Minute, transport, slog.New(slog.NewTextHandler(io.Discard, nil)))
	left := make(chan string, 1)
	group.OnLeave(func(_ Owner, reason string) { left <- reason })
	group.Join(Owner{Email: "a", Group: "g"}, 80*time.Millisecond, "", nil, nil)
	time.Sleep(50 * time.Millisecond)
	group.Keepalive()
	select {
	case <-left:
		t.Fatal("left despite activity")
	case <-time.After(60 * time.Millisecond):
	}
	select {
	case reason := <-left:
		if reason != "automatic_timeout" {
			t.Fatal(reason)
		}
	case <-time.After(time.Second):
		t.Fatal("never timed out")
	}
	// 1 ms is unlimited
	group.Join(Owner{Email: "a", Group: "g"}, time.Millisecond, "", nil, nil)
	select {
	case <-left:
		t.Fatal("unlimited lease timed out")
	case <-time.After(30 * time.Millisecond):
	}
}

func TestRegister(t *testing.T) {
	conn, transport := newFake()
	defer transport.Close()
	result := make(chan error, 1)
	go func() {
		result <- Register(context.Background(), transport, Introduction{Serial: "s", Provider: "p", Status: StatusOf("device")}, time.Second)
	}()
	sent := conn.wait(t, 1)
	intro, ok := sent[0].message.(*pb.DeviceIntroductionMessage)
	if !ok || intro.GetSerial() != "s" || intro.GetStatus() != pb.DeviceStatus_ONLINE ||
		intro.GetProvider().GetName() != "p" || intro.GetProvider().GetChannel() != Channel("s") {
		t.Fatalf("intro %+v", sent[0])
	}
	conn.in <- [][]byte{[]byte("D"), []byte("p"), []byte("s"), mustEnvelope(t, &pb.DeviceRegisteredMessage{Serial: proto.String("s")})}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
}

func mustEnvelope(t *testing.T, message proto.Message) []byte {
	data, err := wire.Pack(message, "")
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestChannelMatchesNode(t *testing.T) {
	// crypto.createHash('sha1').update('emulator-5554').digest('base64')
	if got := Channel("emulator-5554"); got != "+dMhGpFI28OEk/LJBQj8PqTFjWQ=" {
		t.Fatal(got)
	}
}
