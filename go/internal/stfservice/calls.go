package stfservice

import (
	"context"
	"strings"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/keys"
	"github.com/DaniilSmirnov/rehub/go/internal/stfservice/pb"
	"google.golang.org/protobuf/proto"
)

// Key sends a key event to the agent. event is down, up or press.
func (s *Service) Key(event pb.KeyEvent, code int32, ctrl bool) error {
	request := &pb.KeyEventRequest{Event: event.Enum(), KeyCode: proto.Int32(code)}
	if ctrl {
		request.CtrlKey = proto.Bool(true)
	}
	return s.agentCommand(pb.MessageType_DO_KEYEVENT, request)
}

// NamedKey sends a key event for a key name of the UI ("home", "enter"…).
func (s *Service) NamedKey(event pb.KeyEvent, name string) error {
	code, err := keys.Named(name)
	if err != nil {
		return err
	}
	return s.Key(event, code, false)
}

// Type enters text through the ADB keyboard.
func (s *Service) Type(ctx context.Context, text string) error {
	_, err := s.adb.ShellOutput(ctx, "am broadcast -a ADB_INPUT_TEXT --es msg "+adb.Quote(text))
	return err
}

func (s *Service) Wake() error {
	return s.agentCommand(pb.MessageType_DO_WAKE, &pb.DoWakeRequest{})
}

// Rotate locks the screen at rotation (degrees).
func (s *Service) Rotate(rotation int32) error {
	return s.agentCommand(pb.MessageType_SET_ROTATION, &pb.SetRotationRequest{Rotation: proto.Int32(rotation), Lock: proto.Bool(true)})
}

// ThawRotation lets the device rotate by itself again.
func (s *Service) ThawRotation() error {
	return s.agentCommand(pb.MessageType_SET_ROTATION, &pb.SetRotationRequest{Rotation: proto.Int32(0), Lock: proto.Bool(false)})
}

func (s *Service) Version(ctx context.Context) (string, error) {
	r, err := call(ctx, s, pb.MessageType_GET_VERSION, &pb.GetVersionRequest{}, &pb.GetVersionResponse{})
	return r.GetVersion(), err
}

func (s *Service) SetKeyguard(ctx context.Context, enabled bool) error {
	_, err := call(ctx, s, pb.MessageType_SET_KEYGUARD_STATE, &pb.SetKeyguardStateRequest{Enabled: proto.Bool(enabled)}, &pb.SetKeyguardStateResponse{})
	return err
}

func (s *Service) SetWakeLock(ctx context.Context, enabled bool) error {
	_, err := call(ctx, s, pb.MessageType_SET_WAKE_LOCK, &pb.SetWakeLockRequest{Enabled: proto.Bool(enabled)}, &pb.SetWakeLockResponse{})
	return err
}

// Identify shows the device's identification screen.
func (s *Service) Identify(ctx context.Context, serial string) error {
	_, err := call(ctx, s, pb.MessageType_DO_IDENTIFY, &pb.DoIdentifyRequest{Serial: proto.String(serial)}, &pb.DoIdentifyResponse{})
	return err
}

func (s *Service) SetClipboard(ctx context.Context, text string) error {
	_, err := call(ctx, s, pb.MessageType_SET_CLIPBOARD, &pb.SetClipboardRequest{Type: pb.ClipboardType_TEXT.Enum(), Text: proto.String(text)}, &pb.SetClipboardResponse{})
	return err
}

func (s *Service) Clipboard(ctx context.Context) (string, error) {
	r, err := call(ctx, s, pb.MessageType_GET_CLIPBOARD, &pb.GetClipboardRequest{Type: pb.ClipboardType_TEXT.Enum()}, &pb.GetClipboardResponse{})
	return r.GetText(), err
}

func (s *Service) Browsers(ctx context.Context) (*pb.GetBrowsersResponse, error) {
	return call(ctx, s, pb.MessageType_GET_BROWSERS, &pb.GetBrowsersRequest{}, &pb.GetBrowsersResponse{})
}

func (s *Service) MobileServices(ctx context.Context) (*pb.GetServicesAvailabilityResponse, error) {
	return call(ctx, s, pb.MessageType_GET_SERVICES, &pb.GetServicesAvailabilityRequest{}, &pb.GetServicesAvailabilityResponse{})
}

func (s *Service) Display(ctx context.Context, id int32) (*pb.GetDisplayResponse, error) {
	return call(ctx, s, pb.MessageType_GET_DISPLAY, &pb.GetDisplayRequest{Id: proto.Int32(id)}, &pb.GetDisplayResponse{})
}

// Properties asks for phone properties (imei, imsi, phoneNumber, iccid,
// network); a missing IMEI is read with `service call iphonesubinfo`.
func (s *Service) Properties(ctx context.Context, names []string) (map[string]string, error) {
	r, err := call(ctx, s, pb.MessageType_GET_PROPERTIES, &pb.GetPropertiesRequest{Properties: names}, &pb.GetPropertiesResponse{})
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	for _, p := range r.GetProperties() {
		out[p.GetName()] = p.GetValue()
	}
	if out["imei"] != "" {
		return out, nil
	}
	command := `service call iphonesubinfo 1 | cut -c 52-66 | tr -d '.[:space:]' | xargs echo imei:`
	if s.sdk >= 24 {
		command = `service call iphonesubinfo 1 | awk -F "'" '{print $2}' | sed '1 d' | tr -d '.' | awk '{print}' ORS= | xargs echo imei:`
	}
	out["imei"] = "secured"
	for _, line := range strings.Split(s.shell(ctx, command), "\n") {
		if imei, ok := strings.CutPrefix(strings.TrimSpace(line), "imei: "); ok && imei != "" {
			out["imei"] = imei
		}
	}
	return out, nil
}

func (s *Service) CleanBluetoothBonds(ctx context.Context) error {
	_, err := call(ctx, s, pb.MessageType_DO_CLEAN_BLUETOOTH_BONDED_DEVICES, &pb.DoCleanBluetoothBondedDevicesRequest{}, &pb.DoCleanBluetoothBondedDevicesResponse{})
	return err
}

func (s *Service) SetRingerMode(ctx context.Context, mode pb.RingerMode) error {
	_, err := call(ctx, s, pb.MessageType_SET_RINGER_MODE, &pb.SetRingerModeRequest{Mode: mode.Enum()}, &pb.SetRingerModeResponse{})
	return err
}

func (s *Service) RingerMode(ctx context.Context) (pb.RingerMode, error) {
	r, err := call(ctx, s, pb.MessageType_GET_RINGER_MODE, &pb.GetRingerModeRequest{}, &pb.GetRingerModeResponse{})
	return r.GetMode(), err
}

func (s *Service) SetWifi(ctx context.Context, enabled bool) error {
	_, err := call(ctx, s, pb.MessageType_SET_WIFI_ENABLED, &pb.SetWifiEnabledRequest{Enabled: proto.Bool(enabled)}, &pb.SetWifiEnabledResponse{})
	return err
}

func (s *Service) Wifi(ctx context.Context) (bool, error) {
	r, err := call(ctx, s, pb.MessageType_GET_WIFI_STATUS, &pb.GetWifiStatusRequest{}, &pb.GetWifiStatusResponse{})
	return r.GetStatus(), err
}

func (s *Service) SetBluetooth(ctx context.Context, enabled bool) error {
	_, err := call(ctx, s, pb.MessageType_SET_BLUETOOTH_ENABLED, &pb.SetBluetoothEnabledRequest{Enabled: proto.Bool(enabled)}, &pb.SetBluetoothEnabledResponse{})
	return err
}

func (s *Service) Bluetooth(ctx context.Context) (bool, error) {
	r, err := call(ctx, s, pb.MessageType_GET_BLUETOOTH_STATUS, &pb.GetBluetoothStatusRequest{}, &pb.GetBluetoothStatusResponse{})
	return r.GetStatus(), err
}

func (s *Service) SDMounted(ctx context.Context) (bool, error) {
	r, err := call(ctx, s, pb.MessageType_GET_SD_STATUS, &pb.GetSdStatusRequest{}, &pb.GetSdStatusResponse{})
	return r.GetMounted(), err
}

func (s *Service) SetMasterMute(ctx context.Context, enabled bool) error {
	_, err := call(ctx, s, pb.MessageType_SET_MASTER_MUTE, &pb.SetMasterMuteRequest{Enabled: proto.Bool(enabled)}, &pb.SetMasterMuteResponse{})
	return err
}

// Shell runs a command for a plugin and returns its output.
func (s *Service) Shell(ctx context.Context, command string) string {
	return s.shell(ctx, command)
}
