// Package goios runs go-ios (https://github.com/danielpaulus/go-ios), the
// iPhone tool of the go-ios backend (lib/units/ios-device/support/go-ios.ts).
package goios

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Tool is the go-ios binary.
type Tool struct {
	Path string
}

func (t Tool) path() string {
	if t.Path == "" {
		return "ios"
	}
	return t.Path
}

func udid(serial string) string { return "--udid=" + serial }

// Command is go-ios with args, not started.
func (t Tool) Command(ctx context.Context, args ...string) *exec.Cmd {
	return exec.CommandContext(ctx, t.path(), args...)
}

// Run runs go-ios and gives its output.
func (t Tool) Run(ctx context.Context, timeout time.Duration, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := t.Command(ctx, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		message := strings.TrimSpace(stderr.String())
		if message == "" {
			message = err.Error()
		}
		return "", fmt.Errorf("%s %s failed: %s", t.path(), args[0], message)
	}
	return stdout.String(), nil
}

// ParseJSON finds the JSON document go-ios prints, after any log lines.
func ParseJSON(output string) (any, error) {
	lines := strings.Split(strings.TrimSpace(output), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		var v any
		if json.Unmarshal([]byte(lines[i]), &v) == nil {
			return v, nil
		}
	}
	if len(output) > 200 {
		output = output[:200]
	}
	return nil, fmt.Errorf("Unexpected go-ios output: %s", output)
}

// List gives the UDIDs of the attached iPhones (`ios list`).
func (t Tool) List(ctx context.Context) ([]string, error) {
	out, err := t.Run(ctx, 15*time.Second, "list")
	if err != nil {
		return nil, err
	}
	v, err := ParseJSON(out)
	if err != nil {
		return nil, err
	}
	object, _ := v.(map[string]any)
	list, _ := object["deviceList"].([]any)
	var udids []string
	for _, item := range list {
		if s, ok := item.(string); ok && s != "" {
			udids = append(udids, s)
		}
	}
	return udids, nil
}

// Description is what the worker reads about a device (`idb describe` in the
// xcode backend).
type Description struct {
	Name         string
	OSVersion    string // "iOS 17.2"
	Architecture string
	ProductType  string // "iPhone14,2"
}

// DescribeInfo maps `ios info` (describeFromInfo).
func DescribeInfo(info map[string]any) Description {
	field := func(name string) string { s, _ := info[name].(string); return s }
	product := field("ProductName")
	if product == "iPhone OS" || product == "" {
		product = "iOS"
	}
	d := Description{Name: field("DeviceName"), Architecture: field("CPUArchitecture"), ProductType: field("ProductType")}
	if v := field("ProductVersion"); v != "" {
		d.OSVersion = product + " " + v
	}
	return d
}

// Describe reads `ios info`.
func (t Tool) Describe(ctx context.Context, serial string) (Description, error) {
	out, err := t.Run(ctx, 30*time.Second, "info", udid(serial))
	if err != nil {
		return Description{}, err
	}
	v, err := ParseJSON(out)
	if err != nil {
		return Description{}, err
	}
	info, _ := v.(map[string]any)
	return DescribeInfo(info), nil
}

// MountImage mounts the developer disk image XCTest needs; an image that is
// already mounted is not an error.
func (t Tool) MountImage(ctx context.Context, serial string) error {
	_, err := t.Run(ctx, 3*time.Minute, "image", "auto", udid(serial))
	return err
}

// Install installs an .ipa.
func (t Tool) Install(ctx context.Context, serial, path string) (string, error) {
	return t.Run(ctx, 10*time.Minute, "install", "--path="+path, udid(serial))
}

var bundleID = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*$`)

// CheckBundleID refuses what is not a CFBundleIdentifier, such as an option.
func CheckBundleID(id string) error {
	if !bundleID.MatchString(id) {
		return fmt.Errorf("Invalid bundle id %q", id)
	}
	return nil
}

// Launch starts an app.
func (t Tool) Launch(ctx context.Context, serial, bundle string) error {
	if err := CheckBundleID(bundle); err != nil {
		return err
	}
	_, err := t.Run(ctx, 3*time.Minute, "launch", bundle, udid(serial))
	return err
}

// Uninstall removes an app.
func (t Tool) Uninstall(ctx context.Context, serial, bundle string) error {
	if err := CheckBundleID(bundle); err != nil {
		return err
	}
	_, err := t.Run(ctx, 3*time.Minute, "uninstall", bundle, udid(serial))
	return err
}

// Reboot restarts the device.
func (t Tool) Reboot(ctx context.Context, serial string) error {
	_, err := t.Run(ctx, time.Minute, "reboot", udid(serial))
	return err
}

// Syslog streams the system log (`ios syslog --nojson`).
func (t Tool) Syslog(ctx context.Context, serial string) *exec.Cmd {
	return t.Command(ctx, "syslog", "--nojson", udid(serial))
}

// WDA is how WebDriverAgent runs.
type WDA struct {
	BundleID           string
	TestRunnerBundleID string
	XCTestConfig       string
	Port, MJPEGPort    int
}

// RunWDAArgs are the arguments of `ios runwda`. WDA listens on the device
// ports the worker forwards, the same numbers as the local ones.
func RunWDAArgs(serial string, w WDA) []string {
	runner := w.TestRunnerBundleID
	if runner == "" {
		runner = w.BundleID + ".xctrunner"
	}
	config := w.XCTestConfig
	if config == "" {
		config = "WebDriverAgentRunner.xctest"
	}
	return []string{"runwda", "--bundleid=" + w.BundleID, "--testrunnerbundleid=" + runner, "--xctestconfig=" + config,
		"--env=USE_PORT=" + strconv.Itoa(w.Port), "--env=MJPEG_SERVER_PORT=" + strconv.Itoa(w.MJPEGPort), udid(serial)}
}

// RunWDA starts WebDriverAgent; it runs until ctx ends.
func (t Tool) RunWDA(ctx context.Context, serial string, w WDA) *exec.Cmd {
	return t.Command(ctx, RunWDAArgs(serial, w)...)
}

// LogEntry is one line of the system log.
type LogEntry struct {
	Date     time.Time
	PID      int
	Priority int
	Tag      string
	Message  string
}

var syslogLine = regexp.MustCompile(`^(\w{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\s+(\S+)\s+([^\[\s]+?)(?:\[(\d+)\])?:?\s+(.*)$`)

// Priorities of the log levels, as devicelog.ts maps them
var priorities = map[string]int{"Fatal": 7, "Error": 6, "Warning": 5, "Default": 4, "Activity": 3, "Notice": 2}

// ParseSyslog reads a line like
// "Dec 25 09:00:00 iPhone SpringBoard(FrontBoard)[58] <Notice>: text".
func ParseSyslog(line string, now time.Time) (LogEntry, bool) {
	m := syslogLine.FindStringSubmatch(strings.TrimRight(line, "\r\x00"))
	if m == nil {
		return LogEntry{}, false
	}
	entry := LogEntry{Tag: m[3], Message: m[5], Priority: 1}
	entry.PID, _ = strconv.Atoi(m[4])
	if at, err := time.ParseInLocation("Jan _2 15:04:05", strings.Join(strings.Fields(m[1]), " "), now.Location()); err == nil {
		at = at.AddDate(now.Year(), 0, 0)
		// The log has no year: a date ahead is last year's
		if at.After(now.Add(24 * time.Hour)) {
			at = at.AddDate(-1, 0, 0)
		}
		entry.Date = at
	}
	if strings.HasPrefix(entry.Message, "<") {
		if end := strings.Index(entry.Message, ">"); end > 0 {
			if p, ok := priorities[entry.Message[1:end]]; ok {
				entry.Priority = p
			}
		}
	}
	return entry, true
}
