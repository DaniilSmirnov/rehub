package provider

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
)

func call(t *testing.T, h http.Handler, method, path, body, token string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var out map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestProviderAPI(t *testing.T) {
	const serial = "10.1.1.1:5555"
	server, err := adbtest.Start(serial)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	server.SetDevices("")
	server.Shell = func(string) (string, bool) { return "", true }
	var mu sync.Mutex
	var hooks []string
	hook := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload struct{ Event, Serial string }
		json.NewDecoder(r.Body).Decode(&payload)
		mu.Lock()
		hooks = append(hooks, payload.Serial+" "+payload.Event)
		mu.Unlock()
	}))
	defer hook.Close()
	server.Host = func(req string) (string, bool) {
		switch req {
		case "host:connect:" + serial:
			server.SetDevices(serial + "\tdevice\n")
			return "connected to " + serial, true
		case "host:disconnect:" + serial:
			server.SetDevices("")
			return "disconnected", true
		}
		return "no", false
	}
	var p *Provider
	overrides := make(chan *DeviceOverrides, 1)
	p = New(Options{
		Name: "prov", ADBAddr: server.Addr, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		RestartDelay: 10 * time.Millisecond,
		Agent: func(ctx context.Context, s string, _ []int) error {
			overrides <- p.Overrides(s)
			p.Ready(s)
			p.SetBusy(s, true, "a@b.c", "")
			<-ctx.Done()
			return nil
		},
		Worker: func(ctx context.Context, req *WorkerRequest, s string, ports []int) error {
			p.Ready(s)
			<-ctx.Done()
			return nil
		},
	}, NewPool([]int{1, 2, 3, 4}))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { p.Run(ctx); close(done) }()
	h := p.Handler("secret")

	if code, _ := call(t, h, "GET", apiBase, "", ""); code != 401 {
		t.Fatal("no token accepted", code)
	}
	if code, body := call(t, h, "POST", apiBase, `{"host":"10.1.1.1"}`, "secret"); code != 400 || !strings.Contains(body["error"].(string), "port") {
		t.Fatal(code, body)
	}
	code, body := call(t, h, "POST", apiBase, `{"host":"10.1.1.1","port":5555,"silent":true,"emails":"x@y.z","idleTtl":60,"webhook":"`+hook.URL+`"}`, "secret")
	if code != 202 || body["serial"] != serial {
		t.Fatal(code, body)
	}
	if code, _ := call(t, h, "POST", apiBase, `{"host":"10.1.1.1","port":5555}`, "secret"); code != 409 {
		t.Fatal("connected twice", code)
	}
	o := <-overrides
	if !o.Silent || o.SilentAllowedEmail[0] != "x@y.z" || o.GroupTimeout != time.Minute {
		t.Fatalf("%+v", o)
	}
	waitFor(t, func() bool {
		_, body := call(t, h, "GET", apiBase+"/"+serial, "", "secret")
		d, _ := body["device"].(map[string]any)
		return d["state"] == "active" && d["owner"] == "a@b.c"
	})

	code, body = call(t, h, "POST", apiBase, `{"type":"vnc","host":"vnc.example","port":5900,"password":"p w"}`, "secret")
	if code != 202 || body["serial"] != "vnc-vnc.example-5900" {
		t.Fatal(code, body)
	}
	waitFor(t, func() bool {
		_, body := call(t, h, "GET", apiBase+"/vnc-vnc.example-5900", "", "secret")
		d, _ := body["device"].(map[string]any)
		return d["state"] == "active" && d["hasPassword"] == true && d["password"] == nil
	})
	if code, _ := call(t, h, "POST", apiBase, `{"type":"vnc","host":"other","port":1}`, "secret"); code != 503 {
		t.Fatal("ports handed out twice", code)
	}

	if code, _ := call(t, h, "DELETE", apiBase+"/10.1.1.1/5555", "", "secret"); code != 202 {
		t.Fatal(code)
	}
	waitFor(t, func() bool { _, ok := p.Remote.Get(serial); return !ok })
	if code, _ := call(t, h, "DELETE", apiBase+"/vnc.example/5900", "", "secret"); code != 202 {
		t.Fatal(code)
	}
	waitFor(t, func() bool { return !p.Workers.Has("vnc-vnc.example-5900") })
	waitFor(t, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return strings.Contains(strings.Join(hooks, ","), serial+" device.disconnected")
	})
	mu.Lock()
	got := strings.Join(hooks, ",")
	mu.Unlock()
	for _, want := range []string{"device.connected", "device.ready", "device.acquired", "device.released"} {
		if !strings.Contains(got, serial+" "+want) {
			t.Fatalf("no %s in %s", want, got)
		}
	}
	cancel()
	<-done
}
