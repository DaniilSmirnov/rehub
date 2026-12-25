package agent

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/adbbridge"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

// Connect is remote adb (lib/units/device/plugins/connect and
// base-device/support/connector): the owner of a device runs `adb connect`
// to its connect port; only the owner's adb keys get in, and adb reverse is
// served through minirev on the device.
type Connect struct {
	Root string
	// --connect-url-pattern, e.g. ${publicIp}:${publicPort}
	URLPattern string
	// A literal URL (or a whole command) given by the provider API
	URL      string
	PublicIP string
	Provider string
	// Bind address of the bridge; empty listens on every interface
	Host string

	mu       sync.Mutex
	minirev  string
	server   *adbbridge.Server
	shell    net.Conn
	url      string
	started  bool
	owner    *connectOwner
	known    []*adbbridge.PublicKey
	fatal    chan error
	stopping bool
}

type connectOwner struct {
	email string
	keys  []string
}

func (c *Connect) Prepare(ctx context.Context, d *Device) error {
	abi := ABIOf(d.Props)
	suffix := "-nopie"
	if abi.PIE {
		suffix = ""
	}
	for _, a := range abi.All {
		src := filepath.Join(c.Root, "vendor/minirev", a, "minirev"+suffix)
		if !exists(src) {
			continue
		}
		c.stopMinirev(ctx, d)
		dest, err := install(ctx, d.ADB, &resource{src, []string{"/data/local/tmp/minirev", "/data/data/com.android.shell/minirev"}, 0o755})
		if err != nil {
			return err
		}
		c.minirev = dest
		return nil
	}
	return fmt.Errorf("no minirev for ABIs %v under %s", abi.All, c.Root)
}

// stopMinirev kills minirev so that the next start can bind its socket
func (c *Connect) stopMinirev(ctx context.Context, d *Device) {
	d.ADB.ShellOutput(ctx, "kill $(pidof minirev) 2>/dev/null")
}

var slugUnsafe = regexp.MustCompile(`[^a-z0-9]+`)

func slugify(s string) string {
	return strings.Trim(slugUnsafe.ReplaceAllString(strings.ToLower(s), "-"), "-")
}

// ConnectURL fills the pattern as base-device/support/urlformat does.
func ConnectURL(pattern, publicIP string, port int, serial, provider, model, name string) string {
	slug := "slug"
	if name != "" || model != "" {
		if name == "" || strings.EqualFold(model, name) {
			slug = slugify(model)
		} else {
			slug = slugify(name + " " + model)
		}
	}
	return strings.NewReplacer(
		"${publicIp}", publicIP, "${publicPort}", strconv.Itoa(port), "${serial}", serial,
		"${provider}", provider, "${model}", model, "${name}", name, "${slug}", slug,
	).Replace(pattern)
}

func (c *Connect) Run(ctx context.Context, d *Device) error {
	c.fatal = make(chan error, 1)
	reply := wire.NewReplier(d.Serial)
	var pending sync.Mutex
	on(d, &pb.ConnectStartMessage{}, func(channel string, _ *pb.ConnectStartMessage, _ *wire.Replier) {
		pending.Lock()
		defer pending.Unlock()
		c.start(ctx, d, channel, reply)
	})
	on(d, &pb.ConnectGetForwardUrlMessage{}, func(channel string, _ *pb.ConnectGetForwardUrlMessage, _ *wire.Replier) {
		pending.Lock()
		defer pending.Unlock()
		c.mu.Lock()
		started, url := c.started, c.url
		c.mu.Unlock()
		if started && url != "" {
			d.Transport.Send(channel, reply.Okay(url, nil))
			return
		}
		c.start(ctx, d, channel, reply)
	})
	on(d, &pb.ConnectStopMessage{}, func(channel string, _ *pb.ConnectStopMessage, _ *wire.Replier) {
		pending.Lock()
		defer pending.Unlock()
		c.stop(d, channel, reply)
	})
	d.Group.OnJoin(func(e device.JoinEvent) {
		c.setOwner(d, e)
		// base-device/plugins/remotedebug: the owner's UI asks for the connect URL again
		d.Transport.Send(e.Owner.Group, wire.MustPack(&pb.UpdateRemoteConnectUrl{Serial: proto.String(d.Serial)}, ""))
	})
	d.Group.OnLeave(func(device.Owner, string) {
		c.mu.Lock()
		c.owner = nil
		c.known = nil
		c.mu.Unlock()
		go func() {
			pending.Lock()
			defer pending.Unlock()
			c.stop(d, "", reply)
		}()
	})
	select {
	case <-ctx.Done():
		c.halt(d)
		return nil
	case err := <-c.fatal:
		c.halt(d)
		return err
	}
}

func (c *Connect) setOwner(d *Device, e device.JoinEvent) {
	var known []*adbbridge.PublicKey
	for _, text := range e.ADBPublicKeys {
		key, err := adbbridge.ParsePublicKey(text)
		if err != nil {
			d.Log.Warn("ignoring unparseable adb public key", "err", err)
			continue
		}
		for _, fp := range e.ADBKeys {
			if fp == key.Fingerprint {
				known = append(known, key)
				break
			}
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.owner = nil
	if e.Owner.Email != "" {
		c.owner = &connectOwner{email: e.Owner.Email, keys: e.ADBKeys}
	}
	c.known = known
}

// auth lets in the owner's keys (any key when the owner has none) and stores
// the full key of a fingerprint the owner added, so that the next connection
// gets in on its signature.
func (c *Connect) auth(d *Device, key *adbbridge.PublicKey) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.owner == nil {
		return errors.New("ADB key is not allowed for the current owner")
	}
	listed := false
	for _, fp := range c.owner.keys {
		listed = listed || fp == key.Fingerprint
	}
	if len(c.owner.keys) > 0 && !listed {
		d.Log.Warn("remote ADB key is not allowed for the current owner")
		return errors.New("ADB key is not allowed for the current owner")
	}
	for _, k := range c.known {
		if k.Fingerprint == key.Fingerprint {
			return nil
		}
	}
	if listed {
		send(d, &pb.AdbPublicKeyMessage{Serial: proto.String(d.Serial), Email: proto.String(c.owner.email),
			Fingerprint: proto.String(key.Fingerprint), PublicKey: proto.String(key.Encode())})
	}
	c.known = append(c.known, key)
	return nil
}

func (c *Connect) knownKeys() []*adbbridge.PublicKey {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]*adbbridge.PublicKey(nil), c.known...)
}

func (c *Connect) start(ctx context.Context, d *Device, channel string, reply *wire.Replier) {
	c.mu.Lock()
	started, current := c.started, c.url
	c.mu.Unlock()
	if started && d.Overrides.Silent {
		if channel != "" {
			d.Transport.Send(channel, reply.Okay(current, nil))
		}
		return
	}
	if started {
		c.halt(d)
	}
	url, err := c.listen(ctx, d)
	if err != nil {
		d.Log.Error("remote connect failed", "err", err)
		c.halt(d)
		if channel != "" {
			d.Transport.Send(channel, reply.Fail(err.Error(), nil))
		}
		return
	}
	c.mu.Lock()
	c.url, c.started = url, true
	c.mu.Unlock()
	if channel != "" {
		d.Transport.Send(channel, reply.Okay(url, nil))
	}
	send(d, &pb.ConnectStartedMessage{Serial: proto.String(d.Serial), Url: proto.String(url)})
	d.Log.Info("remote connect started", "url", url)
}

func (c *Connect) stop(d *Device, channel string, reply *wire.Replier) {
	c.halt(d)
	if channel != "" {
		d.Transport.Send(channel, reply.Okay("", nil))
	}
	send(d, &pb.ConnectStoppedMessage{Serial: proto.String(d.Serial)})
	d.Log.Info("remote connect stopped")
}

func (c *Connect) listen(ctx context.Context, d *Device) (string, error) {
	if c.minirev == "" {
		return "", errors.New("minirev is not installed")
	}
	shell, err := d.ADB.Shell(ctx, adb.Command("exec", c.minirev))
	if err != nil {
		return "", err
	}
	c.mu.Lock()
	c.shell, c.stopping = shell, false
	c.mu.Unlock()
	go func() {
		buf := make([]byte, 512)
		for {
			n, err := shell.Read(buf)
			if n > 0 {
				d.Log.Info("minirev says", "out", strings.TrimSpace(string(buf[:n])))
			}
			if err != nil {
				break
			}
		}
		c.mu.Lock()
		stopping := c.stopping
		c.mu.Unlock()
		if !stopping && ctx.Err() == nil {
			select {
			case c.fatal <- errors.New("minirev shell ended"):
			default:
			}
		}
	}()
	if err := awaitSocket(ctx, d.ADB, "localabstract:minirev", 5, 100*time.Millisecond); err != nil {
		return "", err
	}

	props := d.Props
	banner := fmt.Sprintf("device::ro.product.name=%s;ro.product.model=%s;ro.product.device=%s;",
		props["ro.product.name"], props["ro.product.model"], props["ro.product.device"])
	server, err := adbbridge.Listen(net.JoinHostPort(c.Host, strconv.Itoa(d.Ports[1])), adbbridge.Options{
		ADB:        d.ADB,
		Banner:     banner,
		Auth:       func(key *adbbridge.PublicKey) error { return c.auth(d, key) },
		KnownKeys:  c.knownKeys,
		OnActivity: d.Group.Keepalive,
		Minirev:    func(ctx context.Context) (net.Conn, error) { return d.ADB.OpenLocal(ctx, "localabstract:minirev") },
		Log:        d.Log.With("unit", "connect"),
	})
	if err != nil {
		return "", err
	}
	c.mu.Lock()
	c.server = server
	c.mu.Unlock()
	d.Log.Info("remote ADB listening", "port", d.Ports[1])
	if c.URL != "" {
		return c.URL, nil
	}
	if d.Overrides.ConnectURL != "" {
		return d.Overrides.ConnectURL, nil
	}
	if c.URLPattern != "" {
		return ConnectURL(c.URLPattern, c.PublicIP, d.Ports[1], d.Serial, c.Provider, d.Identity.GetModel(), ""), nil
	}
	return resolveADBPort(ctx, d, c.PublicIP)
}

// resolveADBPort asks the processor for the device's public adb port
// (processor-config.ts) when no URL pattern is configured.
func resolveADBPort(ctx context.Context, d *Device, host string) (string, error) {
	id := make([]byte, 16)
	rand.Read(id)
	requestID := hex.EncodeToString(id)
	answer := make(chan *pb.ResolveAdbPortResponse, 1)
	d.Transport.Router.On(&pb.ResolveAdbPortResponse{}, func(_ string, m proto.Message, _ []byte) {
		if r := m.(*pb.ResolveAdbPortResponse); r.GetRequestId() == requestID {
			select {
			case answer <- r:
			default:
			}
		}
	})
	send(d, &pb.ResolveAdbPortRequest{RequestId: proto.String(requestID)})
	select {
	case r := <-answer:
		if r.Error != nil {
			return "", errors.New(r.GetError())
		}
		if r.GetAdbPort() == 0 {
			return "unavailable. Contact administrator", nil
		}
		return net.JoinHostPort(host, strconv.Itoa(int(r.GetAdbPort()))), nil
	case <-time.After(10 * time.Second):
		return "", errors.New("timed out resolving remote ADB port")
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func awaitSocket(ctx context.Context, client *adb.Client, address string, times int, delay time.Duration) error {
	for {
		conn, err := client.OpenLocal(ctx, address)
		if err == nil {
			conn.Close()
			return nil
		}
		times--
		if times <= 0 || !strings.Contains(err.Error(), "closed") {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(delay):
		}
		delay *= 2
	}
}

// halt closes the bridge and stops minirev.
func (c *Connect) halt(d *Device) {
	c.mu.Lock()
	server, shell := c.server, c.shell
	c.server, c.shell, c.started, c.stopping = nil, nil, false, true
	c.mu.Unlock()
	if server != nil {
		server.Close()
	}
	if shell != nil {
		shell.Close()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		c.stopMinirev(ctx, d)
		cancel()
	}
}
