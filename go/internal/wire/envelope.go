package wire

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/known/anypb"
)

const typeURLPrefix = "type.googleapis.com/"

// protobuf-ts writes no zero value for a required proto2 field (seq 0 of the
// first reply, say), so required fields are not enforced either way
var (
	unmarshal = proto.UnmarshalOptions{AllowPartial: true, DiscardUnknown: true}
	marshal   = proto.MarshalOptions{AllowPartial: true}
)

// Pack wraps message in an Envelope (wireutil.pack); channel may be empty.
func Pack(message proto.Message, channel string) ([]byte, error) {
	value, err := marshal.Marshal(message)
	if err != nil {
		return nil, err
	}
	any := &anypb.Any{TypeUrl: typeURLPrefix + TypeName(message), Value: value}
	envelope := &pb.Envelope{Message: any}
	if channel != "" {
		envelope.Channel = proto.String(channel)
	}
	return marshal.Marshal(envelope)
}

// MustPack is Pack for messages that always encode.
func MustPack(message proto.Message, channel string) []byte {
	data, err := Pack(message, channel)
	if err != nil {
		panic(err)
	}
	return data
}

// TypeName is the message name as an Any type URL carries it.
func TypeName(message proto.Message) string {
	return string(message.ProtoReflect().Descriptor().FullName())
}

// Replier builds transaction replies with increasing seq (wireutil.reply).
type Replier struct {
	source string
	mu     sync.Mutex
	seq    uint32
}

func NewReplier(source string) *Replier {
	return &Replier{source: source}
}

func (r *Replier) next() uint32 {
	r.mu.Lock()
	defer r.mu.Unlock()
	seq := r.seq
	r.seq++
	return seq
}

func (r *Replier) done(success bool, data string, body any) []byte {
	message := &pb.TransactionDoneMessage{Source: proto.String(r.source), Seq: proto.Uint32(r.next()), Success: proto.Bool(success), Data: proto.String(data)}
	if body != nil {
		encoded, _ := json.Marshal(body)
		message.Body = proto.String(string(encoded))
	}
	return MustPack(message, "")
}

// Okay is a successful reply; data defaults to "success".
func (r *Replier) Okay(data string, body any) []byte {
	if data == "" {
		data = "success"
	}
	return r.done(true, data, body)
}

// Fail is a failed reply; data defaults to "fail".
func (r *Replier) Fail(data string, body any) []byte {
	if data == "" {
		data = "fail"
	}
	return r.done(false, data, body)
}

// Progress reports progress (0-100) of a running transaction.
func (r *Replier) Progress(data string, progress uint32) []byte {
	return MustPack(&pb.TransactionProgressMessage{Source: proto.String(r.source), Seq: proto.Uint32(r.next()), Data: proto.String(data), Progress: proto.Uint32(progress)}, "")
}

// Handler gets a decoded message and the channel to reply on.
type Handler func(channel string, message proto.Message, envelope []byte)

// Router dispatches envelopes to the handlers of their message type
// (lib/wire/router.ts). Messages nobody handles are ignored.
type Router struct {
	mu       sync.RWMutex
	handlers map[string][]Handler
}

func NewRouter() *Router {
	return &Router{handlers: map[string][]Handler{}}
}

// On registers handler for messages of the type of example.
func (r *Router) On(example proto.Message, handler Handler) {
	r.mu.Lock()
	defer r.mu.Unlock()
	name := TypeName(example)
	r.handlers[name] = append(r.handlers[name], handler)
}

// Handle decodes an envelope and calls the handlers of its type, with the
// envelope's own channel or else the one it came on.
func (r *Router) Handle(channel string, envelope []byte) error {
	decoded := &pb.Envelope{}
	if err := unmarshal.Unmarshal(envelope, decoded); err != nil {
		return err
	}
	return r.HandleDecoded(channel, decoded, envelope)
}

func (r *Router) HandleDecoded(channel string, decoded *pb.Envelope, envelope []byte) error {
	if decoded.GetMessage() == nil || decoded.GetMessage().GetTypeUrl() == "" {
		return fmt.Errorf("envelope without a message")
	}
	name := strings.TrimPrefix(decoded.GetMessage().GetTypeUrl(), typeURLPrefix)
	if i := strings.LastIndexByte(name, '/'); i >= 0 {
		name = name[i+1:]
	}
	r.mu.RLock()
	handlers := r.handlers[name]
	r.mu.RUnlock()
	if len(handlers) == 0 {
		return nil
	}
	messageType, err := protoregistry.GlobalTypes.FindMessageByName(protoreflect.FullName(name))
	if err != nil {
		return err
	}
	message := messageType.New().Interface()
	if err := unmarshal.Unmarshal(decoded.GetMessage().GetValue(), message); err != nil {
		return err
	}
	if decoded.GetChannel() != "" {
		channel = decoded.GetChannel()
	}
	for _, handler := range handlers {
		handler(channel, message, envelope)
	}
	return nil
}
