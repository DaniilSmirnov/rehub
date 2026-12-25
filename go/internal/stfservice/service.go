// Package stfservice talks to the STFService app on an Android device
// (device/resources/service.ts and plugins/service.ts): the agent takes key
// events and rotation, the service answers requests and reports events, both
// over varint length-delimited protobuf envelopes on local sockets.
package stfservice

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/stfservice/pb"
	"google.golang.org/protobuf/proto"
)

const (
	RequiredVersion = "3.0.0"
	Package         = "jp.co.cyberagent.stf"
	agentMain       = "jp.co.cyberagent.stf.Agent"
	startAction     = "jp.co.cyberagent.stf.ACTION_START"
	startComponent  = "jp.co.cyberagent.stf/.Service"
	agentSocket     = "localabstract:stfagent"
	serviceSocket   = "localabstract:stfservice"
	// How long a request may wait for its answer (GRPC_WAIT_TIMEOUT)
	RequestTimeout = 20 * time.Second
)

var (
	unmarshal = proto.UnmarshalOptions{AllowPartial: true}
	marshal   = proto.MarshalOptions{AllowPartial: true}
)

// WriteDelimited writes a varint length and data (messagestream.ts).
func WriteDelimited(w io.Writer, data []byte) error {
	frame := binary.AppendUvarint(nil, uint64(len(data)))
	_, err := w.Write(append(frame, data...))
	return err
}

// ReadDelimited reads one varint length-delimited message.
func ReadDelimited(r *bufio.Reader) ([]byte, error) {
	n, err := binary.ReadUvarint(r)
	if err != nil {
		return nil, err
	}
	data := make([]byte, n)
	_, err = io.ReadFull(r, data)
	return data, err
}

// Events are what the service reports on its own.
type Events struct {
	Airplane     func(*pb.AirplaneModeEvent)
	Battery      func(*pb.BatteryEvent)
	Browser      func(*pb.BrowserPackageEvent)
	Connectivity func(*pb.ConnectivityEvent)
	PhoneState   func(*pb.PhoneStateEvent)
	Rotation     func(*pb.RotationEvent)
}

// Service is a running STFService.
type Service struct {
	adb    *adb.Client
	sdk    int
	log    *slog.Logger
	events Events
	path   string

	mu      sync.Mutex
	agent   net.Conn
	service net.Conn
	pending map[uint32]chan []byte
	dead    chan error
}

// Options to start the service.
type Options struct {
	ADB *adb.Client
	SDK int
	// The STFService.apk to install when the device has none or an old one
	APK    string
	Log    *slog.Logger
	Events Events
}

func (s *Service) shell(ctx context.Context, command string) string {
	out, _ := s.adb.ShellOutput(ctx, command)
	return string(out)
}

// installedPath is the apk path pm reports, "" when not installed.
func (s *Service) installedPath(ctx context.Context) string {
	for _, line := range strings.Split(s.shell(ctx, "pm path "+Package), "\n") {
		if p, ok := strings.CutPrefix(strings.TrimSpace(line), "package:"); ok {
			return p
		}
	}
	return ""
}

func (s *Service) install(ctx context.Context, apk string) error {
	if p := s.installedPath(ctx); p != "" {
		version := strings.TrimSpace(s.shell(ctx, fmt.Sprintf("CLASSPATH='%s' exec app_process /system/bin '%s' --version 2>/dev/null", p, agentMain)))
		if version == RequiredVersion {
			s.path = p
			return nil
		}
		s.log.Info("STFService has an incompatible version", "version", version)
	}
	s.log.Info("installing STFService")
	if err := s.adb.Install(ctx, apk); err != nil {
		return fmt.Errorf("unable to install STFService: %w", err)
	}
	if s.path = s.installedPath(ctx); s.path == "" {
		return errors.New("STFService installation returned no path")
	}
	return nil
}

// Start installs STFService if needed and connects its agent and service.
func Start(ctx context.Context, opts Options) (*Service, error) {
	s := &Service{adb: opts.ADB, sdk: opts.SDK, log: opts.Log, events: opts.Events,
		pending: map[uint32]chan []byte{}, dead: make(chan error, 1)}
	if err := s.install(ctx, opts.APK); err != nil {
		return nil, err
	}
	s.shell(ctx, adb.Command("pm", "grant", Package, "android.permission.BLUETOOTH_CONNECT", "android.permission.SYSTEM_ALERT_WINDOW"))
	s.shell(ctx, "ime enable jp.co.cyberagent.stf/.ADBKeyBoardService")
	s.shell(ctx, "ime set jp.co.cyberagent.stf/.ADBKeyBoardService")
	if err := s.open(ctx); err != nil {
		return nil, err
	}
	return s, nil
}

// waitForSocket connects a local socket of the device, retrying while the
// app starts it.
func (s *Service) waitForSocket(ctx context.Context, address string, timeout time.Duration) (net.Conn, error) {
	deadline := time.Now().Add(timeout)
	for attempt := 1; ; attempt++ {
		conn, err := s.adb.OpenLocal(ctx, address)
		if err == nil {
			return conn, nil
		}
		if time.Now().After(deadline) || ctx.Err() != nil {
			return nil, fmt.Errorf("%s did not open: %w", address, err)
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Duration(500+attempt*300) * time.Millisecond):
		}
	}
}

func (s *Service) openAgent(ctx context.Context) error {
	s.shell(ctx, "kill $(pidof stf.agent) 2>/dev/null")
	out, err := s.adb.Shell(ctx, fmt.Sprintf("CLASSPATH='%s' exec app_process /system/bin '%s'", s.path, agentMain))
	if err != nil {
		return err
	}
	go func() {
		scanner := bufio.NewScanner(out)
		for scanner.Scan() {
			if line := strings.TrimSpace(scanner.Text()); line != "" {
				s.log.Info("agent says: " + line)
			}
		}
	}()
	conn, err := s.waitForSocket(ctx, agentSocket, time.Minute)
	if err != nil {
		out.Close()
		return err
	}
	s.mu.Lock()
	s.agent = conn
	s.mu.Unlock()
	go func() {
		io.Copy(io.Discard, conn)
		out.Close()
		s.died(ctx, conn, "agent")
	}()
	return nil
}

// am runs an am command and returns the error line it printed.
func (s *Service) am(ctx context.Context, command string) string {
	for _, line := range strings.Split(s.shell(ctx, command), "\n") {
		if strings.HasPrefix(line, "Error") {
			return strings.TrimSpace(line)
		}
	}
	return ""
}

func (s *Service) callService(ctx context.Context) error {
	verb := "start-foreground-service"
	if s.sdk < 26 {
		verb = "startservice"
	}
	intent := fmt.Sprintf("-a '%s' -n '%s'", startAction, startComponent)
	withUser := fmt.Sprintf("am %s --user 0 %s", verb, intent)
	failure := s.am(ctx, withUser)
	if strings.Contains(failure, "Not found") {
		// The screen may take a moment to wake up
		time.Sleep(time.Second)
		failure = s.am(ctx, withUser)
	}
	if failure == "" {
		return nil
	}
	if !strings.Contains(failure, "--user") {
		return fmt.Errorf("service had an error: %q", failure)
	}
	if failure = s.am(ctx, fmt.Sprintf("am %s %s", verb, intent)); failure != "" {
		return fmt.Errorf("service had an error: %q", failure)
	}
	return nil
}

func (s *Service) open(ctx context.Context) error {
	if err := s.openAgent(ctx); err != nil {
		return err
	}
	// Some devices (Huawei) refuse to start the service with the screen off
	s.shell(ctx, "input keyevent 224")
	if err := s.callService(ctx); err != nil {
		return err
	}
	conn, err := s.waitForSocket(ctx, serviceSocket, time.Minute)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.service = conn
	s.mu.Unlock()
	go s.read(ctx, conn)
	return nil
}

func (s *Service) read(ctx context.Context, conn net.Conn) {
	r := bufio.NewReader(conn)
	for {
		data, err := ReadDelimited(r)
		if err != nil {
			s.died(ctx, conn, "service")
			return
		}
		envelope := &pb.Envelope{}
		if err := unmarshal.Unmarshal(data, envelope); err != nil {
			s.log.Warn("malformed STFService envelope", "err", err)
			continue
		}
		if envelope.Id != nil {
			s.mu.Lock()
			reply := s.pending[envelope.GetId()]
			delete(s.pending, envelope.GetId())
			s.mu.Unlock()
			if reply != nil {
				reply <- envelope.GetMessage()
			}
			continue
		}
		s.event(envelope)
	}
}

func decodeEvent[T proto.Message](data []byte, message T, handler func(T)) {
	if handler != nil && unmarshal.Unmarshal(data, message) == nil {
		handler(message)
	}
}

func (s *Service) event(e *pb.Envelope) {
	switch e.GetType() {
	case pb.MessageType_EVENT_AIRPLANE_MODE:
		decodeEvent(e.GetMessage(), &pb.AirplaneModeEvent{}, s.events.Airplane)
	case pb.MessageType_EVENT_BATTERY:
		decodeEvent(e.GetMessage(), &pb.BatteryEvent{}, s.events.Battery)
	case pb.MessageType_EVENT_BROWSER_PACKAGE:
		decodeEvent(e.GetMessage(), &pb.BrowserPackageEvent{}, s.events.Browser)
	case pb.MessageType_EVENT_CONNECTIVITY:
		decodeEvent(e.GetMessage(), &pb.ConnectivityEvent{}, s.events.Connectivity)
	case pb.MessageType_EVENT_PHONE_STATE:
		decodeEvent(e.GetMessage(), &pb.PhoneStateEvent{}, s.events.PhoneState)
	case pb.MessageType_EVENT_ROTATION:
		decodeEvent(e.GetMessage(), &pb.RotationEvent{}, s.events.Rotation)
	}
}

// died relaunches the agent and the service when one of their connections
// ends, like onServiceDeath; Dead reports a relaunch that failed.
func (s *Service) died(ctx context.Context, conn net.Conn, which string) {
	s.mu.Lock()
	current := s.agent == conn || s.service == conn
	if current {
		s.agent, s.service = nil, nil
	}
	s.mu.Unlock()
	if !current || ctx.Err() != nil {
		return
	}
	s.log.Warn(which + " connection ended, relaunching STFService")
	s.closeConns()
	if err := s.open(ctx); err != nil {
		select {
		case s.dead <- fmt.Errorf("STFService could not be relaunched: %w", err):
		default:
		}
	}
}

// Dead reports that the service is gone for good.
func (s *Service) Dead() <-chan error { return s.dead }

func (s *Service) closeConns() {
	s.mu.Lock()
	agent, service := s.agent, s.service
	s.agent, s.service = nil, nil
	s.mu.Unlock()
	if agent != nil {
		agent.Close()
	}
	if service != nil {
		service.Close()
	}
}

// Close disconnects; the app keeps running on the device.
func (s *Service) Close() { s.closeConns() }

func pack(t pb.MessageType, id *uint32, message proto.Message) []byte {
	body, _ := marshal.Marshal(message)
	data, _ := marshal.Marshal(&pb.Envelope{Id: id, Type: t.Enum(), Message: body})
	return data
}

// agentCommand sends a command to the agent; it has no answer.
func (s *Service) agentCommand(t pb.MessageType, message proto.Message) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.agent == nil {
		return errors.New("STFService agent is not connected")
	}
	return WriteDelimited(s.agent, pack(t, nil, message))
}

// request sends a request to the service and decodes its answer into answer.
func (s *Service) request(ctx context.Context, t pb.MessageType, message, answer proto.Message) error {
	id := uint32(rand.IntN(0xFFFFFF)) + 1
	reply := make(chan []byte, 1)
	s.mu.Lock()
	if s.service == nil {
		s.mu.Unlock()
		return errors.New("STFService is not connected")
	}
	s.pending[id] = reply
	err := WriteDelimited(s.service, pack(t, &id, message))
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.pending, id)
		s.mu.Unlock()
	}()
	if err != nil {
		return err
	}
	timer := time.NewTimer(RequestTimeout)
	defer timer.Stop()
	select {
	case data := <-reply:
		return unmarshal.Unmarshal(data, answer)
	case <-timer.C:
		return fmt.Errorf("STFService %s timed out", t)
	case <-ctx.Done():
		return ctx.Err()
	}
}

type successful interface {
	proto.Message
	GetSuccess() bool
}

// call sends a request whose answer has a success flag.
func call[T successful](ctx context.Context, s *Service, t pb.MessageType, message proto.Message, answer T) (T, error) {
	if err := s.request(ctx, t, message, answer); err != nil {
		return answer, err
	}
	if !answer.GetSuccess() {
		return answer, fmt.Errorf("STFService refused %s", t)
	}
	return answer, nil
}
