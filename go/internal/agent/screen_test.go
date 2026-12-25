package agent

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

func writeFile(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(filepath.Base(path)), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestScreenPrepare(t *testing.T) {
	root := t.TempDir()
	prebuilt := filepath.Join(root, "node_modules/@devicefarmer/minicap-prebuilt/prebuilt")
	writeFile(t, filepath.Join(prebuilt, "arm64-v8a/bin/minicap"))
	writeFile(t, filepath.Join(prebuilt, "arm64-v8a/lib/android-22/minicap.so"))
	writeFile(t, filepath.Join(prebuilt, "noarch/minicap.apk"))
	writeFile(t, filepath.Join(root, "vendor/scrcpy/scrcpy-server-v"+ScrcpyVersion))

	server, err := adbtest.Start("s1")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	var commands []string
	server.Shell = func(command string) (string, bool) {
		commands = append(commands, command)
		return "", true
	}
	for _, c := range []struct {
		sdk, wantBin string
	}{
		{"22", "LD_LIBRARY_PATH=/data/local/tmp exec /data/local/tmp/minicap"},
		{"34", "CLASSPATH=/data/local/tmp/minicap.apk app_process /system/bin io.devicefarmer.minicap.Main"},
	} {
		d := &Device{
			Serial: "s1", Ports: []int{7400, 7401},
			ADB:      &adb.Client{Addr: server.Addr, Serial: "s1"},
			Props:    map[string]string{"ro.build.version.sdk": c.sdk, "ro.product.cpu.abilist": "arm64-v8a,armeabi-v7a"},
			Identity: &pb.DeviceIdentityMessage{Display: &pb.DeviceDisplayMessage{}},
			Log:      slog.New(slog.NewTextHandler(io.Discard, nil)),
		}
		s := &Screen{Provider: "farm", Config: ScreenConfig{
			URLPattern: "wss://${publicIp}/d/${provider}/${serial}/${publicPort}/", PublicIP: "hub",
			Resources: Resources{Root: root, Scrcpy: true},
		}}
		if err := s.Prepare(context.Background(), d); err != nil {
			t.Fatal(err)
		}
		if s.installed.MinicapBin != c.wantBin || s.installed.ScrcpyJar != "/data/local/tmp/devicehub-scrcpy-server-5.0.1.jar" {
			t.Fatalf("sdk %s: %+v", c.sdk, s.installed)
		}
		if got := d.Identity.GetDisplay().GetUrl(); got != "wss://hub/d/farm/s1/7400/" {
			t.Fatal(got)
		}
	}
	if f, ok := server.File("/data/local/tmp/minicap"); !ok || f.Mode != 0o755 || string(f.Data) != "minicap" {
		t.Fatalf("minicap pushed %v %+v", ok, f)
	}
	if !strings.Contains(strings.Join(commands, ";"), "rm -f /data/local/tmp/minicap.so") {
		t.Fatalf("commands %v", commands)
	}
}

func TestScreenPrepareWithoutMinicap(t *testing.T) {
	d := &Device{Props: map[string]string{"ro.build.version.sdk": "34", "ro.product.cpu.abi": "mips"},
		ADB: &adb.Client{Addr: "127.0.0.1:1", Serial: "x"}, Ports: []int{1, 2},
		Identity: &pb.DeviceIdentityMessage{Display: &pb.DeviceDisplayMessage{}}}
	s := &Screen{Config: ScreenConfig{Resources: Resources{Root: t.TempDir()}}}
	if err := s.Prepare(context.Background(), d); err == nil || !strings.Contains(err.Error(), "no minicap") {
		t.Fatalf("got %v", err)
	}
}

func TestFillTemplate(t *testing.T) {
	if got := ScreenURL("wss://h:443/d/p/<%= publicPort %>/${serial}/<%=nope%>", "ip", 7400, "s1", "p"); got != "wss://h:443/d/p/7400/s1/<%=nope%>" {
		t.Fatal(got)
	}
	if got := ConnectURL("${ slug }:${publicPort}", "ip", 1, "s", "p", "Pixel 7", ""); got != "pixel-7:1" {
		t.Fatal(got)
	}
}
