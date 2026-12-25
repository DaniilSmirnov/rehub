package provider

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const apiBase = "/api/v1/remote-devices"

// APIOptions configure the HTTP API for connecting devices on demand
// (--enable-api, remote-devices/api.ts). See doc/PROVIDER_API.md.
type APIOptions struct {
	Host  string
	Port  int
	Token string
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}

func apiError(w http.ResponseWriter, err error) {
	var validation ValidationError
	var conflict ConflictError
	var capacity CapacityError
	switch {
	case errors.As(err, &validation):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	case errors.As(err, &conflict):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	case errors.As(err, &capacity):
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Internal error"})
	}
}

// Handler is the API's HTTP handler.
func (p *Provider) Handler(token string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+apiBase, func(w http.ResponseWriter, r *http.Request) {
		devices := []any{}
		for _, d := range p.Remote.List() {
			devices = append(devices, d)
		}
		for _, d := range p.Workers.List() {
			devices = append(devices, d)
		}
		writeJSON(w, http.StatusOK, map[string]any{"devices": devices, "webhooks": p.Remote.Webhooks.Subscriptions()})
	})
	mux.HandleFunc("GET "+apiBase+"/{serial}", func(w http.ResponseWriter, r *http.Request) {
		serial := r.PathValue("serial")
		if d, ok := p.Remote.Get(serial); ok {
			writeJSON(w, http.StatusOK, map[string]any{"device": d})
			return
		}
		if d, ok := p.Workers.Get(serial); ok {
			writeJSON(w, http.StatusOK, map[string]any{"device": d})
			return
		}
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Device is not connected through the API"})
	})
	mux.HandleFunc("POST "+apiBase, func(w http.ResponseWriter, r *http.Request) {
		var body any
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 100<<10)).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
			return
		}
		kind, err := RequestType(body, WorkerTypes)
		if err != nil {
			apiError(w, err)
			return
		}
		if kind == "adb" {
			req, err := ParseConnectRequest(body)
			if err != nil {
				apiError(w, err)
				return
			}
			serial, err := p.Remote.Connect(req)
			if err != nil {
				apiError(w, err)
				return
			}
			writeJSON(w, http.StatusAccepted, map[string]any{"provider": p.opts.Name, "type": kind, "serial": serial})
			return
		}
		req, err := ParseWorkerRequest(body)
		if err != nil {
			apiError(w, err)
			return
		}
		device, err := p.Workers.Connect(req)
		if err != nil {
			apiError(w, err)
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"provider": p.opts.Name, "type": kind, "serial": device.Serial})
	})
	mux.HandleFunc("DELETE "+apiBase+"/{host}/{port}", func(w http.ResponseWriter, r *http.Request) {
		port, _ := strconv.Atoi(r.PathValue("port"))
		host := r.PathValue("host")
		serial, ok := p.Workers.Disconnect(host, port)
		if !ok {
			serial, ok = p.Remote.Disconnect(host, port)
		}
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Device is not connected through the API"})
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"provider": p.opts.Name, "serial": serial})
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if token != "" {
			supplied, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
			if !ok || subtle.ConstantTimeCompare([]byte(supplied), []byte(token)) != 1 {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

// ServeAPI listens on the API address until ctx ends.
func (p *Provider) ServeAPI(ctx context.Context, opts APIOptions) error {
	switch opts.Host {
	case "127.0.0.1", "::1", "localhost":
	default:
		if opts.Token == "" {
			return errors.New("the provider API requires -api-token when listening outside loopback")
		}
	}
	listener, err := net.Listen("tcp", net.JoinHostPort(opts.Host, strconv.Itoa(opts.Port)))
	if err != nil {
		return fmt.Errorf("unable to start the provider API: %w", err)
	}
	server := &http.Server{Handler: p.Handler(opts.Token), ReadHeaderTimeout: 10 * time.Second}
	p.log.Info("provider API listening", "addr", listener.Addr())
	go func() {
		<-ctx.Done()
		server.Close()
	}()
	if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
