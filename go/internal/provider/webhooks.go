package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"time"
)

// Webhooks posts device events to the URL each API device subscribed
// (remote-devices/webhooks.ts). Delivery is fire and forget.
type Webhooks struct {
	Provider string
	Client   *http.Client
	Log      *slog.Logger

	mu       sync.Mutex
	urls     map[string]map[string]bool
	bySerial map[string]string
}

func (w *Webhooks) Subscribe(serial, url string) {
	w.Unsubscribe(serial)
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.urls == nil {
		w.urls, w.bySerial = map[string]map[string]bool{}, map[string]string{}
	}
	w.bySerial[serial] = url
	if w.urls[url] == nil {
		w.urls[url] = map[string]bool{}
	}
	w.urls[url][serial] = true
}

func (w *Webhooks) Unsubscribe(serial string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	url, ok := w.bySerial[serial]
	if !ok {
		return
	}
	delete(w.bySerial, serial)
	delete(w.urls[url], serial)
	if len(w.urls[url]) == 0 {
		delete(w.urls, url)
	}
}

// Subscriptions maps each URL to its serials.
func (w *Webhooks) Subscriptions() map[string][]string {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := map[string][]string{}
	for url, serials := range w.urls {
		for serial := range serials {
			out[url] = append(out[url], serial)
		}
	}
	return out
}

// Emit posts event for serial, if it has a webhook.
func (w *Webhooks) Emit(serial, event string, data map[string]any) {
	w.mu.Lock()
	url, ok := w.bySerial[serial]
	w.mu.Unlock()
	if !ok {
		return
	}
	if data == nil {
		data = map[string]any{}
	}
	body, _ := json.Marshal(map[string]any{"event": event, "provider": w.Provider, "serial": serial,
		"timestamp": time.Now().UnixMilli(), "data": data})
	client := w.Client
	if client == nil {
		client = http.DefaultClient
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
		if err != nil {
			w.Log.Warn("webhook failed", "url", url, "serial", serial, "event", event, "err", err)
			return
		}
		req.Header.Set("Content-Type", "application/json")
		res, err := client.Do(req)
		if err != nil {
			w.Log.Warn("webhook failed", "url", url, "serial", serial, "event", event, "err", err)
			return
		}
		io.Copy(io.Discard, res.Body)
		res.Body.Close()
		if res.StatusCode < 200 || res.StatusCode > 299 {
			w.Log.Warn("webhook responded", "url", url, "serial", serial, "event", event, "status", res.StatusCode)
		}
	}()
}
