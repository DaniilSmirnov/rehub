package agent

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

// Shell is the part of the adb client the identity needs.
type Shell interface {
	ShellOutput(ctx context.Context, command string) ([]byte, error)
}

var propLine = regexp.MustCompile(`(?m)^\[([\s\S]*?)\]: \[([\s\S]*?)\]\r?$`)

// ParseProperties reads getprop output ("[key]: [value]" lines).
func ParseProperties(out string) map[string]string {
	props := map[string]string{}
	for _, m := range propLine.FindAllStringSubmatch(out, -1) {
		props[m[1]] = m[2]
	}
	return props
}

func output(ctx context.Context, sh Shell, command string) string {
	out, err := sh.ShellOutput(ctx, command)
	if err != nil {
		return ""
	}
	return strings.ReplaceAll(string(out), "\r\n", "\n")
}

// LoadProperties reads getprop and adds mac_address and ram the way
// device/support/properties.ts does.
func LoadProperties(ctx context.Context, sh Shell) (map[string]string, error) {
	out, err := sh.ShellOutput(ctx, "getprop")
	if err != nil {
		return nil, fmt.Errorf("unable to read properties: %w", err)
	}
	props := ParseProperties(string(out))

	command := "cat /sys/class/net/wlan0/address | xargs echo mac_address:"
	if sdk, _ := strconv.Atoi(props["ro.build.version.sdk"]); sdk >= 24 {
		command = "ip addr show wlan0  | grep 'link/ether '| cut -d' ' -f6 | xargs echo mac_address:"
	}
	props["mac_address"] = "secured"
	for _, line := range strings.Split(output(ctx, sh, command), "\n") {
		if mac, ok := strings.CutPrefix(line, "mac_address: "); ok && strings.TrimSpace(mac) != "" {
			props["mac_address"] = strings.TrimSpace(mac)
		}
	}

	props["ram"] = "-1"
	if m := regexp.MustCompile(`(?m)^MemTotal:\D*(\d+)`).FindStringSubmatch(output(ctx, sh, "cat /proc/meminfo | grep MemTotal")); m != nil {
		props["ram"] = m[1]
	}
	return props, nil
}

func isAny(manufacturer string, names ...string) bool {
	manufacturer = strings.ToUpper(manufacturer)
	for _, n := range names {
		if strings.Contains(manufacturer, n) {
			return true
		}
	}
	return false
}

// MarketName follows devutil.getDeviceMarketName.
func MarketName(ctx context.Context, sh Shell, props map[string]string) string {
	setting := func(name string) string {
		v := strings.TrimSpace(output(ctx, sh, "settings get "+name))
		if v == "null" {
			return ""
		}
		return v
	}
	if v := setting("global device_name"); v != "" {
		return v
	}
	if v := setting("secure bluetooth_name"); v != "" {
		return v
	}
	switch strings.ToUpper(props["ro.product.manufacturer"]) {
	case "ARCHOS", "GOOGLE":
		return props["ro.product.model"]
	case "HMD GLOBAL":
		return props["ro.product.nickname"]
	case "OPPO":
		if v := setting("secure oppo_device_name"); v != "" {
			return v
		}
		return props["ro.oppo.market.name"]
	case "HUAWEI", "XIAOMI":
		return props["ro.config.marketing_name"]
	case "ITEL MOBILE LIMITED":
		return props["transsion.device.name"]
	default:
		return props["ro.product.device"]
	}
}

type size struct{ w, h int }

func parseSize(re, out string) *size {
	m := regexp.MustCompile(re).FindStringSubmatch(out)
	if m == nil {
		return nil
	}
	w, _ := strconv.Atoi(m[1])
	h, _ := strconv.Atoi(m[2])
	return &size{w, h}
}

func parseFloat(re, out string) (float64, bool) {
	m := regexp.MustCompile(re).FindStringSubmatch(out)
	if m == nil {
		return 0, false
	}
	v, err := strconv.ParseFloat(m[1], 64)
	return v, err == nil
}

// DisplayFrom picks the display of `wm size`, `wm density` and
// `dumpsys display` output with the vendor rules of devutil.getDisplayInfo.
func DisplayFrom(manufacturer, wmSize, wmDensity, dumpsys, lcdDensity string) *pb.DeviceDisplayMessage {
	physical := parseSize(`(?i)Physical size:\s*(\d+)x(\d+)`, wmSize)
	override := parseSize(`(?i)Override size:\s*(\d+)x(\d+)`, wmSize)
	real := parseSize(`(?i)real\s+(\d+)\s*x\s*(\d+)`, dumpsys)
	if real == nil {
		real = parseSize(`(?i)DisplayDeviceInfo\{[^}]*?(\d+)\s*x\s*(\d+)`, dumpsys)
	}
	first := func(sizes ...*size) size {
		for _, s := range sizes {
			if s != nil && s.w > 0 && s.h > 0 {
				return *s
			}
		}
		return size{}
	}
	var chosen size
	switch {
	case isAny(manufacturer, "HUAWEI", "HONOR"):
		chosen = first(real, physical)
	case isAny(manufacturer, "XIAOMI", "REDMI", "POCO"):
		chosen = first(physical, real)
	default:
		chosen = first(override, physical, real)
	}

	physDensity, hasPhys := parseFloat(`(?i)Physical density:\s*(\d+)`, wmDensity)
	overDensity, hasOver := parseFloat(`(?i)Override density:\s*(\d+)`, wmDensity)
	dumpDensity, hasDump := parseFloat(`(?i)density\s+(\d+(?:\.\d+)?)`, dumpsys)
	if !hasDump {
		dumpDensity, hasDump = parseFloat(`(?i)density:\s*(\d+(?:\.\d+)?)`, dumpsys)
	}
	var density float64
	pick := func(values ...struct {
		v  float64
		ok bool
	}) {
		for _, c := range values {
			if c.ok && c.v != 0 {
				density = c.v
				return
			}
		}
	}
	type opt = struct {
		v  float64
		ok bool
	}
	if isAny(manufacturer, "XIAOMI", "REDMI", "POCO") {
		pick(opt{physDensity, hasPhys}, opt{overDensity, hasOver}, opt{dumpDensity, hasDump})
	} else {
		pick(opt{overDensity, hasOver}, opt{physDensity, hasPhys}, opt{dumpDensity, hasDump})
	}
	if density == 0 {
		if lcd, err := strconv.Atoi(lcdDensity); err == nil {
			density = float64(lcd)
		}
	}

	dpi, scale := float32(240), float32(1)
	if density != 0 {
		dpi, scale = float32(density), float32(density/160)
	}
	rotation := int32(0)
	if r, ok := parseFloat(`(?i)rotation\s+(\d+)`, dumpsys); ok {
		rotation = int32(r) * 90
	}
	fps := float32(60)
	if f, ok := parseFloat(`(?i)(\d+(?:\.\d+)?)\s*fps`, dumpsys); ok {
		fps = float32(f)
	}
	diagonal := float32(math.Hypot(float64(chosen.w)/float64(dpi), float64(chosen.h)/float64(dpi)))
	return &pb.DeviceDisplayMessage{
		Id: proto.Int32(0), Width: proto.Int32(int32(chosen.w)), Height: proto.Int32(int32(chosen.h)),
		Rotation: proto.Int32(rotation), Xdpi: proto.Float32(dpi), Ydpi: proto.Float32(dpi),
		Fps: proto.Float32(fps), Density: proto.Float32(scale),
		Secure: proto.Bool(strings.Contains(dumpsys, "FLAG_SECURE")),
		Url:    proto.String(""), Size: proto.Float32(diagonal),
	}
}

// LoadDisplay reads the display of the device.
func LoadDisplay(ctx context.Context, sh Shell, props map[string]string) *pb.DeviceDisplayMessage {
	return DisplayFrom(props["ro.product.manufacturer"],
		output(ctx, sh, "wm size"), output(ctx, sh, "wm density"), output(ctx, sh, "dumpsys display"),
		props["ro.sf.lcd_density"])
}

// Identity is what the device tells the processor about itself when probed
// (devutil.makeIdentity and plugins/probe.ts).
func Identity(serial string, props map[string]string, marketName string, display *pb.DeviceDisplayMessage) *pb.DeviceIdentityMessage {
	model := props["ro.product.model"]
	brand := props["ro.product.brand"]
	manufacturer := props["ro.product.manufacturer"]
	if brand != "" {
		model = strings.TrimPrefix(model, brand)
	}
	model = strings.TrimPrefix(model, manufacturer)
	if custom := props["debug.stf.product.device"]; custom != "" {
		marketName = custom
	}
	if marketName == "" {
		marketName = "default"
	}
	openGLES := "0.0"
	if v, err := strconv.Atoi(props["ro.opengles.version"]); err == nil {
		openGLES = fmt.Sprintf("%d.%d", (v&0xffff0000)>>16, v&0xffff)
	}
	str := proto.String
	id := &pb.DeviceIdentityMessage{
		Serial:          str(serial),
		Platform:        str("Android"),
		Manufacturer:    str(strings.ToUpper(manufacturer)),
		Model:           str(model),
		Version:         str(props["ro.build.version.release"]),
		Abi:             str(props["ro.product.cpu.abi"]),
		Sdk:             str(props["ro.build.version.sdk"]),
		Display:         display,
		Phone:           &pb.DevicePhoneMessage{},
		Product:         str(props["ro.product.name"]),
		CpuPlatform:     str(props["ro.board.platform"]),
		OpenGLESVersion: str(openGLES),
		MarketName:      str(marketName),
		MacAddress:      str(props["mac_address"]),
		Ram:             str(props["ram"]),
	}
	if operator := props["gsm.sim.operator.alpha"]; operator != "" {
		id.Operator = &operator
	} else if operator := props["gsm.operator.alpha"]; operator != "" {
		id.Operator = &operator
	}
	return id
}
