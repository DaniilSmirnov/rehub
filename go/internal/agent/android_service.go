package agent

import (
	"context"
	"fmt"
	"path"
	"reflect"
	"strings"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/keys"
	"github.com/DaniilSmirnov/rehub/go/internal/stfservice"
	spb "github.com/DaniilSmirnov/rehub/go/internal/stfservice/pb"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"github.com/Masterminds/semver/v3"
	"google.golang.org/protobuf/proto"
)

// on registers a handler that gets a fresh replier for its transaction.
func on[T proto.Message](d *Device, example T, handle func(channel string, m T, reply *wire.Replier)) {
	d.Transport.Router.On(example, func(channel string, m proto.Message, _ []byte) {
		handle(channel, m.(T), wire.NewReplier(d.Serial))
	})
}

// send is an event to the whole hub.
func send(d *Device, message proto.Message) {
	d.Transport.Send(wire.Global, wire.MustPack(message, ""))
}

// answer replies okay or with the error.
func answer(d *Device, channel string, reply *wire.Replier, err error, okay string) {
	if err != nil {
		d.Log.Error("request failed", "err", err)
		d.Transport.Send(channel, reply.Fail(err.Error(), nil))
		return
	}
	d.Transport.Send(channel, reply.Okay(okay, nil))
}

// timed runs a service call with the 30 s limit the Node plugins put on them.
func timed(fn func(ctx context.Context) error) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return fn(ctx)
}

// Android is what an Android device does besides its screen and touch:
// STFService, settings, shell, logcat, apps, files, session cleanup.
type Android struct {
	// STFService.apk
	APK string
	// always, inuse or never (--mute-master)
	MuteMaster string
	// Go home and clean up when a user releases the device (--screen-reset)
	ScreenReset bool
	// PIN or password typed by UnlockDeviceMessage (--device-code)
	DeviceCode string
	Storage    Storage
	// Kill an emulator when it is released (--emulator-reset-on-release)
	EmulatorReset bool
	Cleanup       Cleanup
	// The minicap apk launcher, for screenshots screencap cannot take
	MinicapApk func() string

	service *stfservice.Service
	sdk     int
}

// Prepare starts STFService before registering: the identity carries the
// phone's properties.
func (a *Android) Prepare(ctx context.Context, d *Device) error {
	a.sdk = ABIOf(d.Props).SDK
	a.Storage.Serial = d.Serial
	service, err := stfservice.Start(ctx, stfservice.Options{
		ADB: d.ADB, SDK: a.sdk, APK: a.APK, Log: d.Log.With("plugin", "service"),
		Events: a.events(d),
	})
	if err != nil {
		return fmt.Errorf("unable to start STFService: %w", err)
	}
	a.service = service
	phone, err := service.Properties(ctx, []string{"imei", "imsi", "phoneNumber", "iccid", "network"})
	if err != nil {
		d.Log.Warn("unable to read phone properties", "err", err)
	}
	str := func(name string) *string {
		if v, ok := phone[name]; ok {
			return proto.String(v)
		}
		return nil
	}
	d.Identity.Phone = &pb.DevicePhoneMessage{Imei: str("imei"), Imsi: str("imsi"), PhoneNumber: str("phoneNumber"), Iccid: str("iccid"), Network: str("network")}
	// A display adb could not measure: ask the service
	if d.Identity.GetDisplay().GetWidth() == 0 {
		if r, err := service.Display(ctx, 0); err == nil {
			disp := d.Identity.Display
			disp.Width, disp.Height, disp.Xdpi, disp.Ydpi = r.Width, r.Height, r.Xdpi, r.Ydpi
			disp.Fps, disp.Density, disp.Rotation, disp.Secure = r.Fps, r.Density, r.Rotation, r.Secure
		}
	}
	return nil
}

// events forwards what STFService reports to the hub. d.Transport is set
// once the device registers; events before that are dropped.
func (a *Android) events(d *Device) stfservice.Events {
	emit := func(m proto.Message) {
		if d.registered() {
			send(d, m)
		}
	}
	serial := proto.String(d.Serial)
	return stfservice.Events{
		Airplane: func(e *spb.AirplaneModeEvent) {
			emit(&pb.AirplaneModeEvent{Serial: serial, Enabled: e.Enabled})
		},
		Battery: func(e *spb.BatteryEvent) {
			emit(&pb.BatteryEvent{Serial: serial, Status: e.Status, Health: e.Health, Source: e.Source,
				Level: e.Level, Scale: e.Scale, Temp: e.Temp, Voltage: e.Voltage})
		},
		Connectivity: func(e *spb.ConnectivityEvent) {
			emit(&pb.ConnectivityEvent{Serial: serial, Connected: e.Connected, Type: e.Type, Subtype: e.Subtype,
				Failover: e.Failover, Roaming: e.Roaming})
		},
		PhoneState: func(e *spb.PhoneStateEvent) {
			emit(&pb.PhoneStateEvent{Serial: serial, State: e.State, Manual: e.Manual, Operator: e.Operator})
		},
		Rotation: func(e *spb.RotationEvent) {
			emit(&pb.RotationEvent{Serial: serial, Rotation: e.Rotation})
			d.rotated(int(e.GetRotation()))
		},
		Browser: func(e *spb.BrowserPackageEvent) {
			if d.registered() {
				a.updateBrowsers(d, e.GetSelected(), e.GetApps())
			}
		},
	}
}

// capabilities are the identity fields that group requirements match.
func capabilities(id *pb.DeviceIdentityMessage) map[string]string {
	out := map[string]string{}
	v := reflect.ValueOf(id).Elem()
	t := v.Type()
	for i := 0; i < t.NumField(); i++ {
		field := v.Field(i)
		if field.Kind() == reflect.Pointer && !field.IsNil() && field.Elem().Kind() == reflect.String {
			name := t.Field(i).Name
			out[strings.ToLower(name[:1])+name[1:]] = field.Elem().String()
		}
	}
	return out
}

// MatchRequirements checks a device against booking requirements
// (grouputil.match).
func MatchRequirements(id *pb.DeviceIdentityMessage, requirements []*pb.DeviceRequirement) error {
	caps := capabilities(id)
	for _, req := range requirements {
		capability := caps[req.GetName()]
		mismatch := fmt.Errorf("requirement mismatch for %q", req.GetName())
		if capability == "" {
			return mismatch
		}
		switch req.GetType() {
		case pb.RequirementType_SEMVER:
			constraint, err := semver.NewConstraint(req.GetValue())
			if err != nil {
				return mismatch
			}
			version, err := semver.NewVersion(capability)
			if err != nil || !constraint.Check(version) {
				return mismatch
			}
		case pb.RequirementType_GLOB:
			if ok, _ := path.Match(req.GetValue(), capability); !ok {
				return mismatch
			}
		case pb.RequirementType_EXACT:
			if capability != req.GetValue() {
				return mismatch
			}
		default:
			return mismatch
		}
	}
	return nil
}

func (a *Android) shell(command string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	a.service.Shell(ctx, command)
}

// screenCleanup is what --screen-reset runs when a user releases the device.
var screenCleanup = []string{
	"settings put global http_proxy :0",
	"pm clear com.android.chrome",
	"pm clear com.chrome.beta",
	"pm clear com.sec.android.app.sbrowser",
	"pm clear com.mi.globalbrowser",
	"pm clear com.microsoft.emmx",
	"pm clear com.huawei.browser",
	"pm uninstall --user 0 com.samsung.clipboardsaveservice",
	"pm uninstall --user 0 com.samsung.android.clipboarduiservice",
	"rm -rf /sdcard/Downloads",
	"rm -rf /storage/emulated/legacy/Downloads",
	"settings put global always_finish_activities 0",
	"pm enable-user com.google.android.gms",
	"settings put system font_scale 1.0",
	`echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line`,
	"am set-debug-app --persistent com.android.chrome",
}

func (a *Android) sleepScreen() {
	a.shell("settings put system screen_brightness_mode 0")
	a.shell("settings put system screen_brightness 0")
	a.shell("input keyevent 223")
}

// group is what device/plugins/group.ts and mute.ts do around a session.
func (a *Android) group(d *Device) {
	d.Group.SetCheck(func(requirements []*pb.DeviceRequirement) error {
		return MatchRequirements(d.Identity, requirements)
	})
	d.Group.OnJoin(func(device.JoinEvent) {
		go func() {
			a.service.Rotate(0)
			a.shell("input keyevent 224")
			timed(func(ctx context.Context) error { return a.service.SetWakeLock(ctx, true) })
			if a.MuteMaster == "inuse" {
				timed(func(ctx context.Context) error { return a.service.SetMasterMute(ctx, true) })
			}
		}()
	})
	d.Group.OnLeave(func(device.Owner, string) {
		go func() {
			a.sleepScreen()
			if a.ScreenReset {
				if code, err := keys.Named("home"); err == nil {
					a.service.Key(spb.KeyEvent_PRESS, code, false)
				}
				a.service.ThawRotation()
				d.Log.Warn("cleaning device")
				timed(func(ctx context.Context) error { return a.service.SetMasterMute(ctx, true) })
				for _, command := range screenCleanup {
					a.shell(command)
				}
			}
			switch a.MuteMaster {
			case "always":
				timed(func(ctx context.Context) error { return a.service.SetMasterMute(ctx, true) })
			case "inuse":
				timed(func(ctx context.Context) error { return a.service.SetMasterMute(ctx, false) })
			}
			timed(func(ctx context.Context) error { return a.service.SetWakeLock(ctx, false) })
		}()
	})
	if a.MuteMaster == "always" {
		go timed(func(ctx context.Context) error { return a.service.SetMasterMute(ctx, true) })
	}
	// A device nobody holds keeps its screen off
	if _, err := d.Group.Owner(); err != nil {
		go a.sleepScreen()
	}
}

// input is the key, text, rotation and identify commands (plugins/service.ts).
func (a *Android) input(d *Device) {
	keyHandler := func(event spb.KeyEvent) func(string, *pb.KeyDownMessage, *wire.Replier) {
		return func(_ string, m *pb.KeyDownMessage, _ *wire.Replier) {
			if err := a.service.NamedKey(event, m.GetKey()); err != nil {
				d.Log.Warn("key event failed", "err", err)
			}
		}
	}
	on(d, &pb.KeyDownMessage{}, keyHandler(spb.KeyEvent_DOWN))
	on(d, &pb.KeyUpMessage{}, func(c string, m *pb.KeyUpMessage, r *wire.Replier) {
		keyHandler(spb.KeyEvent_UP)(c, &pb.KeyDownMessage{Key: m.Key}, r)
	})
	on(d, &pb.KeyPressMessage{}, func(c string, m *pb.KeyPressMessage, r *wire.Replier) {
		keyHandler(spb.KeyEvent_PRESS)(c, &pb.KeyDownMessage{Key: m.Key}, r)
	})
	on(d, &pb.TypeMessage{}, func(_ string, m *pb.TypeMessage, _ *wire.Replier) {
		go timed(func(ctx context.Context) error { return a.service.Type(ctx, m.GetText()) })
	})
	on(d, &pb.RotateMessage{}, func(_ string, m *pb.RotateMessage, _ *wire.Replier) {
		a.service.Rotate(m.GetRotation())
	})
	on(d, &pb.UnlockDeviceMessage{}, func(string, *pb.UnlockDeviceMessage, *wire.Replier) {
		go func() {
			a.shell("input text " + a.DeviceCode)
			a.shell("input keyevent 66")
		}()
	})
	on(d, &pb.PhysicalIdentifyMessage{}, func(channel string, _ *pb.PhysicalIdentifyMessage, reply *wire.Replier) {
		go timed(func(ctx context.Context) error { return a.service.Identify(ctx, d.Serial) })
		d.Transport.Send(channel, reply.Okay("", nil))
	})
}

func (a *Android) Run(ctx context.Context, d *Device) error {
	defer a.service.Close()
	a.group(d)
	a.input(d)
	a.settings(d)
	a.shellCommands(d)
	a.logcat(ctx, d)
	a.apps(d)
	a.files(d)
	a.environment(d)
	a.browserCommands(d)
	minicap := a.MinicapApk
	if minicap == nil {
		minicap = func() string { return "" }
	}
	a.capture(d, minicap)
	a.record(d)
	a.emulatorReset(d)
	if err := a.cleanup(ctx, d, a.Cleanup); err != nil {
		return err
	}
	go a.loadBrowsers(d)
	go func() {
		err := timed(func(ctx context.Context) error {
			r, err := a.service.MobileServices(ctx)
			if err == nil {
				send(d, &pb.GetServicesAvailabilityMessage{Serial: proto.String(d.Serial), HasGMS: r.HasGMS, HasHMS: r.HasHMS})
			}
			return err
		})
		if err != nil {
			d.Log.Warn("unable to load mobile services", "err", err)
		}
	}()
	select {
	case <-ctx.Done():
		return nil
	case err := <-a.service.Dead():
		return err
	}
}
