package android

import (
	"context"
	"fmt"
	"math"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
)

// Config is how the worker starts the Android stream.
type Config struct {
	Serial string
	Port   int
	Secret string
	Silent bool

	RealWidth, RealHeight int
	Rotation              int
	Quality               int
	FrameRate             float64

	// The minicap launchers (without arguments) for each grabber, as the
	// minicap resource builds them; empty when that grabber is unavailable
	MinicapBin, MinicapApk string
	Grabber                string

	// scrcpy server: used when ScrcpyJar is set (pushed and --need-scrcpy)
	ScrcpyJar     string
	ScrcpyVersion string
	ScrcpyBitRate int
}

// frameConfig is the projection minicap or scrcpy captures.
type frameConfig struct {
	realWidth, realHeight       int
	virtualWidth, virtualHeight int
	rotation                    int
	quality                     int
}

func (f frameConfig) String() string {
	return fmt.Sprintf("%dx%d@%dx%d/%d", f.realWidth, f.realHeight, f.virtualWidth, f.virtualHeight, f.rotation)
}

// ScrcpyBitRate maps the UI quality (the minicap JPEG quality) to a bit rate:
// base is the rate at the top of the slider, 80.
func ScrcpyBitRate(base, quality int) int {
	clamped := math.Min(math.Max(float64(quality), 1), 100)
	return int(math.Max(200_000, math.Round(float64(base)*clamped/80)))
}

// failCounter reports when more than threshold failures land within window.
type failCounter struct {
	threshold int
	window    time.Duration
	times     []time.Time
}

func (f *failCounter) inc(now time.Time) bool {
	for len(f.times) > 0 && now.Sub(f.times[0]) >= f.window {
		f.times = f.times[1:]
	}
	f.times = append(f.times, now)
	return len(f.times) > f.threshold
}

// Producer runs the capture while anyone watches, restarting it when the
// projection, quality or rotation changes. Every change goes through one
// goroutine, so a start that takes seconds simply delays later changes.
type Producer struct {
	cfg    Config
	adb    *adb.Client
	log    *control.Link
	events chan func()

	// Only touched on the loop goroutine
	frame      frameConfig
	mode       string // "scrcpy" or "minicap"
	grabber    string
	wanted     bool
	restart    bool
	failed     bool
	session    session
	generation int
	fails      failCounter

	mu     sync.Mutex
	banner *Banner

	// Called on the loop goroutine
	OnStart  func()
	OnStop   func()
	OnBanner func()
	// Called on the capture goroutine
	OnItem  func(Item)
	OnFrame func([]byte)
	OnFatal func(error)
}

func NewProducer(cfg Config, client *adb.Client, log *control.Link) *Producer {
	mode := "minicap"
	if cfg.ScrcpyJar != "" {
		mode = "scrcpy"
	}
	return &Producer{
		cfg:     cfg,
		adb:     client,
		log:     log,
		events:  make(chan func(), 256),
		mode:    mode,
		grabber: cfg.Grabber,
		frame: frameConfig{
			realWidth: cfg.RealWidth, realHeight: cfg.RealHeight,
			virtualWidth: cfg.RealWidth, virtualHeight: cfg.RealHeight,
			rotation: cfg.Rotation, quality: cfg.Quality,
		},
		fails: failCounter{threshold: 3, window: 10 * time.Second},
	}
}

// Mode is "scrcpy" or "minicap"; safe from any goroutine.
func (p *Producer) Mode() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.mode
}

func (p *Producer) setMode(mode string) {
	p.mu.Lock()
	p.mode = mode
	p.mu.Unlock()
}

// Banner is the banner of the running capture, nil when stopped.
func (p *Producer) Banner() *Banner {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.banner == nil {
		return nil
	}
	copied := *p.banner
	return &copied
}

func (p *Producer) setBanner(b *Banner) {
	p.mu.Lock()
	p.banner = b
	p.mu.Unlock()
}

func (p *Producer) post(event func()) {
	p.events <- event
}

// Run handles changes until ctx ends.
func (p *Producer) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			if p.session != nil {
				p.stop()
			}
			return
		case event := <-p.events:
			event()
			p.reconcile(ctx)
		}
	}
}

func (p *Producer) Start() { p.post(func() { p.wanted = true }) }
func (p *Producer) Stop()  { p.post(func() { p.wanted = false }) }

func (p *Producer) UpdateRotation(rotation int) {
	p.post(func() {
		if p.frame.rotation == rotation {
			p.log.Infof("Keeping %d as current frame producer rotation", rotation)
			return
		}
		p.log.Infof("Setting frame producer rotation to %d", rotation)
		p.frame.rotation = rotation
		if p.mode == "scrcpy" {
			// scrcpy follows the rotation itself; clients only need the new orientation
			p.mu.Lock()
			if p.banner != nil {
				p.banner.Orientation = rotation
			}
			has := p.banner != nil
			p.mu.Unlock()
			if has && p.OnBanner != nil {
				p.OnBanner()
			}
			return
		}
		p.restart = true
	})
}

func (p *Producer) ChangeQuality(quality int) {
	p.post(func() {
		// Clients repeat their quality (auto quality polls it): restarting
		// for nothing would freeze the screen for a second
		if p.frame.quality == quality {
			return
		}
		if p.mode == "scrcpy" {
			p.log.Infof("Setting scrcpy bit rate to %d for quality %d", ScrcpyBitRate(p.cfg.ScrcpyBitRate, quality), quality)
		} else {
			p.log.Infof("Setting frame producer quality to %d", quality)
		}
		p.frame.quality = quality
		p.restart = true
	})
}

func (p *Producer) UpdateProjection(width, height int) {
	p.post(func() {
		if p.frame.virtualWidth == width && p.frame.virtualHeight == height {
			p.log.Infof("Keeping %dx%d as current frame producer projection", width, height)
			return
		}
		p.log.Infof("Setting frame producer projection to %dx%d", width, height)
		p.frame.virtualWidth = width
		p.frame.virtualHeight = height
		p.restart = true
	})
}

func (p *Producer) reconcile(ctx context.Context) {
	if p.failed {
		return
	}
	if p.session != nil && (!p.wanted || p.restart) {
		p.stop()
	}
	p.restart = false
	if p.wanted && p.session == nil {
		p.start(ctx)
	}
}

// drain applies changes already queued, without acting on them
func (p *Producer) drain() {
	for {
		select {
		case event := <-p.events:
			event()
		default:
			return
		}
	}
}

func (p *Producer) fail(reason string) {
	p.log.Warnf("%s", reason)
	if p.fails.inc(time.Now()) {
		p.failed = true
		if p.session != nil {
			p.stop()
		}
		if p.OnFatal != nil {
			p.OnFatal(fmt.Errorf("Failed more than %d times in %dms", p.fails.threshold, p.fails.window.Milliseconds()))
		}
	}
}

// watch restarts the capture when it ends by itself.
func (p *Producer) watch(s session, generation int, reason string) {
	go func() {
		<-s.Done()
		p.post(func() {
			if p.session == s && p.generation == generation {
				p.session = nil
				p.setBanner(nil)
				if p.OnStop != nil {
					p.OnStop()
				}
				p.fail(reason)
			}
		})
	}()
}

func (p *Producer) start(ctx context.Context) {
	if p.mode == "scrcpy" {
		if p.startScrcpy(ctx) {
			return
		}
		p.setMode("minicap")
	}
	p.startMinicap(ctx)
}

func (p *Producer) startScrcpy(ctx context.Context) bool {
	// A client sends its size right after subscribing: wait for it rather
	// than restart the server, which takes a second or two to start
	time.Sleep(100 * time.Millisecond)
	p.drain()
	p.restart = false
	if !p.wanted {
		return true
	}
	p.generation++
	generation := p.generation
	banner := &Banner{
		Version: 1, Codec: "h264", PID: -1,
		RealWidth: p.frame.realWidth, RealHeight: p.frame.realHeight,
		VirtualWidth: p.frame.virtualWidth, VirtualHeight: p.frame.virtualHeight,
		Orientation: p.frame.rotation,
	}
	p.setBanner(banner)
	maxFPS := 60
	if p.cfg.FrameRate > 0 {
		maxFPS = int(p.cfg.FrameRate)
	}
	s, err := startScrcpy(ctx, p.adb, p.log, ScrcpyConfig{
		Jar:     p.cfg.ScrcpyJar,
		Version: p.cfg.ScrcpyVersion,
		MaxSize: max(p.frame.virtualWidth, p.frame.virtualHeight),
		MaxFPS:  maxFPS,
		BitRate: ScrcpyBitRate(p.cfg.ScrcpyBitRate, p.frame.quality),
	}, func(item Item) {
		if item.Type == ItemSession {
			p.mu.Lock()
			if p.banner != nil {
				p.banner.VirtualWidth = int(item.Width)
				p.banner.VirtualHeight = int(item.Height)
			}
			p.mu.Unlock()
		}
		// The relay keeps what arrives before 'start' for the clients
		if p.OnItem != nil {
			p.OnItem(item)
		}
	})
	if err != nil {
		// Starting fails the same way every time (no encoder, old Android…)
		p.log.Errorf("Unable to start scrcpy, falling back to minicap: %v", err)
		p.setBanner(nil)
		return false
	}
	p.session = s
	p.watch(s, generation, "scrcpy stream ended unexpectedly")
	if p.OnStart != nil {
		p.OnStart()
	}
	return true
}

func (p *Producer) minicapCommand() string {
	prefix := p.cfg.MinicapApk
	if p.grabber == "minicap-bin" && p.cfg.MinicapBin != "" {
		prefix = p.cfg.MinicapBin
	}
	if p.cfg.FrameRate <= 0 {
		return fmt.Sprintf("%s -S -Q %d -P %s", prefix, p.frame.quality, p.frame)
	}
	return fmt.Sprintf("%s -S -r %v -Q %d -P %s", prefix, p.cfg.FrameRate, p.frame.quality, p.frame)
}

func (p *Producer) startMinicap(ctx context.Context) {
	p.log.Infof("Launching screen service %s", p.grabber)
	p.generation++
	generation := p.generation
	s, err := startMinicap(ctx, p.adb, p.log, p.minicapCommand(), func(err error) {
		if p.OnFatal != nil {
			p.OnFatal(err)
		}
	})
	if err != nil {
		p.log.Warnf("Unable to start minicap: %v", err)
		p.grabber = "minicap-apk"
		p.fail("minicap failed to start")
		return
	}
	p.session = s
	p.setBanner(s.Banner)
	go s.Frames(func(frame []byte) {
		if p.OnFrame != nil {
			p.OnFrame(frame)
		}
	})
	p.watch(s, generation, "Connection to minicap ended unexpectedly")
	if p.OnStart != nil {
		p.OnStart()
	}
}

func (p *Producer) stop() {
	s := p.session
	p.session = nil
	p.generation++
	s.Stop()
	p.setBanner(nil)
	if p.OnStop != nil {
		p.OnStop()
	}
}
