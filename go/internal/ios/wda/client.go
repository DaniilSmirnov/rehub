// Package wda talks to WebDriverAgent on an iPhone
// (lib/units/ios-device/plugins/wda/WDAClient.ts).
package wda

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Orientations as WebDriverAgent names them
const (
	Portrait           = "PORTRAIT"
	Landscape          = "LANDSCAPE"
	LandscapeRight     = "UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT"
	PortraitUpsideDown = "UIA_DEVICE_ORIENTATION_PORTRAIT_UPSIDEDOWN"
)

// Device types
const (
	IPhone  = "iPhone"
	IPad    = "iPad"
	AppleTV = "Apple TV"
)

// Display is the screen size in points and its scale.
type Display struct {
	Width, Height, Scale float64
}

// Events the client reports; each may be nil.
type Events struct {
	Session  func(sdk string)
	Battery  func(state string, level int)
	Rotation func(orientation string, degrees int)
	Display  func(Display)
	Error    func(error)
}

type point struct {
	x, y float64
	at   time.Time
}

const (
	tapMaxDuration   = 500 * time.Millisecond
	tapMaxDistance   = 0.02
	curveThresholdSq = 0.015 * 0.015
	maxCurvePoints   = 5
	minSwipeVelocity = 500
)

// Client is one WebDriverAgent.
type Client struct {
	BaseURL string
	Timeout time.Duration
	HTTP    *http.Client
	Events  Events

	mu          sync.Mutex
	sessionID   string
	ready       bool
	connected   bool
	deviceType  string
	orientation string
	sdk         string
	display     Display
	size        *Display // in points, as the orientation shows it

	touchState string // idle, down, moving
	touchBusy  bool
	touchStart point
	moves      []point
	upperCase  bool
	rotating   bool
}

// New makes a client of WebDriverAgent at host:port.
func New(host string, port int) *Client {
	return &Client{BaseURL: fmt.Sprintf("http://%s:%d", host, port), Timeout: 10 * time.Second, touchState: "idle"}
}

func (c *Client) emitError(err error) {
	if c.Events.Error != nil {
		c.Events.Error(err)
	}
}

// request sends one request; failures are reported and give nil, as WDA has
// transient failures that must not end the device.
func (c *Client) request(ctx context.Context, method, path string, body any) map[string]any {
	var reader *bytes.Reader
	if body != nil {
		data, _ := json.Marshal(body)
		reader = bytes.NewReader(data)
	} else {
		reader = bytes.NewReader(nil)
	}
	timeout := c.Timeout
	if timeout == 0 {
		timeout = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, reader)
	if err != nil {
		c.emitError(err)
		return nil
	}
	req.Header.Set("Content-Type", "application/json")
	client := c.HTTP
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		c.emitError(fmt.Errorf("WDA request error: %w", err))
		return nil
	}
	defer resp.Body.Close()
	var out map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil || out == nil {
		c.emitError(errors.New("WDA request error: Invalid WDA response"))
		return nil
	}
	return out
}

func (c *Client) session() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.sessionID
}

func (c *Client) sessionPath(suffix string) string { return "/session/" + c.session() + suffix }

// DeviceType is iPhone, iPad or Apple TV, once WDA said so.
func (c *Client) DeviceType() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.deviceType
}

// Orientation is the last orientation WDA reported.
func (c *Client) Orientation() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.orientation
}

// SDK is the iOS version a session reported.
func (c *Client) SDK() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.sdk
}

func (c *Client) setDeviceType(raw string) {
	switch raw {
	case "apple-tv":
		c.deviceType = AppleTV
	case "ipad":
		c.deviceType = IPad
	default:
		c.deviceType = IPhone
	}
}

// Status asks /status. It reports whether WDA is ready.
func (c *Client) Status(ctx context.Context) (bool, error) {
	resp := c.request(ctx, http.MethodGet, "/status", nil)
	c.mu.Lock()
	defer c.mu.Unlock()
	if resp == nil {
		c.sessionID, c.ready = "", false
		return false, nil
	}
	value, _ := resp["value"].(map[string]any)
	device, ok1 := value["device"].(string)
	ready, ok2 := value["ready"].(bool)
	if !ok1 || !ok2 {
		return false, errors.New("Invalid WDA status")
	}
	c.setDeviceType(device)
	c.sessionID, _ = resp["sessionId"].(string)
	c.ready = ready
	return ready, nil
}

// HealthCheck asks /status and tells whether WDA answers.
func (c *Client) HealthCheck(ctx context.Context) bool {
	ready, err := c.Status(ctx)
	if err != nil {
		c.emitError(err)
	}
	c.mu.Lock()
	c.connected = ready
	c.mu.Unlock()
	return ready
}

func (c *Client) requestSession(ctx context.Context) error {
	resp := c.request(ctx, http.MethodGet, c.sessionPath(""), nil)
	c.mu.Lock()
	c.sessionID, _ = resp["sessionId"].(string)
	c.mu.Unlock()
	if resp == nil {
		return nil
	}
	value, _ := resp["value"].(map[string]any)
	capabilities, _ := value["capabilities"].(map[string]any)
	sdk, ok1 := capabilities["sdkVersion"].(string)
	device, ok2 := capabilities["device"].(string)
	if !ok1 || !ok2 {
		return errors.New("Invalid WDA capabilities")
	}
	c.mu.Lock()
	c.sdk = sdk
	c.setDeviceType(device)
	c.mu.Unlock()
	if c.Events.Session != nil {
		c.Events.Session(sdk)
	}
	return nil
}

func (c *Client) processSession(ctx context.Context) error {
	var errs []error
	if c.DeviceType() != AppleTV {
		errs = append(errs, c.requestOrientation(ctx), c.requestBattery(ctx), c.requestDisplay(ctx))
	}
	errs = append(errs, c.requestSession(ctx))
	return errors.Join(errs...)
}

// StartSession opens a WDA session, or takes the one WDA has, and reads the
// orientation, battery and display. It reports whether a session is open.
func (c *Client) StartSession(ctx context.Context) (bool, error) {
	if _, err := c.Status(ctx); err != nil {
		return false, err
	}
	if c.session() != "" {
		return true, c.processSession(ctx)
	}
	resp := c.request(ctx, http.MethodPost, "/session", map[string]any{"capabilities": map[string]any{}})
	id, ok := resp["sessionId"].(string)
	if !ok {
		return false, nil
	}
	c.mu.Lock()
	c.sessionID = id
	c.mu.Unlock()
	return true, c.processSession(ctx)
}

// StopSession closes the session, if any.
func (c *Client) StopSession(ctx context.Context) {
	c.mu.Lock()
	id := c.sessionID
	c.sessionID = ""
	c.mu.Unlock()
	if id != "" {
		c.request(ctx, http.MethodDelete, "/session/"+id, nil)
	}
}

func validOrientation(o string) bool {
	return o == Portrait || o == Landscape || o == LandscapeRight || o == PortraitUpsideDown
}

func (c *Client) requestOrientation(ctx context.Context) error {
	resp := c.request(ctx, http.MethodGet, c.sessionPath("/orientation"), nil)
	o, _ := resp["value"].(string)
	c.mu.Lock()
	if validOrientation(o) {
		c.orientation = o
	} else {
		c.orientation = ""
	}
	c.mu.Unlock()
	c.setSize()
	return nil
}

func (c *Client) setSize() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.size != nil {
		return
	}
	d := c.display
	if d.Width == 0 || d.Height == 0 || d.Scale == 0 {
		return
	}
	switch c.orientation {
	case "", Portrait, PortraitUpsideDown:
		c.size = &Display{Width: d.Width, Height: d.Height}
	case Landscape, LandscapeRight:
		c.size = &Display{Width: d.Height, Height: d.Width}
	}
}

// BatteryState maps WDA's battery state (iosutil.batteryState).
func BatteryState(state float64) string {
	switch state {
	case 1:
		return "unplugged"
	case 2:
		return "charging"
	default:
		return "full"
	}
}

// BatteryLevel maps WDA's battery level (iosutil.batteryLevel).
func BatteryLevel(level any) int {
	switch v := level.(type) {
	case float64:
		if v == -1 {
			return 1
		}
		return int(math.Round(v))
	case string:
		n, _ := strconv.Atoi(v)
		return n
	}
	return 0
}

func (c *Client) requestBattery(ctx context.Context) error {
	resp := c.request(ctx, http.MethodGet, c.sessionPath("/wda/batteryInfo"), nil)
	if resp == nil {
		return nil
	}
	value, _ := resp["value"].(map[string]any)
	state, ok := value["state"].(float64)
	level := value["level"]
	_, num := level.(float64)
	_, str := level.(string)
	if !ok || (!num && !str) {
		return errors.New("Invalid WDA battery info")
	}
	if c.Events.Battery != nil {
		c.Events.Battery(BatteryState(state), BatteryLevel(level))
	}
	return nil
}

func (c *Client) requestDisplay(ctx context.Context) error {
	c.mu.Lock()
	known := c.display.Width != 0
	c.mu.Unlock()
	if known {
		return nil
	}
	resp := c.request(ctx, http.MethodGet, c.sessionPath("/wda/screen"), nil)
	if resp == nil {
		return nil
	}
	value, _ := resp["value"].(map[string]any)
	size, _ := value["screenSize"].(map[string]any)
	w, ok1 := size["width"].(float64)
	h, ok2 := size["height"].(float64)
	if !ok1 || !ok2 {
		return errors.New("Invalid WDA display info")
	}
	scale, _ := value["scale"].(float64)
	d := Display{Width: w, Height: h, Scale: scale}
	c.mu.Lock()
	c.display = d
	c.mu.Unlock()
	c.setSize()
	if c.Events.Display != nil {
		c.Events.Display(d)
	}
	return nil
}

func (c *Client) pressButtonRequest(ctx context.Context, name string) bool {
	c.request(ctx, http.MethodPost, c.sessionPath("/wda/pressButton"), map[string]any{"name": name})
	return true
}

// TypeKey types one key (a character or a control character from AsciiKey).
func (c *Client) TypeKey(ctx context.Context, value string) {
	if value == "" {
		return
	}
	c.mu.Lock()
	upper := c.upperCase
	c.mu.Unlock()
	if upper {
		value = strings.ToUpper(value)
	}
	if c.DeviceType() == AppleTV {
		names := map[string]string{"\v": "left", "\f": "right", "\x00": "up", "\x18": "down", "\r": "select"}
		if name, ok := names[value]; ok {
			c.pressButtonRequest(ctx, name)
		}
		return
	}
	c.request(ctx, http.MethodPost, c.sessionPath("/actions"), map[string]any{
		"actions": []any{map[string]any{"type": "key", "id": "keyboard", "actions": []any{
			map[string]any{"type": "keyDown", "value": value},
			map[string]any{"type": "keyUp", "value": value},
		}}},
	})
}

// Home presses the home button (menu on Apple TV).
func (c *Client) Home(ctx context.Context) {
	if c.DeviceType() == AppleTV {
		c.pressButtonRequest(ctx, "menu")
		return
	}
	c.pressButtonRequest(ctx, "home")
}

// TouchDown starts a gesture at x, y (0–1).
func (c *Client) TouchDown(x, y float64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.deviceType == AppleTV {
		return
	}
	if c.touchBusy {
		// WDA still runs the previous gesture: drop this one
		c.touchState = "idle"
		return
	}
	c.touchState = "down"
	c.touchStart = point{x: x, y: y, at: time.Now()}
	c.moves = nil
}

// TouchMove continues the gesture.
func (c *Client) TouchMove(x, y float64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.touchState == "idle" || c.deviceType == AppleTV {
		return
	}
	dx, dy := math.Abs(x-c.touchStart.x), math.Abs(y-c.touchStart.y)
	if c.touchState == "down" && dx < tapMaxDistance && dy < tapMaxDistance {
		return
	}
	c.touchState = "moving"
	c.moves = append(c.moves, point{x: x, y: y, at: time.Now()})
}

// TouchUp ends the gesture: a tap, a long press or a swipe.
func (c *Client) TouchUp(ctx context.Context) {
	c.mu.Lock()
	state := c.touchState
	if state == "idle" {
		c.mu.Unlock()
		return
	}
	if c.deviceType == AppleTV {
		c.touchState = "idle"
		start, size := c.touchStart, c.size
		c.mu.Unlock()
		c.appleTVTouch(ctx, start, size)
		return
	}
	if c.size == nil {
		c.touchState = "idle"
		c.mu.Unlock()
		return
	}
	size, start := *c.size, c.touchStart
	moves := append([]point(nil), c.moves...)
	c.touchBusy = true
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		c.touchBusy = false
		c.touchState = "idle"
		c.mu.Unlock()
	}()
	duration := time.Since(start.at)
	if state == "down" {
		hold := 0.1
		if duration >= tapMaxDuration {
			hold = duration.Seconds()
		}
		c.request(ctx, http.MethodPost, c.sessionPath("/wda/touchAndHold"), map[string]any{
			"x": start.x * size.Width, "y": start.y * size.Height, "duration": hold})
		return
	}
	c.swipe(ctx, size, start, moves)
}

// SwipeBody is the request for a gesture: the path and its body.
func SwipeBody(size Display, start point, moves []point) (string, map[string]any) {
	if len(moves) == 0 {
		return "", nil
	}
	w, h := size.Width, size.Height
	last := moves[len(moves)-1]
	fromX, fromY, toX, toY := start.x*w, start.y*h, last.x*w, last.y*h
	distance := math.Hypot(toX-fromX, toY-fromY)
	lineDx, lineDy := last.x-start.x, last.y-start.y
	lineLenSq := lineDx*lineDx + lineDy*lineDy
	maxCrossSq := 0.0
	for _, p := range moves {
		cross := (p.y-start.y)*lineDx - (p.x-start.x)*lineDy
		maxCrossSq = math.Max(maxCrossSq, cross*cross)
	}
	seconds := math.Max(last.at.Sub(start.at).Seconds(), 0.05)
	if lineLenSq > 0 && maxCrossSq > curveThresholdSq*lineLenSq {
		n := len(moves)
		count := min(n, maxCurvePoints)
		step := 0.0
		if n > 1 {
			step = float64(n-1) / float64(count-1)
		}
		moveMs := math.Max(math.Round(seconds*1000/float64(count+1)), 10)
		actions := []any{
			map[string]any{"type": "pointerMove", "duration": 0, "x": math.Round(start.x * w), "y": math.Round(start.y * h), "origin": "viewport"},
			map[string]any{"type": "pointerDown", "button": 0},
		}
		for i := 0; i < count; i++ {
			p := moves[int(math.Round(float64(i)*step))]
			actions = append(actions, map[string]any{"type": "pointerMove", "duration": moveMs,
				"x": math.Round(p.x * w), "y": math.Round(p.y * h), "origin": "viewport"})
		}
		actions = append(actions, map[string]any{"type": "pointerUp", "button": 0})
		return "/actions", map[string]any{"actions": []any{map[string]any{
			"type": "pointer", "id": "finger1", "parameters": map[string]any{"pointerType": "touch"}, "actions": actions,
		}}}
	}
	return "/wda/pressAndDragWithVelocity", map[string]any{
		"fromX": fromX, "fromY": fromY, "toX": toX, "toY": toY,
		"pressDuration": 0, "velocity": math.Max(distance/seconds, minSwipeVelocity), "holdDuration": 0,
	}
}

func (c *Client) swipe(ctx context.Context, size Display, start point, moves []point) {
	path, body := SwipeBody(size, start, moves)
	if path != "" {
		c.request(ctx, http.MethodPost, c.sessionPath(path), body)
	}
}

func (c *Client) appleTVTouch(ctx context.Context, start point, size *Display) {
	if size == nil {
		return
	}
	x, y := start.x*size.Width, start.y*size.Height
	switch {
	case x < 0 || y < 0:
		return
	case x < 300:
		c.pressButtonRequest(ctx, "left")
	case x > 1650:
		c.pressButtonRequest(ctx, "right")
	case y > 850:
		c.pressButtonRequest(ctx, "down")
	case y < 250:
		c.pressButtonRequest(ctx, "up")
	default:
		c.pressButtonRequest(ctx, "select")
	}
}

// TapElement taps the element with this label.
func (c *Client) TapElement(ctx context.Context, label string) error {
	resp := c.request(ctx, http.MethodPost, c.sessionPath("/elements"), map[string]any{"using": "link text", "value": "label=" + label})
	elements, _ := resp["value"].([]any)
	var id string
	if len(elements) > 0 {
		first, _ := elements[0].(map[string]any)
		id, _ = first["ELEMENT"].(string)
	}
	if id == "" {
		return errors.New("WDA element not found")
	}
	c.request(ctx, http.MethodPost, c.sessionPath("/element/"+id+"/click"), nil)
	return nil
}

// OpenURL opens a URL on the device.
func (c *Client) OpenURL(ctx context.Context, url string) {
	c.request(ctx, http.MethodPost, c.sessionPath("/url"), map[string]any{"url": url})
}

// Screenshot is a PNG of the screen.
func (c *Client) Screenshot(ctx context.Context) ([]byte, error) {
	resp := c.request(ctx, http.MethodGet, "/screenshot", nil)
	value, ok := resp["value"].(string)
	if !ok {
		return nil, errors.New("Invalid WDA screenshot")
	}
	return base64.StdEncoding.DecodeString(value)
}

// OrientationDegrees maps an orientation to degrees (iosutil.orientationToDegrees).
func OrientationDegrees(o string) int {
	switch o {
	case Landscape:
		return 90
	case PortraitUpsideDown:
		return 180
	case LandscapeRight:
		return 270
	}
	return 0
}

// DegreesOrientation maps degrees to an orientation (iosutil.degreesToOrientation).
func DegreesOrientation(degrees int) string {
	switch degrees {
	case 90:
		return Landscape
	case 180:
		return PortraitUpsideDown
	case 270:
		return LandscapeRight
	}
	return Portrait
}

// Rotate turns the device.
func (c *Client) Rotate(ctx context.Context, orientation string) {
	c.mu.Lock()
	if c.rotating {
		c.mu.Unlock()
		return
	}
	c.rotating = true
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		c.rotating = false
		c.mu.Unlock()
	}()
	c.request(ctx, http.MethodPost, c.sessionPath("/orientation"), map[string]any{"orientation": orientation})
	c.requestOrientation(ctx)
	o := c.Orientation()
	if c.Events.Rotation != nil {
		c.Events.Rotation(o, OrientationDegrees(o))
	}
}

func (c *Client) activate(ctx context.Context, bundleID string) {
	c.request(ctx, http.MethodPost, c.sessionPath("/wda/apps/activate"), map[string]any{"bundleId": bundleID})
}

// Lock locks the screen.
func (c *Client) Lock(ctx context.Context) {
	c.request(ctx, http.MethodPost, c.sessionPath("/wda/lock"), nil)
}

func (c *Client) pressPower(ctx context.Context) {
	resp := c.request(ctx, http.MethodGet, c.sessionPath("/wda/locked"), nil)
	if resp == nil {
		return
	}
	if locked, _ := resp["value"].(bool); locked {
		c.request(ctx, http.MethodPost, c.sessionPath("/wda/unlock"), nil)
		return
	}
	c.request(ctx, http.MethodPost, c.sessionPath("/wda/lock"), nil)
}

// Clipboard is the text on the pasteboard.
func (c *Client) Clipboard(ctx context.Context) string {
	resp := c.request(ctx, http.MethodPost, c.sessionPath("/wda/getPasteboard"), nil)
	if resp == nil {
		return "No clipboard data"
	}
	value, _ := resp["value"].(string)
	data, _ := base64.StdEncoding.DecodeString(value)
	if len(data) == 0 {
		return "No clipboard data"
	}
	return string(data)
}

// PressButton presses a key of the UI's keyboard (WDAClient.pressButton).
func (c *Client) PressButton(ctx context.Context, key string) {
	tv := c.DeviceType() == AppleTV
	apple := func(name string) { c.activate(ctx, "com.apple."+name) }
	switch key {
	case "settings":
		if tv {
			apple("TVSettings")
		} else {
			apple("Preferences")
		}
	case "store":
		if tv {
			apple("TVAppStore")
		} else {
			apple("AppStore")
		}
	case "volume_up":
		c.pressButtonRequest(ctx, "volumeUp")
	case "volume_down":
		c.pressButtonRequest(ctx, "volumeDown")
	case "power":
		c.pressPower(ctx)
	case "camera":
		apple("camera")
	case "search":
		if tv {
			apple("TVSearch")
		} else {
			apple("mobilesafari")
		}
	case "finder":
		apple("findmy")
	case "home":
		c.Home(ctx)
	case "mute":
		for i := 0; i < 16; i++ {
			c.pressButtonRequest(ctx, "volumeDown")
			select {
			case <-ctx.Done():
				return
			case <-time.After(600 * time.Millisecond):
			}
		}
	case "switch_charset":
		c.mu.Lock()
		c.upperCase = !c.upperCase
		c.mu.Unlock()
	case "media_play_pause", "media_stop", "media_next", "media_previous", "media_fast_forward", "media_rewind":
	default:
		c.pressButtonRequest(ctx, key)
	}
}

// AsciiKey maps a key name of the UI to what WDA types; "" for keys WDA has
// no use for (iosutil.asciiparser).
func AsciiKey(key string) string {
	switch key {
	case "tab":
		return "\t"
	case "enter":
		return "\r"
	case "del":
		return "\b"
	case "dpad_left":
		return "\v"
	case "dpad_up":
		return "\x00"
	case "dpad_right":
		return "\f"
	case "dpad_down":
		return "\x18"
	case "caps_lock", "escape", "home":
		return ""
	}
	return key
}
