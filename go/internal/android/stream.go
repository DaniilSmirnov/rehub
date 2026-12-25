// Package android serves an Android device's screen the way
// lib/units/device/plugins/screen/stream.ts does: H.264 from scrcpy, or JPEG
// frames from minicap, over the same WebSocket protocol.
package android

import (
	"context"
	"encoding/json"
	"regexp"
	"strconv"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
)

var message = regexp.MustCompile(`^(on|off|(size) ([0-9]+)x([0-9]+))$`)

// Keeps reverse proxies like nginx from timing out an idle connection
const textPingInterval = 10 * time.Minute

// Stream is the Android screen: one producer shared by every viewer.
type Stream struct {
	cfg      Config
	log      *control.Link
	leases   *screen.Leases
	producer *Producer
	relay    *H264Relay
	audio    *AudioRelay

	mu       sync.Mutex
	viewers  map[string]*screen.Client // subscribed with "on"
	clients  map[*screen.Client]struct{}
	watchers map[*screen.Client]struct{}
	started  bool
}

func NewStream(cfg Config, client *adb.Client, log *control.Link, leases *screen.Leases) *Stream {
	s := &Stream{
		cfg:      cfg,
		log:      log,
		leases:   leases,
		producer: NewProducer(cfg, client, log),
		relay:    NewH264Relay(DefaultMaxBuffered),
		viewers:  map[string]*screen.Client{},
		clients:  map[*screen.Client]struct{}{},
		watchers: map[*screen.Client]struct{}{},
	}
	s.audio = NewAudioRelay(func(ctx context.Context, onItem func(Item)) (session, error) {
		if cfg.ScrcpyJar == "" {
			return nil, errUnavailable
		}
		return startScrcpy(ctx, client, log, ScrcpyConfig{Jar: cfg.ScrcpyJar, Version: cfg.ScrcpyVersion, Audio: true}, onItem)
	})
	p := s.producer
	p.OnItem = s.relay.Push
	p.OnStart = func() {
		s.mu.Lock()
		s.started = true
		viewers := s.viewerList()
		s.mu.Unlock()
		for _, v := range viewers {
			s.onStart(v)
		}
	}
	p.OnStop = func() {
		s.mu.Lock()
		s.started = false
		s.mu.Unlock()
		s.relay.Reset()
	}
	p.OnBanner = func() {
		s.mu.Lock()
		viewers := s.viewerList()
		s.mu.Unlock()
		for _, v := range viewers {
			s.sendBanner(v)
		}
	}
	p.OnFrame = s.broadcastFrame
	p.OnFatal = func(err error) {
		log.Errorf("Frame producer had an error: %v", err)
		log.Fatal(err)
	}
	leases.OnChange(s.leaseChanged)
	return s
}

func (s *Stream) viewerList() []*screen.Client {
	out := make([]*screen.Client, 0, len(s.viewers))
	for _, v := range s.viewers {
		out = append(out, v)
	}
	return out
}

// Run drives the producer until ctx ends.
func (s *Stream) Run(ctx context.Context) {
	s.producer.Run(ctx)
}

func (s *Stream) UpdateRotation(rotation int) { s.producer.UpdateRotation(rotation) }
func (s *Stream) ChangeQuality(quality int)   { s.producer.ChangeQuality(quality) }

func (s *Stream) leaseChanged(event screen.LeaseEvent) {
	if event != screen.Join && event != screen.Leave {
		return
	}
	// Viewers watch one automation lease; any change of owner ends it for them
	s.audio.Close(screen.PolicyViolation, "Device session ended")
	s.mu.Lock()
	watchers := s.watchers
	s.watchers = map[*screen.Client]struct{}{}
	var all []*screen.Client
	if s.cfg.Silent && event == screen.Leave {
		for c := range s.clients {
			all = append(all, c)
		}
	}
	s.mu.Unlock()
	for c := range watchers {
		c.Close(screen.PolicyViolation, "Automation finished")
	}
	for _, c := range all {
		c.Close(screen.PolicyViolation, "Device session ended")
	}
}

func (s *Stream) sendBanner(c *screen.Client) {
	banner := s.producer.Banner()
	data, _ := json.Marshal(banner)
	c.SendText("start " + string(data))
}

func (s *Stream) onStart(c *screen.Client) {
	s.sendBanner(c)
	if s.producer.Mode() == "scrcpy" {
		s.relay.Add(c.ID, c)
	}
}

func (s *Stream) broadcastFrame(frame []byte) {
	s.mu.Lock()
	viewers := s.viewerList()
	s.mu.Unlock()
	// Wait for every client to take the frame before reading the next one
	waits := make([]<-chan error, len(viewers))
	for i, v := range viewers {
		waits[i] = v.SendBinary(frame)
	}
	for i, wait := range waits {
		select {
		case <-wait:
		case <-viewers[i].Done():
		}
	}
}

func (s *Stream) insert(c *screen.Client) {
	s.mu.Lock()
	if _, ok := s.viewers[c.ID]; ok {
		s.mu.Unlock()
		return
	}
	s.viewers[c.ID] = c
	first := len(s.viewers) == 1
	started := s.started
	s.mu.Unlock()
	// If two clients join a running session, the projection may not change
	// and the producer does not restart: start this one by hand
	if started {
		s.onStart(c)
	}
	if first {
		s.producer.Start()
	}
}

func (s *Stream) remove(c *screen.Client) {
	s.mu.Lock()
	if _, ok := s.viewers[c.ID]; !ok {
		s.mu.Unlock()
		return
	}
	delete(s.viewers, c.ID)
	empty := len(s.viewers) == 0
	s.mu.Unlock()
	s.relay.Remove(c.ID)
	if empty {
		s.producer.Stop()
	}
}

// Handle serves one screen connection.
func (s *Stream) Handle(c *screen.Client) {
	s.mu.Lock()
	s.clients[c] = struct{}{}
	s.mu.Unlock()
	c.OnClose(func() {
		s.mu.Lock()
		delete(s.clients, c)
		delete(s.watchers, c)
		s.mu.Unlock()
		s.remove(c)
		s.log.Infof("WebSocket closed for device %s", s.cfg.Serial)
	})

	role := screen.DeviceAuth(c, s.cfg.Secret, s.cfg.Serial, s.leases, s.log)
	if role == "" {
		go screen.ReadText(c, func(string) {})
		return
	}

	if c.Query["audio"] != nil && c.Query["audio"][0] == "1" {
		if role != screen.Owner {
			c.Close(screen.PolicyViolation, "Audio requires device ownership")
			go screen.ReadText(c, func(string) {})
			return
		}
		if s.cfg.ScrcpyJar == "" {
			c.Close(screen.InternalError, "scrcpy is unavailable")
			go screen.ReadText(c, func(string) {})
			return
		}
		s.audio.Add(c)
		screen.ReadText(c, func(string) {})
		return
	}

	if role == screen.Watcher {
		s.mu.Lock()
		s.watchers[c] = struct{}{}
		s.mu.Unlock()
	}

	go func() {
		ticker := time.NewTicker(textPingInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				c.SendText("ping")
			case <-c.Done():
				return
			}
		}
	}()

	screen.ReadText(c, func(text string) {
		match := message.FindStringSubmatch(text)
		if match == nil {
			return
		}
		command := match[1]
		if match[2] != "" {
			command = match[2]
		}
		switch command {
		case "on":
			s.insert(c)
		case "off":
			// Keep pinging even when the screen is off
			s.remove(c)
		case "size":
			// A viewer must not resize the stream its owner is looking at
			if c.Role == screen.Owner {
				width, _ := strconv.Atoi(match[3])
				height, _ := strconv.Atoi(match[4])
				s.producer.UpdateProjection(width, height)
			}
		}
	})
}

// Close ends every connection.
func (s *Stream) Close() {
	s.mu.Lock()
	var all []*screen.Client
	for c := range s.clients {
		all = append(all, c)
	}
	s.mu.Unlock()
	for _, c := range all {
		c.Terminate()
	}
	s.audio.Close(screen.PolicyViolation, "Device session ended")
}
