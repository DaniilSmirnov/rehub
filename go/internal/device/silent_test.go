package device

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/anypb"

	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

func silentCommand(t *testing.T, channel string, message proto.Message, ctx *pb.SilentCommandContext) [][]byte {
	any, _ := anypb.New(message)
	envelope, err := proto.MarshalOptions{AllowPartial: true}.Marshal(&pb.Envelope{Message: any, Channel: proto.String(channel), SilentCommand: ctx})
	if err != nil {
		t.Fatal(err)
	}
	return [][]byte{[]byte("D"), []byte("p"), []byte("s"), []byte("processor"), envelope}
}

// await returns the first sent message after skip that match accepts
func await(t *testing.T, conn *fakeConn, match func(sentMessage) bool) sentMessage {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		conn.mu.Lock()
		n := len(conn.sent)
		conn.mu.Unlock()
		for _, m := range conn.wait(t, n) {
			if match(m) {
				return m
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("expected message not sent")
	return sentMessage{}
}

func reply(channel string, success bool) func(sentMessage) bool {
	return func(m sentMessage) bool {
		d, ok := m.message.(*pb.TransactionDoneMessage)
		return ok && m.channel == channel && d.GetSuccess() == success
	}
}

func TestSilentDevice(t *testing.T) {
	conn, transport := newFake()
	silent := transport.EnableSilent(SilentOptions{Provider: "prov", Serial: "s1", AllowedEmails: []string{"a@b.c"}, Timeout: time.Minute})
	group := NewGroup("s1", time.Minute, transport, transport.log)

	transport.Send(wire.Global, wire.MustPack(&pb.DeviceIdentityMessage{Serial: proto.String("s1"), Model: proto.String("Pixel"),
		Display: &pb.DeviceDisplayMessage{Url: proto.String("ws://x:1"), Width: proto.Int32(1080)}}, ""))
	transport.Send(wire.Global, wire.MustPack(&pb.DeviceReadyMessage{Serial: proto.String("s1"), Channel: proto.String("ch")}, ""))
	snapshot := await(t, conn, func(m sentMessage) bool {
		s, ok := m.message.(*pb.SilentDeviceSnapshot)
		return ok && strings.Contains(s.GetJson(), `"ready":true`)
	})
	var state map[string]any
	json.Unmarshal([]byte(snapshot.message.(*pb.SilentDeviceSnapshot).GetJson()), &state)
	if state["model"] != "Pixel" || state["display"].(map[string]any)["width"] != float64(1080) || state["channel"] != "ch" {
		t.Fatal(state)
	}
	for _, m := range conn.wait(t, 1) {
		if _, ok := m.message.(*pb.DeviceIdentityMessage); ok {
			t.Fatal("the identity went out besides the snapshot")
		}
	}

	actor := &pb.SilentActor{Email: proto.String("a@b.c"), Name: proto.String("A"), Group: proto.String("g")}
	conn.in <- command(t, "d1", &pb.DescribeSilentDevice{Actor: &pb.SilentActor{Email: proto.String("x@y.z"), Name: proto.String("X"), Group: proto.String("g")}})
	await(t, conn, reply("d1", false))
	conn.in <- command(t, "a0", &pb.AcquireSilentDevice{Actor: actor, InstanceId: proto.String("old")})
	await(t, conn, reply("a0", false))
	conn.in <- command(t, "a1", &pb.AcquireSilentDevice{Actor: actor, InstanceId: proto.String(silent.instanceID)})
	done := await(t, conn, reply("a1", true)).message.(*pb.TransactionDoneMessage)
	var body struct {
		LeaseID string `json:"leaseId"`
		Device  struct {
			Using bool `json:"using"`
		} `json:"device"`
	}
	json.Unmarshal([]byte(done.GetBody()), &body)
	if body.LeaseID == "" || !body.Device.Using {
		t.Fatal(done.GetBody())
	}
	if _, err := group.Owner(); err != nil {
		t.Fatal("the group is not owned")
	}

	// Without the lease a command is refused, and group commands always are
	conn.in <- command(t, "c1", &pb.ShellCommandMessage{Command: proto.String("id"), Timeout: proto.Uint32(1)})
	await(t, conn, reply("c1", false))
	lease := &pb.SilentCommandContext{InstanceId: proto.String(silent.instanceID), LeaseId: proto.String(body.LeaseID)}
	conn.in <- silentCommand(t, "c2", &pb.UngroupMessage{}, lease)
	await(t, conn, reply("c2", false))

	// Events carry the silent context
	transport.Send(wire.Global, wire.MustPack(&pb.DeviceAbsentMessage{Serial: proto.String("s1")}, ""))
	conn.mu.Lock()
	last := conn.sent[len(conn.sent)-1]
	conn.mu.Unlock()
	var envelope pb.Envelope
	proto.UnmarshalOptions{AllowPartial: true}.Unmarshal(last[len(last)-1], &envelope)
	if envelope.GetSilentEvent().GetLeaseId() != body.LeaseID {
		t.Fatal("no silent context on the event")
	}

	conn.in <- silentCommand(t, "r1", &pb.ReleaseSilentDevice{}, lease)
	await(t, conn, reply("r1", true))
	await(t, conn, func(m sentMessage) bool { _, ok := m.message.(*pb.LeaveGroupMessage); return ok })
	if _, err := group.Owner(); err == nil {
		t.Fatal("still owned")
	}
}
