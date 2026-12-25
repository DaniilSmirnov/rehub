package agent

import (
	"context"
	"sort"
	"strings"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	spb "github.com/DaniilSmirnov/rehub/go/internal/stfservice/pb"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

// settings are the toggles of the device page: clipboard, airplane mode,
// wifi, bluetooth, ringer, SD card, reboot.
func (a *Android) settings(d *Device) {
	on(d, &pb.PasteMessage{}, func(channel string, m *pb.PasteMessage, reply *wire.Replier) {
		go func() {
			err := timed(func(ctx context.Context) error {
				if err := a.service.SetClipboard(ctx, m.GetText()); err != nil {
					return err
				}
				// Give it a moment to settle, then ctrl+V
				select {
				case <-ctx.Done():
				case <-wait(500):
				}
				return a.service.Key(spb.KeyEvent_PRESS, 50, true)
			})
			answer(d, channel, reply, err, "")
		}()
	})
	on(d, &pb.CopyMessage{}, func(channel string, _ *pb.CopyMessage, reply *wire.Replier) {
		go func() {
			var text string
			err := timed(func(ctx context.Context) (err error) {
				text, err = a.service.Clipboard(ctx)
				return err
			})
			answer(d, channel, reply, err, text)
		}()
	})
	on(d, &pb.AirplaneSetMessage{}, func(channel string, m *pb.AirplaneSetMessage, reply *wire.Replier) {
		go func() {
			mode := "disable"
			if m.GetEnabled() {
				mode = "enable"
			}
			err := timed(func(ctx context.Context) error {
				_, err := d.ADB.ShellOutput(ctx, "cmd connectivity airplane-mode "+mode)
				return err
			})
			answer(d, channel, reply, err, "")
		}()
	})
	toggle := func(set func(context.Context, bool) error) func(string, bool, *wire.Replier) {
		return func(channel string, enabled bool, reply *wire.Replier) {
			go answer(d, channel, reply, timed(func(ctx context.Context) error { return set(ctx, enabled) }), "")
		}
	}
	status := func(get func(context.Context) (bool, error), yes, no string) func(string, *wire.Replier) {
		return func(channel string, reply *wire.Replier) {
			go func() {
				var on bool
				err := timed(func(ctx context.Context) (err error) {
					on, err = get(ctx)
					return err
				})
				word := no
				if on {
					word = yes
				}
				answer(d, channel, reply, err, word)
			}()
		}
	}
	setWifi := toggle(a.service.SetWifi)
	on(d, &pb.WifiSetEnabledMessage{}, func(c string, m *pb.WifiSetEnabledMessage, r *wire.Replier) { setWifi(c, m.GetEnabled(), r) })
	wifi := status(a.service.Wifi, "wifi_enabled", "wifi_disabled")
	on(d, &pb.WifiGetStatusMessage{}, func(c string, _ *pb.WifiGetStatusMessage, r *wire.Replier) { wifi(c, r) })
	setBluetooth := toggle(a.service.SetBluetooth)
	on(d, &pb.BluetoothSetEnabledMessage{}, func(c string, m *pb.BluetoothSetEnabledMessage, r *wire.Replier) {
		setBluetooth(c, m.GetEnabled(), r)
	})
	bluetooth := status(a.service.Bluetooth, "bluetooth_enabled", "bluetooth_disabled")
	on(d, &pb.BluetoothGetStatusMessage{}, func(c string, _ *pb.BluetoothGetStatusMessage, r *wire.Replier) { bluetooth(c, r) })
	on(d, &pb.BluetoothCleanBondedMessage{}, func(channel string, _ *pb.BluetoothCleanBondedMessage, reply *wire.Replier) {
		go answer(d, channel, reply, timed(a.service.CleanBluetoothBonds), "")
	})
	sd := status(a.service.SDMounted, "sd_mounted", "sd_unmounted")
	on(d, &pb.SdStatusMessage{}, func(c string, _ *pb.SdStatusMessage, r *wire.Replier) { sd(c, r) })
	on(d, &pb.RingerSetMessage{}, func(channel string, m *pb.RingerSetMessage, reply *wire.Replier) {
		go answer(d, channel, reply, timed(func(ctx context.Context) error {
			return a.service.SetRingerMode(ctx, spb.RingerMode(m.GetMode()))
		}), "")
	})
	on(d, &pb.RingerGetMessage{}, func(channel string, _ *pb.RingerGetMessage, reply *wire.Replier) {
		go func() {
			var mode spb.RingerMode
			err := timed(func(ctx context.Context) (err error) {
				mode, err = a.service.RingerMode(ctx)
				return err
			})
			if err != nil {
				answer(d, channel, reply, err, "")
				return
			}
			d.Transport.Send(channel, reply.Okay("success", mode.String()))
		}()
	})
	on(d, &pb.RebootMessage{}, func(channel string, _ *pb.RebootMessage, reply *wire.Replier) {
		d.Log.Warn("rebooting")
		go answer(d, channel, reply, timed(d.ADB.Reboot), "")
	})
}

// loadBrowsers publishes the browsers of the device (plugins/browser.ts).
func (a *Android) loadBrowsers(d *Device) {
	err := timed(func(ctx context.Context) error {
		r, err := a.service.Browsers(ctx)
		if err == nil {
			a.updateBrowsers(d, r.GetSelected(), r.GetApps())
		}
		return err
	})
	if err != nil {
		d.Log.Warn("unable to load browsers", "err", err)
	}
}

func browserPackage(component string) string {
	pkg, _, _ := strings.Cut(component, "/")
	return pkg
}

func (a *Android) updateBrowsers(d *Device, selected bool, apps []*spb.BrowserApp) {
	list := []*pb.DeviceBrowserAppMessage{}
	for _, app := range apps {
		info, ok := browserDB[browserPackage(app.GetComponent())]
		if !ok {
			d.Log.Warn("unmapped browser", "package", browserPackage(app.GetComponent()))
			continue
		}
		list = append(list, &pb.DeviceBrowserAppMessage{
			Id: app.Component, Type: proto.String(info.id), Name: proto.String(info.name),
			Selected: app.Selected, System: app.System,
		})
	}
	sort.SliceStable(list, func(i, j int) bool {
		return strings.ToLower(list[i].GetName()) < strings.ToLower(list[j].GetName())
	})
	send(d, &pb.DeviceBrowserMessage{Serial: proto.String(d.Serial), Selected: proto.Bool(selected), Apps: list})
}

// startActivity is `am start` as adbkit builds it.
func startActivity(ctx context.Context, client *adb.Client, action, component, data string, categories []string, flags int) error {
	args := []string{"am", "start"}
	if action != "" {
		args = append(args, "-a", action)
	}
	if data != "" {
		args = append(args, "-d", data)
	}
	for _, c := range categories {
		args = append(args, "-c", c)
	}
	if component != "" {
		args = append(args, "-n", component)
	}
	if flags != 0 {
		args = append(args, "-f", itoa(flags))
	}
	out, err := client.ShellOutput(ctx, adb.Command(args...))
	if err != nil {
		return err
	}
	for _, line := range strings.Split(string(out), "\n") {
		if strings.HasPrefix(line, "Error") {
			return &adb.Error{Message: strings.TrimSpace(line)}
		}
	}
	return nil
}

func (a *Android) browserCommands(d *Device) {
	on(d, &pb.BrowserOpenMessage{}, func(channel string, m *pb.BrowserOpenMessage, reply *wire.Replier) {
		url := m.GetUrl()
		// A URL without :// may hold user:password
		if !strings.Contains(url, "://") {
			url = "http://" + url
		}
		go func() {
			err := timed(func(ctx context.Context) error {
				return startActivity(ctx, d.ADB, "android.intent.action.VIEW", m.GetBrowser(), url, nil, 0)
			})
			if err != nil {
				d.Log.Error("failed to open URL", "url", url, "err", err)
				d.Transport.Send(channel, reply.Fail("", nil))
				return
			}
			d.Transport.Send(channel, reply.Okay("", nil))
		}()
	})
	on(d, &pb.BrowserClearMessage{}, func(channel string, m *pb.BrowserClearMessage, reply *wire.Replier) {
		go func() {
			err := timed(func(ctx context.Context) error {
				out, err := d.ADB.ShellOutput(ctx, adb.Command("pm", "clear", browserPackage(m.GetBrowser())))
				if err == nil && !strings.Contains(string(out), "Success") {
					err = &adb.Error{Message: strings.TrimSpace(string(out))}
				}
				return err
			})
			if err != nil {
				d.Transport.Send(channel, reply.Fail("", nil))
				return
			}
			d.Transport.Send(channel, reply.Okay("", nil))
		}()
	})
}
