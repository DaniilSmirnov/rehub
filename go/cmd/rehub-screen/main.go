// rehub-screen serves a device's screen over WebSocket for a Node device
// worker: Android (scrcpy or minicap), iOS (WebDriverAgent MJPEG) or VNC.
//
// The worker passes the device and the port as flags, the token secret in
// REHUB_SCREEN_SECRET and a VNC password in REHUB_SCREEN_DEVICE_PASSWORD
// (argv is visible to every local user). Then it talks to the process over
// stdio, see internal/control.
package main

import (
	"context"
	"flag"
	"fmt"
	"net"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/android"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/ios"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
	"github.com/DaniilSmirnov/rehub/go/internal/vnc"
)

// version is set at build time
var version = "dev"

type leaseCommand struct {
	Lease *screen.Lease     `json:"lease"`
	Event screen.LeaseEvent `json:"event"`
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "version" {
		fmt.Println(version)
		return
	}
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "error %v\n", err)
		os.Exit(1)
	}
}

func run() error {
	var (
		mode   = flag.String("mode", "", "android, ios or vnc")
		port   = flag.Int("port", 0, "WebSocket port")
		serial = flag.String("serial", "", "device serial")
		silent = flag.Bool("silent", false, "silent device: end every stream when the lease ends")

		adbHost   = flag.String("adb-host", "127.0.0.1", "adb server host")
		adbPort   = flag.Int("adb-port", 5037, "adb server port")
		width     = flag.Int("real-width", 0, "display width")
		height    = flag.Int("real-height", 0, "display height")
		rotation  = flag.Int("rotation", 0, "display rotation")
		quality   = flag.Int("quality", 80, "JPEG quality (Android: also scales the scrcpy bit rate)")
		frameRate = flag.Float64("frame-rate", 0, "Android frame rate; 0 is unlimited")
		grabber   = flag.String("grabber", "minicap-apk", "minicap-bin or minicap-apk")
		capBin    = flag.String("minicap-bin", "", "minicap binary launcher, without arguments")
		capApk    = flag.String("minicap-apk", "", "minicap apk launcher, without arguments")
		jar       = flag.String("scrcpy-jar", "", "scrcpy server on the device; empty streams with minicap")
		scrcpyVer = flag.String("scrcpy-version", "", "scrcpy server version")
		bitRate   = flag.Int("scrcpy-bit-rate", 8_000_000, "scrcpy bit rate at quality 80")

		mjpegURL = flag.String("mjpeg-url", "", "iOS: WebDriverAgent MJPEG URL")

		deviceHost = flag.String("device-host", "", "VNC: device host")
		vncPort    = flag.Int("vnc-port", 5900, "VNC: device port")
		maxFPS     = flag.Float64("max-fps", 15, "VNC: frames a second")
		connectMs  = flag.Int("connect-timeout-ms", 10000, "VNC: handshake timeout")
		pingMs     = flag.Int("ping-interval-ms", 30000, "VNC: WebSocket ping interval")
	)
	flag.Parse()
	secret := os.Getenv("REHUB_SCREEN_SECRET")
	if secret == "" {
		return fmt.Errorf("REHUB_SCREEN_SECRET is not set")
	}
	if *port <= 0 {
		return fmt.Errorf("-port is required")
	}

	link := control.Std()
	leases := &screen.Leases{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var (
		handle func(*screen.Client)
		onCmd  func(control.Command)
		closer func()
	)
	switch *mode {
	case "android":
		cfg := android.Config{
			Serial: *serial, Port: *port, Secret: secret, Silent: *silent,
			RealWidth: *width, RealHeight: *height, Rotation: *rotation,
			Quality: *quality, FrameRate: *frameRate,
			MinicapBin: *capBin, MinicapApk: *capApk, Grabber: *grabber,
			ScrcpyJar: *jar, ScrcpyVersion: *scrcpyVer, ScrcpyBitRate: *bitRate,
		}
		client := &adb.Client{Addr: net.JoinHostPort(*adbHost, strconv.Itoa(*adbPort)), Serial: *serial}
		stream := android.NewStream(cfg, client, link, leases)
		go stream.Run(ctx)
		handle, closer = stream.Handle, stream.Close
		onCmd = func(cmd control.Command) {
			var v struct {
				Rotation int `json:"rotation"`
				Quality  int `json:"quality"`
			}
			cmd.Decode(&v)
			switch cmd.Type {
			case "rotation":
				stream.UpdateRotation(v.Rotation)
			case "quality":
				stream.ChangeQuality(v.Quality)
			}
		}
	case "ios":
		stream := ios.NewStream(ios.Config{Serial: *serial, Port: *port, Secret: secret, Silent: *silent, MJPEGURL: *mjpegURL}, link, leases)
		handle, closer = stream.Handle, stream.Close
	case "vnc":
		stream := vnc.NewStream(vnc.Config{
			Serial: *serial, Port: *port, Secret: secret,
			PingInterval: time.Duration(*pingMs) * time.Millisecond,
			Session: vnc.SessionConfig{
				Host: *deviceHost, Port: *vncPort,
				Password:       os.Getenv("REHUB_SCREEN_DEVICE_PASSWORD"),
				Quality:        *quality,
				MaxFPS:         *maxFPS,
				ConnectTimeout: time.Duration(*connectMs) * time.Millisecond,
			},
		}, link, leases)
		handle, closer = stream.Handle, stream.Close
		onCmd = func(cmd control.Command) { vncInput(stream, cmd) }
	default:
		return fmt.Errorf("unknown -mode %q", *mode)
	}

	server := &screen.Server{Log: link, Handle: handle}
	listener, err := server.Listen(*port)
	if err != nil {
		return err
	}
	link.Infof("Starting WebSocket server on port %d", *port)
	link.Emit(map[string]any{"type": "listening", "port": listener.Addr().(*net.TCPAddr).Port})

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT)
	inputDone := make(chan error, 1)
	go func() {
		inputDone <- link.Read(os.Stdin, func(cmd control.Command) {
			if cmd.Type == "lease" {
				var v leaseCommand
				if err := cmd.Decode(&v); err == nil {
					leases.Set(v.Lease, v.Event)
				}
				return
			}
			if onCmd != nil {
				onCmd(cmd)
			}
		})
	}()

	select {
	case <-signals:
	case <-inputDone:
		// The worker is gone
	}
	closer()
	server.Close()
	cancel()
	return nil
}

func vncInput(stream *vnc.Stream, cmd control.Command) {
	session := stream.Session()
	if session == nil {
		return
	}
	var v struct {
		X       float64  `json:"x"`
		Y       float64  `json:"y"`
		Buttons *int     `json:"buttons"`
		Keysym  uint32   `json:"keysym"`
		Down    bool     `json:"down"`
		Keysyms []uint32 `json:"keysyms"`
	}
	if err := cmd.Decode(&v); err != nil {
		return
	}
	switch cmd.Type {
	case "pointer":
		buttons := -1
		if v.Buttons != nil {
			buttons = *v.Buttons
		}
		session.Pointer(v.X, v.Y, buttons)
	case "release":
		session.ReleasePointer()
	case "key":
		session.Key(v.Keysym, v.Down)
	case "type":
		session.Type(v.Keysyms)
	case "reset":
		session.Reset()
	}
}
