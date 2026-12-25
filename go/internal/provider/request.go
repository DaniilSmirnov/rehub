package provider

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
)

// ValidationError is a bad API request (400).
type ValidationError string

func (e ValidationError) Error() string { return string(e) }

// ConflictError is a device already connected (409).
type ConflictError string

func (e ConflictError) Error() string { return string(e) }

// CapacityError is a provider out of ports (503).
type CapacityError string

func (e CapacityError) Error() string { return string(e) }

// ConnectRequest is the body of POST /api/v1/remote-devices for an adb device
// (remote-devices/request.ts).
type ConnectRequest struct {
	Host           string   `json:"host"`
	Port           int      `json:"port"`
	ConnectURL     string   `json:"connectUrl,omitempty"`
	ConnectCommand string   `json:"connectCommand,omitempty"`
	Silent         bool     `json:"silent"`
	HideHeader     bool     `json:"hideHeader"`
	Emails         []string `json:"emails"`
	GroupID        string   `json:"groupId,omitempty"`
	IdleTTL        *float64 `json:"idleTtl,omitempty"`
	Webhook        string   `json:"webhook,omitempty"`
}

// WorkerRequest is the body for a device with a worker of its own: vnc.
type WorkerRequest struct {
	Type     string   `json:"type"`
	Host     string   `json:"host"`
	Port     int      `json:"port"`
	Serial   string   `json:"serial,omitempty"`
	Name     string   `json:"name,omitempty"`
	Password *string  `json:"-"`
	OS       string   `json:"os,omitempty"`
	Model    string   `json:"model,omitempty"`
	IdleTTL  *float64 `json:"idleTtl,omitempty"`
	Webhook  string   `json:"webhook,omitempty"`
}

func absent(v any) bool { return v == nil || v == "" }

func optionalString(v any) string {
	if absent(v) {
		return ""
	}
	var s string
	switch v := v.(type) {
	case string:
		s = v
	case float64:
		s = strconv.FormatFloat(v, 'f', -1, 64)
	case bool:
		s = strconv.FormatBool(v)
	default:
		s = fmt.Sprint(v)
	}
	return strings.TrimSpace(s)
}

func isTrue(v any) bool { return v == true || v == "true" }

func number(v any) (float64, bool) {
	switch v := v.(type) {
	case float64:
		return v, true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
		return f, err == nil || strings.TrimSpace(v) == ""
	case bool:
		if v {
			return 1, true
		}
		return 0, true
	}
	return math.NaN(), false
}

func parsePort(v any) (int, error) {
	n, ok := number(v)
	if absent(v) || !ok || n != math.Trunc(n) || n < 1 || n > 65535 {
		return 0, ValidationError(`"port" is required: an integer between 1 and 65535`)
	}
	return int(n), nil
}

func parseIdleTTL(v any) (*float64, error) {
	if absent(v) {
		return nil, nil
	}
	n, ok := number(v)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) || n < 0 {
		return nil, ValidationError(`"idleTtl" must be a non-negative number of seconds`)
	}
	return &n, nil
}

func parseEmails(v any) []string {
	if absent(v) {
		return []string{}
	}
	list, ok := v.([]any)
	if !ok {
		list = []any{v}
	}
	seen := map[string]bool{}
	out := []string{}
	for _, item := range list {
		s, ok := item.(string)
		if s = strings.TrimSpace(s); ok && s != "" && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

var whitespace = regexp.MustCompile(`\s`)

// ParseConnectRequest validates an adb connect body.
func ParseConnectRequest(body any) (*ConnectRequest, error) {
	b, ok := body.(map[string]any)
	if !ok {
		return nil, ValidationError("Request body must be an object")
	}
	host := optionalString(b["host"])
	if host == "" {
		return nil, ValidationError(`"host" is required`)
	}
	port, err := parsePort(b["port"])
	if err != nil {
		return nil, err
	}
	groupID := optionalString(b["groupId"])
	// A grouped device belongs to the group system: never silent
	silent := groupID == "" && isTrue(b["silent"])
	connectURL, connectCommand := optionalString(b["connectUrl"]), optionalString(b["connectCommand"])
	if connectURL != "" && connectCommand != "" {
		return nil, ValidationError(`"connectUrl" and "connectCommand" are mutually exclusive`)
	}
	if connectURL != "" && whitespace.MatchString(connectURL) {
		return nil, ValidationError(`"connectUrl" must not contain whitespace, use "connectCommand" for a full command`)
	}
	if connectCommand != "" && !whitespace.MatchString(connectCommand) {
		return nil, ValidationError(`"connectCommand" must be a full command, e.g. "adb connect 10.0.0.5:5555"`)
	}
	ttl, err := parseIdleTTL(b["idleTtl"])
	if err != nil {
		return nil, err
	}
	emails := []string{}
	if silent {
		emails = parseEmails(b["emails"])
	}
	return &ConnectRequest{
		Host: host, Port: port, ConnectURL: connectURL, ConnectCommand: connectCommand,
		Silent: silent, HideHeader: silent && isTrue(b["hideHeader"]), Emails: emails,
		GroupID: groupID, IdleTTL: ttl, Webhook: optionalString(b["webhook"]),
	}, nil
}

// WorkerTypes are the devices the Go provider serves with a worker of their own.
var WorkerTypes = []string{"vnc"}

// RequestType is "adb" or a worker type.
func RequestType(body any, workers []string) (string, error) {
	b, _ := body.(map[string]any)
	t := strings.ToLower(optionalString(b["type"]))
	if t == "" {
		t = "adb"
	}
	if t == "adb" {
		return t, nil
	}
	for _, w := range workers {
		if t == w {
			return t, nil
		}
	}
	return "", ValidationError(`"type" must be one of: adb, ` + strings.Join(workers, ", "))
}

var serialFormat = regexp.MustCompile(`^[\w.:-]{1,128}$`)

// ParseWorkerRequest validates the body of a worker device.
func ParseWorkerRequest(body any) (*WorkerRequest, error) {
	b, ok := body.(map[string]any)
	if !ok {
		return nil, ValidationError("Request body must be an object")
	}
	t, err := RequestType(body, WorkerTypes)
	if err != nil {
		return nil, err
	}
	if t == "adb" {
		return nil, ValidationError(`"type" must be a worker device type`)
	}
	host := optionalString(b["host"])
	if host == "" {
		return nil, ValidationError(`"host" is required`)
	}
	port, err := parsePort(b["port"])
	if err != nil {
		return nil, err
	}
	serial := optionalString(b["serial"])
	if serial != "" && !serialFormat.MatchString(serial) {
		return nil, ValidationError(`"serial" may only contain letters, digits, ".", ":", "_" and "-"`)
	}
	for _, field := range []string{"silent", "groupId", "emails", "hideHeader", "connectUrl", "connectCommand"} {
		if v := b[field]; !absent(v) && v != false {
			return nil, ValidationError(fmt.Sprintf(`"%s" is not supported for "%s" devices`, field, t))
		}
	}
	ttl, err := parseIdleTTL(b["idleTtl"])
	if err != nil {
		return nil, err
	}
	req := &WorkerRequest{Type: t, Host: host, Port: port, Serial: serial, Name: optionalString(b["name"]),
		OS: optionalString(b["os"]), Model: optionalString(b["model"]), IdleTTL: ttl, Webhook: optionalString(b["webhook"])}
	// A password is taken as is: spaces may be part of it
	if v := b["password"]; !absent(v) {
		s := fmt.Sprint(v)
		if f, ok := v.(float64); ok {
			s = strconv.FormatFloat(f, 'f', -1, 64)
		}
		req.Password = &s
	}
	return req, nil
}

var unsafeSerial = regexp.MustCompile(`[^\w.-]`)

// WorkerSerial is the serial of a worker device: its own, or type-host-port.
func WorkerSerial(r *WorkerRequest) string {
	if r.Serial != "" {
		return r.Serial
	}
	return fmt.Sprintf("%s-%s-%d", r.Type, unsafeSerial.ReplaceAllString(r.Host, "_"), r.Port)
}
