package wda

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

type fake struct {
	mu       sync.Mutex
	requests []string
	bodies   []map[string]any
}

func (f *fake) handler(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	json.NewDecoder(r.Body).Decode(&body)
	f.mu.Lock()
	f.requests = append(f.requests, r.Method+" "+r.URL.Path)
	f.bodies = append(f.bodies, body)
	f.mu.Unlock()
	reply := map[string]any{"value": nil}
	switch {
	case r.URL.Path == "/status":
		reply = map[string]any{"value": map[string]any{"device": "iphone", "ready": true}}
	case r.Method == "POST" && r.URL.Path == "/session":
		reply = map[string]any{"sessionId": "S1", "value": map[string]any{}}
	case strings.HasSuffix(r.URL.Path, "/orientation") && r.Method == "GET":
		reply = map[string]any{"value": "PORTRAIT"}
	case strings.HasSuffix(r.URL.Path, "/wda/batteryInfo"):
		reply = map[string]any{"value": map[string]any{"state": 2, "level": 0.5}}
	case strings.HasSuffix(r.URL.Path, "/wda/screen"):
		reply = map[string]any{"value": map[string]any{"screenSize": map[string]any{"width": 390, "height": 844}, "scale": 3}}
	case r.URL.Path == "/session/S1":
		reply = map[string]any{"sessionId": "S1", "value": map[string]any{"capabilities": map[string]any{"sdkVersion": "17.2", "device": "iphone"}}}
	}
	json.NewEncoder(w).Encode(reply)
}

func (f *fake) last() (string, map[string]any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.requests[len(f.requests)-1], f.bodies[len(f.bodies)-1]
}

func TestSession(t *testing.T) {
	f := &fake{}
	server := httptest.NewServer(http.HandlerFunc(f.handler))
	defer server.Close()
	c := &Client{BaseURL: server.URL, touchState: "idle"}
	var sdk string
	var display Display
	var battery string
	c.Events = Events{Session: func(s string) { sdk = s }, Display: func(d Display) { display = d },
		Battery: func(s string, l int) { battery = s }}
	ok, err := c.StartSession(context.Background())
	if !ok || err != nil {
		t.Fatal(ok, err)
	}
	if sdk != "17.2" || display.Width != 390 || display.Scale != 3 || battery != "charging" {
		t.Fatal(sdk, display, battery)
	}
	if c.DeviceType() != IPhone || c.Orientation() != Portrait {
		t.Fatal(c.DeviceType(), c.Orientation())
	}

	c.TouchDown(0.5, 0.5)
	c.TouchUp(context.Background())
	req, body := f.last()
	if req != "POST /session/S1/wda/touchAndHold" || body["x"] != 195.0 || body["y"] != 422.0 || body["duration"] != 0.1 {
		t.Fatal(req, body)
	}
	c.TouchDown(0.1, 0.1)
	c.TouchMove(0.105, 0.1) // jitter
	c.TouchMove(0.5, 0.5)
	time.Sleep(10 * time.Millisecond)
	c.TouchMove(0.9, 0.9)
	c.TouchUp(context.Background())
	if req, _ := f.last(); req != "POST /session/S1/wda/pressAndDragWithVelocity" {
		t.Fatal(req)
	}
	c.TouchDown(0.1, 0.1)
	c.TouchMove(0.9, 0.1)
	c.TouchMove(0.9, 0.9)
	c.TouchUp(context.Background())
	if req, body := f.last(); req != "POST /session/S1/actions" || !strings.Contains(mustJSON(body), "finger1") {
		t.Fatal(req, body)
	}

	c.PressButton(context.Background(), "switch_charset")
	c.TypeKey(context.Background(), "a")
	if _, body := f.last(); !strings.Contains(mustJSON(body), `"value":"A"`) {
		t.Fatal(body)
	}
	c.StopSession(context.Background())
	if req, _ := f.last(); req != "DELETE /session/S1" {
		t.Fatal(req)
	}
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestMappings(t *testing.T) {
	if BatteryLevel(-1.0) != 1 || BatteryLevel("42") != 42 || BatteryLevel(0.6) != 1 {
		t.Fatal("level")
	}
	for _, d := range []int{0, 90, 180, 270} {
		if OrientationDegrees(DegreesOrientation(d)) != d {
			t.Fatal(d)
		}
	}
	if AsciiKey("enter") != "\r" || AsciiKey("home") != "" || AsciiKey("x") != "x" {
		t.Fatal("keys")
	}
}
