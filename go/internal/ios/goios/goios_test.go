package goios

import (
	"strings"
	"testing"
	"time"
)

func TestParse(t *testing.T) {
	v, err := ParseJSON("level=info msg=x\n{\"deviceList\":[\"a\",\"\"]}\n")
	if err != nil || v.(map[string]any)["deviceList"] == nil {
		t.Fatal(v, err)
	}
	d := DescribeInfo(map[string]any{"DeviceName": "Dan", "ProductName": "iPhone OS", "ProductVersion": "17.2",
		"CPUArchitecture": "arm64e", "ProductType": "iPhone14,2"})
	if d.OSVersion != "iOS 17.2" || d.Name != "Dan" || d.ProductType != "iPhone14,2" {
		t.Fatal(d)
	}
	if CheckBundleID("com.example.app") != nil || CheckBundleID("--udid=x") == nil {
		t.Fatal("bundle")
	}
	args := strings.Join(RunWDAArgs("U", WDA{BundleID: "com.f.WDA", Port: 8100, MJPEGPort: 9100}), " ")
	if args != "runwda --bundleid=com.f.WDA --testrunnerbundleid=com.f.WDA.xctrunner --xctestconfig=WebDriverAgentRunner.xctest --env=USE_PORT=8100 --env=MJPEG_SERVER_PORT=9100 --udid=U" {
		t.Fatal(args)
	}
}

func TestSyslog(t *testing.T) {
	now := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)
	e, ok := ParseSyslog("Dec 25 09:00:01 iPhone SpringBoard(FrontBoard)[58] <Notice>: hello world", now)
	if !ok || e.Tag != "SpringBoard(FrontBoard)" || e.PID != 58 || e.Priority != 2 || e.Message != "<Notice>: hello world" ||
		!e.Date.Equal(time.Date(2026, 12, 25, 9, 0, 1, 0, time.UTC)) {
		t.Fatalf("%+v %v", e, ok)
	}
	e, _ = ParseSyslog("Jan  2 10:00:00 iPhone kernel <Error>: x", time.Date(2027, 1, 2, 11, 0, 0, 0, time.UTC))
	if e.Tag != "kernel" || e.Priority != 6 || e.Date.Year() != 2027 {
		t.Fatalf("%+v", e)
	}
	e, _ = ParseSyslog("Dec 31 23:00:00 iPhone a[1] <Default>: x", time.Date(2027, 1, 1, 0, 10, 0, 0, time.UTC))
	if e.Date.Year() != 2026 || e.Priority != 4 {
		t.Fatalf("%+v", e)
	}
	if _, ok := ParseSyslog("garbage", now); ok {
		t.Fatal("parsed garbage")
	}
}
