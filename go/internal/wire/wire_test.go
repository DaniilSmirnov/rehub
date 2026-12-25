package wire

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

func fixtures(t *testing.T) map[string][]byte {
	t.Helper()
	raw, err := os.ReadFile("testdata/node.json")
	if err != nil {
		t.Fatal(err)
	}
	var encoded map[string]string
	json.Unmarshal(raw, &encoded)
	out := map[string][]byte{}
	for k, v := range encoded {
		out[k], _ = hex.DecodeString(v)
	}
	return out
}

func TestNodeEnvelopes(t *testing.T) {
	f := fixtures(t)
	router := NewRouter()
	var gotGroup *pb.GroupMessage
	var gotChannel string
	router.On(&pb.GroupMessage{}, func(channel string, message proto.Message, _ []byte) {
		gotChannel, gotGroup = channel, message.(*pb.GroupMessage)
	})
	if err := router.Handle("", f["group"]); err != nil {
		t.Fatal(err)
	}
	if gotChannel != "txn_2" || gotGroup.GetOwner().GetEmail() != "a@b.c" || gotGroup.GetTimeout() != 900 || gotGroup.GetUsage() != "automation" {
		t.Fatalf("got %q %v", gotChannel, gotGroup)
	}

	// A reply made here decodes like Node's, seq 0 included
	ours := NewReplier("serial").Okay("", nil)
	for name, data := range map[string][]byte{"node": f["done"], "go": ours} {
		var envelope pb.Envelope
		if err := unmarshal.Unmarshal(data, &envelope); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		var done pb.TransactionDoneMessage
		if err := unmarshal.Unmarshal(envelope.GetMessage().GetValue(), &done); err != nil {
			t.Fatal(err)
		}
		if envelope.GetMessage().GetTypeUrl() != "type.googleapis.com/TransactionDoneMessage" ||
			done.GetSource() != "serial" || done.GetSeq() != 0 || !done.GetSuccess() || done.GetData() != "success" {
			t.Fatalf("%s: %v %v", name, envelope.GetMessage().GetTypeUrl(), &done)
		}
	}
}

func TestDeviceWire(t *testing.T) {
	f := fixtures(t)
	w := NewDeviceWire()
	w.now = func() time.Time { return time.UnixMilli(1_000_000) }
	path := []byte("processor")
	command, err := w.Receive([][]byte{[]byte("D"), []byte("p"), []byte("s"), path, f["group"]})
	if err != nil || command == nil || command.Channel != "txn_2" || command.Direct {
		t.Fatalf("got %+v, %v", command, err)
	}
	// The same transaction is not run twice
	if again, _ := w.Receive([][]byte{[]byte("D"), []byte("p"), []byte("s"), path, f["group"]}); again != nil {
		t.Fatal("repeated transaction accepted")
	}
	// Replies go back along the path with the channel appended, as Node does
	out := w.Send("txn_1-unknown", f["done"])
	if out != nil {
		t.Fatal("stale correlation id sent")
	}
	w.paths["txn_1"] = pendingPath{path: [][]byte{path}, expiresAt: time.UnixMilli(2_000_000)}
	out = w.Send("txn_1", f["done"])
	if len(out) != 3 || string(out[0]) != "R" || !bytes.Equal(out[1], path) || !bytes.Equal(out[2], f["doneWithChannel"]) {
		t.Fatalf("reply frames %q", out)
	}
	if event := w.Send(Global, f["done"]); len(event) != 2 || string(event[0]) != "E" {
		t.Fatalf("event frames %q", event)
	}
	// An expired command is dropped
	w.now = func() time.Time { return time.UnixMilli(4102444800000) }
	expired := proto.Clone(command.Decoded).(*pb.Envelope)
	expired.Channel = proto.String("txn_3")
	data, _ := marshal.Marshal(expired)
	if c, _ := w.Receive([][]byte{[]byte("D"), []byte("p"), []byte("s"), data}); c != nil {
		t.Fatal("expired command accepted")
	}
}

func TestKind(t *testing.T) {
	if k, err := Kind([][]byte{[]byte("D"), {}, {}, {}}); err != nil || k != KindDevice {
		t.Fatal(k, err)
	}
	if _, err := Kind([][]byte{[]byte("D"), {}}); err == nil {
		t.Fatal("short device frames accepted")
	}
}
