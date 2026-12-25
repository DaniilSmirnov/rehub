package agent

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"

	"path"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

func wait(ms int) <-chan time.Time { return time.After(time.Duration(ms) * time.Millisecond) }

func itoa(n int) string { return fmt.Sprint(n) }

// shellCommands runs ShellCommandMessage and streams the output as progress
// (plugins/shell.ts). Keepalives extend its timeout.
func (a *Android) shellCommands(d *Device) {
	var mu sync.Mutex
	keepalive := map[*time.Timer]struct{}{}
	on(d, &pb.ShellKeepAliveMessage{}, func(_ string, m *pb.ShellKeepAliveMessage, _ *wire.Replier) {
		mu.Lock()
		defer mu.Unlock()
		for timer := range keepalive {
			timer.Reset(time.Duration(m.GetTimeout()) * time.Millisecond)
		}
	})
	on(d, &pb.ShellCommandMessage{}, func(channel string, m *pb.ShellCommandMessage, reply *wire.Replier) {
		d.Log.Info("running shell command", "command", m.GetCommand())
		go func() {
			conn, err := d.ADB.Shell(context.Background(), m.GetCommand())
			if err != nil {
				d.Transport.Send(channel, reply.Fail(err.Error(), nil))
				return
			}
			defer conn.Close()
			timer := time.AfterFunc(time.Duration(m.GetTimeout())*time.Millisecond, func() { conn.Close() })
			mu.Lock()
			keepalive[timer] = struct{}{}
			mu.Unlock()
			defer func() {
				timer.Stop()
				mu.Lock()
				delete(keepalive, timer)
				mu.Unlock()
			}()
			chunk := make([]byte, 64*1024)
			for {
				n, err := conn.Read(chunk)
				if n > 0 {
					d.Transport.Send(channel, reply.Progress(string(chunk[:n]), 0))
				}
				if err != nil {
					break
				}
			}
			d.Transport.Send(channel, reply.Okay("", nil))
		}()
	})
}

// LogcatEntry is one entry of `logcat -B`.
type LogcatEntry struct {
	Date     time.Time
	PID, TID int32
	Priority uint8
	Tag      string
	Message  string
}

// LogcatReader parses `echo && logcat -B` output: the echo tells whether the
// shell turns \n into \r\n, which then has to be undone (adbkit LineTransform).
type LogcatReader struct {
	r        *bufio.Reader
	detected bool
	crlf     bool
	buf      []byte
}

func NewLogcatReader(r io.Reader) *LogcatReader {
	return &LogcatReader{r: bufio.NewReaderSize(r, 64*1024)}
}

func (l *LogcatReader) fill() error {
	if !l.detected {
		first, err := l.r.ReadByte()
		if err != nil {
			return err
		}
		if first != '\n' {
			l.crlf = true
			if _, err := l.r.ReadByte(); err != nil {
				return err
			}
		}
		l.detected = true
	}
	chunk := make([]byte, 32*1024)
	n, err := l.r.Read(chunk)
	chunk = chunk[:n]
	if l.crlf {
		chunk = l.fixLineFeeds(chunk)
	}
	l.buf = append(l.buf, chunk...)
	return err
}

func (l *LogcatReader) fixLineFeeds(chunk []byte) []byte {
	out := chunk[:0:0]
	for i := 0; i < len(chunk); i++ {
		if chunk[i] == '\r' {
			if i == len(chunk)-1 {
				// Might be a \r\n split over two reads
				next, err := l.r.Peek(1)
				if err == nil && next[0] == '\n' {
					continue
				}
			} else if chunk[i+1] == '\n' {
				continue
			}
		}
		out = append(out, chunk[i])
	}
	return out
}

// Next returns the next entry.
func (l *LogcatReader) Next() (LogcatEntry, error) {
	for {
		if len(l.buf) > 4 {
			length := int(binary.LittleEndian.Uint16(l.buf))
			headerSize := int(binary.LittleEndian.Uint16(l.buf[2:]))
			if headerSize < 20 || headerSize > 100 {
				headerSize = 20
			}
			if len(l.buf) >= headerSize+length {
				header, data := l.buf[:headerSize], l.buf[headerSize:headerSize+length]
				l.buf = l.buf[headerSize+length:]
				e := LogcatEntry{
					PID: int32(binary.LittleEndian.Uint32(header[4:])),
					TID: int32(binary.LittleEndian.Uint32(header[8:])),
					Date: time.Unix(int64(int32(binary.LittleEndian.Uint32(header[12:]))),
						int64(int32(binary.LittleEndian.Uint32(header[16:])))),
				}
				if len(data) == 0 {
					continue
				}
				e.Priority = data[0]
				if end := strings.IndexByte(string(data[1:]), 0); end >= 0 {
					e.Tag = string(data[1 : 1+end])
					message := data[2+end:]
					if len(message) > 0 {
						message = message[:len(message)-1]
					}
					e.Message = string(message)
					return e, nil
				}
				continue
			}
		}
		if err := l.fill(); err != nil {
			return LogcatEntry{}, err
		}
	}
}

// LogcatFilter keeps entries at or above a priority, per tag
// (adbkit-logcat Reader filters).
type LogcatFilter struct {
	All  int
	Tags map[string]int
}

func NewLogcatFilter(filters []*pb.LogcatFilter) LogcatFilter {
	f := LogcatFilter{All: -1, Tags: map[string]int{}}
	if len(filters) > 0 {
		f.All = 8 // silent
		for _, filter := range filters {
			if filter.GetTag() == "*" {
				f.All = int(filter.GetPriority())
			} else {
				f.Tags[filter.GetTag()] = int(filter.GetPriority())
			}
		}
	}
	return f
}

func (f LogcatFilter) Keep(e LogcatEntry) bool {
	wanted, ok := f.Tags[e.Tag]
	if !ok {
		wanted = f.All
	}
	return int(e.Priority) >= wanted
}

func (a *Android) logcat(ctx context.Context, d *Device) {
	var (
		mu     sync.Mutex
		stop   func()
		filter LogcatFilter
	)
	stopLogcat := func() {
		mu.Lock()
		defer mu.Unlock()
		if stop != nil {
			d.Log.Info("stopping logcat")
			stop()
			stop = nil
		}
	}
	d.Group.OnLeave(func(device.Owner, string) { stopLogcat() })
	on(d, &pb.LogcatStartMessage{}, func(channel string, m *pb.LogcatStartMessage, reply *wire.Replier) {
		owner, err := d.Group.Owner()
		if err != nil {
			d.Transport.Send(channel, reply.Fail("fail", nil))
			return
		}
		stopLogcat()
		conn, err := d.ADB.Shell(ctx, "echo && logcat -c 2>/dev/null && logcat -B *:I 2>/dev/null")
		if err != nil {
			d.Log.Error("unable to open logcat", "err", err)
			d.Transport.Send(channel, reply.Fail("fail", nil))
			return
		}
		mu.Lock()
		stop = func() { conn.Close() }
		filter = NewLogcatFilter(m.GetFilters())
		mu.Unlock()
		go func() {
			reader := NewLogcatReader(conn)
			for {
				e, err := reader.Next()
				if err != nil {
					return
				}
				mu.Lock()
				keep := filter.Keep(e)
				mu.Unlock()
				if !keep {
					continue
				}
				d.Transport.Send(owner.Group, wire.MustPack(&pb.DeviceLogcatEntryMessage{
					Serial:   proto.String(d.Serial),
					Date:     proto.Float64(float64(e.Date.UnixMilli()) / 1000),
					Pid:      proto.Uint32(uint32(e.PID)),
					Tid:      proto.Uint32(uint32(e.TID)),
					Priority: proto.Uint32(uint32(e.Priority)),
					Tag:      proto.String(e.Tag),
					Message:  proto.String(e.Message),
				}, ""))
			}
		}()
		d.Transport.Send(channel, reply.Okay("success", nil))
	})
	on(d, &pb.LogcatApplyFiltersMessage{}, func(channel string, m *pb.LogcatApplyFiltersMessage, reply *wire.Replier) {
		mu.Lock()
		running := stop != nil
		if running {
			filter = NewLogcatFilter(m.GetFilters())
		}
		mu.Unlock()
		if !running {
			d.Transport.Send(channel, reply.Fail("fail", nil))
			return
		}
		d.Transport.Send(channel, reply.Okay("success", nil))
	})
	on(d, &pb.LogcatStopMessage{}, func(channel string, _ *pb.LogcatStopMessage, reply *wire.Replier) {
		stopLogcat()
		d.Transport.Send(channel, reply.Okay("success", nil))
	})
	go func() {
		<-ctx.Done()
		stopLogcat()
	}()
}

type manifest struct {
	Package     string `json:"package"`
	Application struct {
		LauncherActivities []json.RawMessage `json:"launcherActivities"`
	} `json:"application"`
}

// apps installs and uninstalls packages (plugins/install.ts).
func (a *Android) apps(d *Device) {
	on(d, &pb.InstallMessage{}, func(channel string, m *pb.InstallMessage, reply *wire.Replier) {
		go a.install(d, channel, m, reply)
	})
	on(d, &pb.UninstallMessage{}, func(channel string, m *pb.UninstallMessage, reply *wire.Replier) {
		go func() {
			err := timed(func(ctx context.Context) error { return uninstall(ctx, d.ADB, m.GetPackageName()) })
			if err != nil {
				d.Log.Error("uninstall failed", "err", err)
				d.Transport.Send(channel, reply.Fail("fail", nil))
				return
			}
			d.Transport.Send(channel, reply.Okay("success", nil))
		}()
	})
}

func uninstall(ctx context.Context, client *adb.Client, pkg string) error {
	out, err := client.ShellOutput(ctx, adb.Command("pm", "uninstall", pkg))
	if err != nil {
		return err
	}
	if text := string(out); !strings.Contains(text, "Success") && !strings.Contains(text, "Unknown package") {
		return &adb.Error{Message: strings.TrimSpace(text)}
	}
	return nil
}

var installFlag = regexp.MustCompile(`^-[A-Za-z-]+$|^--[a-z-]+(=[\w.-]+)?$|^\d+$`)

func (a *Android) install(d *Device, channel string, m *pb.InstallMessage, reply *wire.Replier) {
	var man manifest
	json.Unmarshal([]byte(m.GetManifest()), &man)
	progress := func(data string, p uint32) {
		if !m.GetIsApi() {
			d.Transport.Send(channel, reply.Progress(data, p))
		}
	}
	result := func(text string) {
		d.Transport.Send(channel, wire.MustPack(&pb.InstallResultMessage{Serial: proto.String(d.Serial), Result: proto.String(text)}, ""))
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	d.Log.Info("installing package", "package", man.Package, "href", m.GetHref())
	progress("pushing_app", 0)

	const target = "/data/local/tmp/install_app.apk"
	push := func() error {
		body, _, err := a.Storage.Get(ctx, m.GetHref(), channel, m.GetJwt())
		if err != nil {
			return err
		}
		defer body.Close()
		if err := d.ADB.Push(ctx, body, target, 0o755); err != nil {
			return err
		}
		st, err := d.ADB.Stat(ctx, target)
		if err != nil {
			return err
		}
		if st.Size == 0 {
			return errors.New("file was pushed but has zero size")
		}
		return nil
	}
	if err := push(); err != nil {
		d.Log.Error("pushing the app failed", "err", err)
		d.Transport.Send(channel, reply.Fail("INSTALL_ERROR_UNKNOWN", nil))
		return
	}
	progress("pushing_app", 50)

	args := []string{"pm", "install"}
	for _, flag := range m.GetInstallFlags() {
		if installFlag.MatchString(flag) {
			args = append(args, flag)
		} else {
			d.Log.Warn("ignoring install flag", "flag", flag)
		}
	}
	command := strings.Join(append(args, target), " ")
	progress("installing_app", 50)
	for attempt := 0; ; attempt++ {
		out, err := d.ADB.ShellOutput(ctx, command)
		text := string(out)
		if err != nil {
			reason := "INSTALL_ERROR_UNKNOWN"
			if errors.Is(err, context.DeadlineExceeded) {
				reason = "INSTALL_ERROR_TIMEOUT"
			}
			d.Transport.Send(channel, reply.Fail(reason, nil))
			return
		}
		if strings.Contains(text, "Success") {
			d.Transport.Send(channel, reply.Okay("Installed successfully", nil))
			result("Installed successfully")
			break
		}
		if attempt == 0 && (strings.Contains(text, "INSTALL_PARSE_FAILED_INCONSISTENT_CERTIFICATES") || strings.Contains(text, "INSTALL_FAILED_VERSION_DOWNGRADE")) {
			d.Log.Info("uninstalling first", "package", man.Package)
			uninstall(ctx, d.ADB, man.Package)
			continue
		}
		d.Log.Error("install failed", "package", man.Package, "result", text)
		d.Transport.Send(channel, reply.Fail(text, nil))
		result(fmt.Sprintf("Tried to install package %s, got %s", man.Package, text))
		return
	}
	if m.GetLaunch() && len(man.Application.LauncherActivities) > 0 {
		progress("launching_app", 90)
		err := startActivity(ctx, d.ADB, "android.intent.action.MAIN", man.Package+"/.MainActivity",
			"", []string{"android.intent.category.LAUNCHER"}, 0x10200000)
		if err == nil {
			progress("launching_app", 100)
		}
	}
}

// files lists directories and uploads files to storage (plugins/filesystem.ts).
func (a *Android) files(d *Device) {
	on(d, &pb.FileSystemListMessage{}, func(channel string, m *pb.FileSystemListMessage, reply *wire.Replier) {
		go func() {
			var entries []adb.Entry
			err := timed(func(ctx context.Context) (err error) {
				entries, err = d.ADB.List(ctx, m.GetDir())
				return err
			})
			if err != nil {
				d.Transport.Send(channel, reply.Fail(err.Error(), nil))
				return
			}
			type entry struct {
				Name  string    `json:"name"`
				Mode  uint32    `json:"mode"`
				Size  uint32    `json:"size"`
				MTime time.Time `json:"mtime"`
			}
			list := make([]entry, len(entries))
			for i, e := range entries {
				list[i] = entry{e.Name, e.Mode, e.Size, e.MTime.UTC()}
			}
			d.Transport.Send(channel, reply.Okay("success", list))
		}()
	})
	on(d, &pb.FileSystemGetMessage{}, func(channel string, m *pb.FileSystemGetMessage, reply *wire.Replier) {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
			defer cancel()
			file, err := func() (map[string]any, error) {
				if _, err := d.ADB.Stat(ctx, m.GetFile()); err != nil {
					return nil, err
				}
				data, err := d.ADB.Pull(ctx, m.GetFile())
				if err != nil {
					return nil, err
				}
				defer data.Close()
				return a.Storage.Store(ctx, "blob", path.Base(m.GetFile()), "application/octet-stream", data, m.GetJwt())
			}()
			if err != nil {
				d.Log.Warn("unable to retrieve file", "file", m.GetFile(), "err", err)
				d.Transport.Send(channel, reply.Fail(err.Error(), nil))
				return
			}
			d.Transport.Send(channel, reply.Okay("success", file))
		}()
	})
}

// ---- environment (plugins/environment.ts, util/environment-commands.ts) ----

var (
	timezoneID  = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$`)
	packageName = regexp.MustCompile(`^[A-Za-z]\w*(\.[A-Za-z]\w*)+$`)
	localeTag   = regexp.MustCompile(`^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$`)
	failureText = regexp.MustCompile(`(?m)^(Error|Exception|Unknown command|java\.lang\.|Security exception)|Exception:`)
	nightOutput = regexp.MustCompile(`Night mode:\s*(yes|no|auto)`)
)

// EnvironmentError is a request the device cannot follow.
type EnvironmentError struct{ msg string }

func (e *EnvironmentError) Error() string { return e.msg }

func envErr(format string, args ...any) error { return &EnvironmentError{fmt.Sprintf(format, args...)} }

func requireSDK(sdk, min int, what string) error {
	if sdk < min {
		return envErr("%s needs Android API %d or newer, this device has %d", what, min, sdk)
	}
	return nil
}

func timezoneCommands(tz string, sdk int) ([][]string, error) {
	if tz == "auto" {
		return [][]string{{"settings", "put", "global", "auto_time_zone", "1"}}, nil
	}
	if !timezoneID.MatchString(tz) {
		return nil, envErr("%q is not a time zone id like Europe/Moscow", tz)
	}
	set := []string{"service", "call", "alarm", "3", "s16", tz}
	if sdk >= 30 {
		set = []string{"cmd", "alarm", "set-timezone", tz}
	}
	return [][]string{{"settings", "put", "global", "auto_time_zone", "0"}, set}, nil
}

func nightModeCommands(mode string, sdk int) ([][]string, error) {
	if mode != "yes" && mode != "no" && mode != "auto" {
		return nil, envErr("Dark mode must be yes, no or auto, not %q", mode)
	}
	if err := requireSDK(sdk, 29, "Dark mode"); err != nil {
		return nil, err
	}
	return [][]string{{"cmd", "uimode", "night", mode}}, nil
}

var locationProviders = []string{"gps", "network"}

func setLocationCommands(lat, lon float64, sdk int) ([][]string, error) {
	if math.IsNaN(lat) || math.IsNaN(lon) || math.IsInf(lat, 0) || math.IsInf(lon, 0) || math.Abs(lat) > 90 || math.Abs(lon) > 180 {
		return nil, envErr("Latitude must be from -90 to 90 and longitude from -180 to 180")
	}
	if err := requireSDK(sdk, 31, "Location emulation"); err != nil {
		return nil, err
	}
	location := fmt.Sprintf("%v,%v", lat, lon)
	commands := [][]string{{"appops", "set", "com.android.shell", "android:mock_location", "allow"}}
	for _, p := range locationProviders {
		commands = append(commands,
			[]string{"cmd", "location", "providers", "add-test-provider", p},
			[]string{"cmd", "location", "providers", "set-test-provider-enabled", p, "true"},
			[]string{"cmd", "location", "providers", "set-test-provider-location", p, "--location", location})
	}
	return commands, nil
}

func clearLocationCommands() [][]string {
	var commands [][]string
	for _, p := range locationProviders {
		commands = append(commands, []string{"cmd", "location", "providers", "remove-test-provider", p})
	}
	return append(commands, []string{"appops", "set", "com.android.shell", "android:mock_location", "default"})
}

func appLocaleCommands(pkg, locales string, sdk int) ([][]string, error) {
	if !packageName.MatchString(pkg) {
		return nil, envErr("%q is not a package name", pkg)
	}
	var tags []string
	for _, tag := range strings.Split(locales, ",") {
		if tag = strings.TrimSpace(tag); tag == "" {
			continue
		}
		if !localeTag.MatchString(tag) {
			return nil, envErr("%q is not a language tag like ru-RU", tag)
		}
		tags = append(tags, tag)
	}
	if err := requireSDK(sdk, 33, "App language"); err != nil {
		return nil, err
	}
	return [][]string{{"cmd", "locale", "set-app-locales", pkg, "--locales", strings.Join(tags, ",")}}, nil
}

type envStep struct {
	name     string
	commands [][]string
}

// PlanEnvironment checks the whole request first, so a bad field changes
// nothing.
func PlanEnvironment(m *pb.DeviceEnvironmentMessage, sdk int) ([]envStep, error) {
	var steps []envStep
	add := func(name string, commands [][]string, err error) error {
		if err == nil {
			steps = append(steps, envStep{name, commands})
		}
		return err
	}
	if tz := m.GetTimezone(); tz != "" {
		c, err := timezoneCommands(tz, sdk)
		if err := add("timezone", c, err); err != nil {
			return nil, err
		}
	}
	if mode := m.GetNightMode(); mode != "" {
		c, err := nightModeCommands(mode, sdk)
		if err := add("nightMode", c, err); err != nil {
			return nil, err
		}
	}
	if m.GetClearLocation() {
		add("location", clearLocationCommands(), nil)
	} else if m.Latitude != nil || m.Longitude != nil {
		lat, lon := math.NaN(), math.NaN()
		if m.Latitude != nil {
			lat = m.GetLatitude()
		}
		if m.Longitude != nil {
			lon = m.GetLongitude()
		}
		c, err := setLocationCommands(lat, lon, sdk)
		if err := add("location", c, err); err != nil {
			return nil, err
		}
	}
	if pkg := m.GetAppLocalePackage(); pkg != "" {
		c, err := appLocaleCommands(pkg, m.GetAppLocales(), sdk)
		if err := add("appLocale", c, err); err != nil {
			return nil, err
		}
	}
	if len(steps) == 0 {
		return nil, envErr("Nothing to change")
	}
	return steps, nil
}

func (a *Android) environment(d *Device) {
	var (
		mu         sync.Mutex
		changed    = map[string]bool{}
		appLocales = map[string]bool{}
		original   struct{ autoTimeZone, timezone, nightMode string }
	)
	run := func(ctx context.Context, command []string) (string, error) {
		out, err := d.ADB.ShellOutput(ctx, adb.Command(command...))
		if err != nil {
			return "", err
		}
		if text := strings.TrimSpace(string(out)); failureText.MatchString(text) {
			return "", errors.New(strings.SplitN(text, "\n", 2)[0])
		}
		return string(out), nil
	}
	read := func(ctx context.Context, command ...string) string {
		out, _ := run(ctx, command)
		return strings.TrimSpace(out)
	}
	on(d, &pb.DeviceEnvironmentMessage{}, func(channel string, m *pb.DeviceEnvironmentMessage, reply *wire.Replier) {
		go func() {
			mu.Lock()
			defer mu.Unlock()
			err := timed(func(ctx context.Context) error {
				steps, err := PlanEnvironment(m, a.sdk)
				if err != nil {
					return err
				}
				for _, step := range steps {
					if !changed[step.name] {
						switch step.name {
						case "timezone":
							original.autoTimeZone = read(ctx, "settings", "get", "global", "auto_time_zone")
							original.timezone = read(ctx, "getprop", "persist.sys.timezone")
						case "nightMode":
							if mm := nightOutput.FindStringSubmatch(read(ctx, "cmd", "uimode", "night")); mm != nil {
								original.nightMode = mm[1]
							}
						}
					}
					d.Log.Info("changing environment", "step", step.name)
					for _, command := range step.commands {
						if _, err := run(ctx, command); err != nil {
							return err
						}
					}
					changed[step.name] = true
					if step.name == "appLocale" {
						appLocales[m.GetAppLocalePackage()] = true
					}
				}
				return nil
			})
			answer(d, channel, reply, err, "success")
		}()
	})
	d.Group.OnLeave(func(device.Owner, string) {
		go func() {
			mu.Lock()
			defer mu.Unlock()
			if len(changed) == 0 && len(appLocales) == 0 {
				return
			}
			d.Log.Info("restoring the environment")
			var commands [][]string
			if changed["timezone"] {
				tz := "auto"
				if original.autoTimeZone == "0" && timezoneID.MatchString(original.timezone) {
					tz = original.timezone
				}
				c, _ := timezoneCommands(tz, a.sdk)
				commands = append(commands, c...)
			}
			if changed["nightMode"] && a.sdk >= 29 {
				mode := original.nightMode
				if mode == "" {
					mode = "no"
				}
				c, _ := nightModeCommands(mode, a.sdk)
				commands = append(commands, c...)
			}
			if changed["location"] {
				commands = append(commands, clearLocationCommands()...)
			}
			if a.sdk >= 33 {
				for pkg := range appLocales {
					c, _ := appLocaleCommands(pkg, "", a.sdk)
					commands = append(commands, c...)
				}
			}
			timed(func(ctx context.Context) error {
				for _, command := range commands {
					if _, err := run(ctx, command); err != nil {
						d.Log.Warn("unable to restore", "command", strings.Join(command, " "), "err", err)
					}
				}
				return nil
			})
			changed = map[string]bool{}
			appLocales = map[string]bool{}
			original.autoTimeZone, original.timezone, original.nightMode = "", "", ""
		}()
	})
}
