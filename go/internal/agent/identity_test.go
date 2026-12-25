package agent

import (
	"context"
	"fmt"
	"strings"
	"testing"
)

type fakeShell map[string]string

func (f fakeShell) ShellOutput(_ context.Context, command string) ([]byte, error) {
	out, ok := f[command]
	if !ok {
		return nil, fmt.Errorf("unexpected command %q", command)
	}
	return []byte(out), nil
}

const getprop = "[ro.product.model]: [Pixel 7]\r\n[ro.product.brand]: [google]\r\n" +
	"[ro.product.manufacturer]: [Google]\r\n[ro.build.version.sdk]: [34]\r\n" +
	"[ro.build.version.release]: [14]\r\n[ro.product.cpu.abi]: [arm64-v8a]\r\n" +
	"[ro.product.name]: [panther]\r\n[ro.board.platform]: [gs201]\r\n" +
	"[ro.opengles.version]: [196610]\r\n[gsm.operator.alpha]: [Beeline]\r\n" +
	"[multi.line]: [a\nb]\r\n"

func TestIdentity(t *testing.T) {
	sh := fakeShell{
		"getprop": getprop,
		"ip addr show wlan0  | grep 'link/ether '| cut -d' ' -f6 | xargs echo mac_address:": "mac_address: aa:bb:cc:dd:ee:ff\n",
		"cat /proc/meminfo | grep MemTotal":                                                 "MemTotal:        7843284 kB\n",
		"settings get global device_name":                                                   "null\n",
		"settings get secure bluetooth_name":                                                "My Pixel\n",
		"wm size":                                                                           "Physical size: 1080x2400\nOverride size: 720x1600\n",
		"wm density":                                                                        "Physical density: 420\n",
		"dumpsys display":                                                                   "mBaseDisplayInfo=DisplayInfo{real 1080 x 2400, rotation 1, 90.0 fps, FLAG_SECURE}",
	}
	ctx := context.Background()
	props, err := LoadProperties(ctx, sh)
	if err != nil {
		t.Fatal(err)
	}
	if props["multi.line"] != "a\nb" || props["mac_address"] != "aa:bb:cc:dd:ee:ff" || props["ram"] != "7843284" {
		t.Fatalf("props %q %q %q", props["multi.line"], props["mac_address"], props["ram"])
	}
	id := Identity("s1", props, MarketName(ctx, sh, props), LoadDisplay(ctx, sh, props))
	got := fmt.Sprintf("%s|%s|%s|%s|%s|%s|%s", id.GetManufacturer(), id.GetModel(), id.GetMarketName(),
		id.GetOpenGLESVersion(), id.GetOperator(), id.GetSdk(), id.GetVersion())
	if got != "GOOGLE|Pixel 7|My Pixel|3.2|Beeline|34|14" {
		t.Fatal(got)
	}
	d := id.GetDisplay()
	if d.GetWidth() != 720 || d.GetHeight() != 1600 || d.GetXdpi() != 420 || d.GetRotation() != 90 ||
		d.GetFps() != 90 || !d.GetSecure() || fmt.Sprintf("%.3f", d.GetDensity()) != "2.625" {
		t.Fatalf("display %v", d)
	}
}

func TestDisplayVendors(t *testing.T) {
	wm := "Physical size: 1080x2400\nOverride size: 720x1600\n"
	dump := "DisplayInfo{real 1200 x 2600}"
	for _, c := range []struct{ manufacturer, want string }{
		{"Xiaomi", "1080x2400"}, {"HONOR", "1200x2600"}, {"samsung", "720x1600"},
	} {
		d := DisplayFrom(c.manufacturer, wm, "Override density: 320\nPhysical density: 440", dump, "")
		if got := fmt.Sprintf("%dx%d", d.GetWidth(), d.GetHeight()); got != c.want {
			t.Errorf("%s: %s", c.manufacturer, got)
		}
		wantDpi := float32(320)
		if strings.EqualFold(c.manufacturer, "xiaomi") {
			wantDpi = 440
		}
		if d.GetXdpi() != wantDpi {
			t.Errorf("%s dpi %v", c.manufacturer, d.GetXdpi())
		}
	}
	if d := DisplayFrom("x", "", "", "", "480"); d.GetXdpi() != 480 || d.GetDensity() != 3 {
		t.Fatalf("lcd density %v", d)
	}
}
