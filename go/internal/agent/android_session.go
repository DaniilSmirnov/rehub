package agent

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/stfservice"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

// ---- screenshots (plugins/screen/capture.ts) ----

func (a *Android) storeDeviceFile(ctx context.Context, d *Device, file, kind, name, contentType, jwt string) (map[string]any, error) {
	defer d.ADB.ShellOutput(context.WithoutCancel(ctx), adb.Command("rm", "-f", file))
	st, err := d.ADB.Stat(ctx, file)
	if err != nil {
		return nil, err
	}
	if st.Size == 0 {
		return nil, errors.New("empty file; possibly a secure screen?")
	}
	data, err := d.ADB.Pull(ctx, file)
	if err != nil {
		return nil, err
	}
	defer data.Close()
	return a.Storage.Store(ctx, kind, name, contentType, data, jwt)
}

func (a *Android) capture(d *Device, minicapApk func() string) {
	on(d, &pb.ScreenCaptureMessage{}, func(channel string, m *pb.ScreenCaptureMessage, reply *wire.Replier) {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancel()
			now := time.Now().UnixMilli()
			name := func(ext string) string { return fmt.Sprintf("%s_%d.%s", d.Serial, now, ext) }
			png := fmt.Sprintf("/data/local/tmp/rehub-screenshot-%d.png", now)
			d.ADB.ShellOutput(ctx, adb.Command("screencap", "-p", png))
			file, err := a.storeDeviceFile(ctx, d, png, "image", name("png"), "image/png", m.GetJwt())
			if err != nil && minicapApk() != "" {
				d.Log.Warn("screencap failed, falling back to minicap", "err", err)
				disp := d.Identity.GetDisplay()
				jpg := fmt.Sprintf("/data/local/tmp/minicap_%d.jpg", now)
				projection := fmt.Sprintf("%dx%d@%dx%d/%d", disp.GetWidth(), disp.GetHeight(), disp.GetWidth(), disp.GetHeight(), disp.GetRotation())
				d.ADB.ShellOutput(ctx, fmt.Sprintf("%s -P %s -s >%s", minicapApk(), projection, jpg))
				file, err = a.storeDeviceFile(ctx, d, jpg, "image", name("jpg"), "image/jpeg", m.GetJwt())
			}
			if err != nil {
				d.Log.Error("screen capture failed", "err", err)
				d.Transport.Send(channel, reply.Fail(err.Error(), nil))
				return
			}
			d.Transport.Send(channel, reply.Okay("success", file))
		}()
	})
}

// ---- recording (plugins/screen/record.ts, util/screen-recorder.ts) ----

const (
	segmentSeconds     = 180
	defaultBitRate     = 4_000_000
	maxBitRate         = 20_000_000
	defaultMaxDuration = 30 * 60
	maxDuration        = 2 * 60 * 60
)

var errRecorder = errors.New("recorder")

type recorderError struct{ msg string }

func (e *recorderError) Error() string { return e.msg }
func (e *recorderError) Unwrap() error { return errRecorder }

func clampInt(value uint32, fallback, max int) int {
	if value == 0 {
		return fallback
	}
	return int(math.Min(float64(value), float64(max)))
}

// recording is a screenrecord chain of segments of up to 3 minutes.
type recording struct {
	id       string
	segments []string
	stopping bool
	done     chan struct{}
}

type recorder struct {
	d      *Device
	mu     sync.Mutex
	active *recording
}

func (r *recorder) start(bitRate, duration uint32) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.active != nil {
		return &recorderError{"A recording is already running"}
	}
	rate := clampInt(bitRate, defaultBitRate, maxBitRate)
	limit := clampInt(duration, defaultMaxDuration, maxDuration)
	rec := &recording{id: strconv.FormatInt(time.Now().UnixMilli(), 10), done: make(chan struct{})}
	r.active = rec
	deadline := time.Now().Add(time.Duration(limit) * time.Second)
	go func() {
		defer close(rec.done)
		for {
			r.mu.Lock()
			stopping := rec.stopping
			left := int(math.Ceil(time.Until(deadline).Seconds()))
			segment := ""
			if !stopping && left > 0 {
				segment = fmt.Sprintf("/data/local/tmp/devicehub-record-%s-%d.mp4", rec.id, len(rec.segments))
				rec.segments = append(rec.segments, segment)
			}
			r.mu.Unlock()
			if segment == "" {
				return
			}
			_, err := r.d.ADB.ShellOutput(context.Background(), adb.Command("screenrecord",
				"--bit-rate", strconv.Itoa(rate), "--time-limit", strconv.Itoa(min(segmentSeconds, left)), segment))
			if err != nil {
				return
			}
		}
	}()
	return nil
}

func (r *recorder) halt() *recording {
	r.mu.Lock()
	rec := r.active
	if rec != nil {
		rec.stopping = true
	}
	r.mu.Unlock()
	if rec == nil {
		return nil
	}
	for {
		r.d.ADB.ShellOutput(context.Background(), "kill -INT $(pidof screenrecord) 2>/dev/null; true")
		select {
		case <-rec.done:
			r.mu.Lock()
			r.active = nil
			r.mu.Unlock()
			return rec
		case <-time.After(time.Second):
		}
	}
}

func (a *Android) record(d *Device) {
	r := &recorder{d: d}
	on(d, &pb.ScreenRecordStartMessage{}, func(channel string, m *pb.ScreenRecordStartMessage, reply *wire.Replier) {
		if err := r.start(m.GetBitRate(), m.GetMaxDuration()); err != nil {
			d.Transport.Send(channel, reply.Fail(err.Error(), nil))
			return
		}
		d.Log.Info("recording the screen")
		d.Transport.Send(channel, reply.Okay("success", nil))
	})
	on(d, &pb.ScreenRecordStopMessage{}, func(channel string, m *pb.ScreenRecordStopMessage, reply *wire.Replier) {
		go func() {
			rec := r.halt()
			if rec == nil {
				d.Transport.Send(channel, reply.Fail("No recording is running", nil))
				return
			}
			type recorded struct {
				Href string `json:"href"`
				Name string `json:"name"`
			}
			files := []recorded{}
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
			defer cancel()
			for i, segment := range rec.segments {
				name := fmt.Sprintf("%s-%s-%d.mp4", d.Serial, rec.id, i+1)
				file, err := a.storeDeviceFile(ctx, d, segment, "blob", name, "video/mp4", m.GetJwt())
				if err != nil {
					continue
				}
				href, _ := file["href"].(string)
				files = append(files, recorded{href, name})
			}
			if len(files) == 0 {
				d.Transport.Send(channel, reply.Fail("Nothing was recorded; the screen may be protected", nil))
				return
			}
			d.Log.Info("recorded screen", "segments", len(files))
			d.Transport.Send(channel, reply.Okay("success", map[string]any{"files": files}))
		}()
	})
	d.Group.OnLeave(func(device.Owner, string) {
		go func() {
			if rec := r.halt(); rec != nil {
				d.Log.Info("discarding the recording of the released device")
				for _, segment := range rec.segments {
					d.ADB.ShellOutput(context.Background(), adb.Command("rm", "-f", segment))
				}
			}
		}()
	})
}

// ---- cleanup after a session (plugins/cleanup.ts, util/cleanup-*.ts) ----

// Cleanup configures what happens to a device a user releases (--cleanup…).
type Cleanup struct {
	Enabled          bool
	Folders          []string
	ClearPackages    []string
	DisableBluetooth bool
	BluetoothBonds   bool
	ResetSettings    bool
	RebootEvery      int
}

var (
	protectedPackages = map[string]bool{"android": true, "com.android.systemui": true, "com.android.shell": true,
		"com.android.phone": true, "com.android.providers.settings": true, stfservice.Package: true}
	protectedFolders = []string{"/system", "/boot", "/proc", "/vendor", "/dev", "/sys", "/apex", "/product"}
	serviceFile      = regexp.MustCompile(`^(minicap|minicap\.so|minicap\.apk|minitouch|minirev|devicehub-scrcpy-server-.*\.jar)$`)
	settingsReset    = [][]string{
		{"settings", "put", "system", "font_scale", "1.0"},
		{"settings", "put", "global", "window_animation_scale", "1"},
		{"settings", "put", "global", "transition_animation_scale", "1"},
		{"settings", "put", "global", "animator_duration_scale", "1"},
		{"settings", "put", "system", "accelerometer_rotation", "1"},
		{"settings", "put", "system", "user_rotation", "0"},
	}
)

// CheckClearPackages refuses names that are not packages or are system ones.
func CheckClearPackages(packages []string) ([]string, error) {
	seen := map[string]bool{}
	var out []string
	for _, pkg := range packages {
		pkg = strings.TrimSpace(pkg)
		if pkg == "" || seen[pkg] {
			continue
		}
		seen[pkg] = true
		if !packageName.MatchString(pkg) {
			return nil, fmt.Errorf("cleanup of %q is not allowed: not a package name", pkg)
		}
		if protectedPackages[pkg] {
			return nil, fmt.Errorf("cleanup of system package %q is not allowed", pkg)
		}
		out = append(out, pkg)
	}
	return out, nil
}

// CheckCleanupFolders refuses / and system folders.
func CheckCleanupFolders(folders []string) ([]string, error) {
	var out []string
	for _, folder := range folders {
		normalized := strings.TrimRight(path.Clean(folder), "/")
		if !path.IsAbs(normalized) || normalized == "" {
			return nil, fmt.Errorf("cleanup of %q is not allowed: give an absolute folder below /", folder)
		}
		for _, system := range protectedFolders {
			if normalized == system || strings.HasPrefix(normalized, system+"/") {
				return nil, fmt.Errorf("cleanup of system folder %q is not allowed", folder)
			}
		}
		out = append(out, normalized)
	}
	return out, nil
}

func listPackages(ctx context.Context, client *adb.Client) ([]string, error) {
	out, err := client.ShellOutput(ctx, "pm list packages 2>/dev/null")
	if err != nil {
		return nil, err
	}
	var packages []string
	for _, line := range strings.Split(string(out), "\n") {
		if pkg, ok := strings.CutPrefix(strings.TrimSpace(line), "package:"); ok {
			packages = append(packages, pkg)
		}
	}
	return packages, nil
}

func (a *Android) cleanup(ctx context.Context, d *Device, c Cleanup) error {
	if !c.Enabled {
		return nil
	}
	folders, err := CheckCleanupFolders(c.Folders)
	if err != nil {
		return err
	}
	clear, err := CheckClearPackages(c.ClearPackages)
	if err != nil {
		return err
	}
	initial, err := listPackages(ctx, d.ADB)
	if err != nil {
		return err
	}
	keep := map[string]bool{stfservice.Package: true}
	for _, pkg := range initial {
		keep[pkg] = true
	}
	sessions := 0
	d.Group.OnLeave(func(device.Owner, string) {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
			defer cancel()
			reboot := false
			if c.RebootEvery > 0 {
				sessions++
				if sessions >= c.RebootEvery {
					sessions, reboot = 0, true
				}
			}
			if current, err := listPackages(ctx, d.ADB); err == nil {
				for _, pkg := range current {
					if !keep[pkg] {
						d.Log.Info("cleaning up package", "package", pkg)
						uninstall(ctx, d.ADB, pkg)
					}
				}
			}
			if c.BluetoothBonds {
				a.service.CleanBluetoothBonds(ctx)
			}
			if c.DisableBluetooth {
				if on, err := a.service.Bluetooth(ctx); err == nil && on {
					a.service.SetBluetooth(ctx, false)
				}
			}
			for _, folder := range folders {
				entries, err := d.ADB.List(ctx, folder)
				if err != nil {
					d.Log.Warn("unable to clean up folder", "folder", folder, "err", err)
					continue
				}
				for _, e := range entries {
					if !serviceFile.MatchString(e.Name) {
						d.ADB.ShellOutput(ctx, adb.Command("rm", "-rf", path.Join(folder, e.Name)))
					}
				}
			}
			for _, pkg := range clear {
				d.ADB.ShellOutput(ctx, adb.Command("pm", "clear", pkg))
			}
			if c.ResetSettings {
				for _, command := range settingsReset {
					d.ADB.ShellOutput(ctx, adb.Command(command...))
				}
			}
			if reboot {
				d.Log.Warn("rebooting after sessions", "every", c.RebootEvery)
				d.ADB.Reboot(ctx)
			}
		}()
	})
	return nil
}

// ---- emulator reset (plugins/emulator-reset.ts, util/emulator-console.ts) ----

var emulatorSerial = regexp.MustCompile(`^emulator-(\d+)$`)

// KillEmulator stops an emulator through its console, authenticating with
// ~/.emulator_console_auth_token when there is one.
func KillEmulator(port int) error {
	token := ""
	if home, err := os.UserHomeDir(); err == nil {
		if data, err := os.ReadFile(filepath.Join(home, ".emulator_console_auth_token")); err == nil {
			token = strings.TrimSpace(string(data))
		}
	}
	conn, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), 10*time.Second)
	if err != nil {
		return err
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(10 * time.Second))
	buf := make([]byte, 4096)
	var banner strings.Builder
	for !regexp.MustCompile(`OK\r?\n`).MatchString(banner.String()) {
		n, err := conn.Read(buf)
		if err != nil {
			return err
		}
		banner.Write(buf[:n])
	}
	commands := "kill\n"
	if token != "" {
		commands = "auth " + token + "\n" + commands
	}
	_, err = conn.Write([]byte(commands))
	for err == nil {
		_, err = conn.Read(buf)
	}
	return nil
}

func (a *Android) emulatorReset(d *Device) {
	m := emulatorSerial.FindStringSubmatch(d.Serial)
	if !a.EmulatorReset || m == nil {
		return
	}
	port, _ := strconv.Atoi(m[1])
	d.Group.OnLeave(func(device.Owner, string) {
		d.Log.Info("resetting the emulator for the next user")
		go func() {
			if err := KillEmulator(port); err != nil {
				d.Log.Warn("unable to stop the emulator", "err", err)
			}
		}()
	})
}
