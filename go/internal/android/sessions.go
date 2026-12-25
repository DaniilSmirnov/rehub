package android

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
)

// session is a running capture: a scrcpy server or minicap.
type session interface {
	// Stop ends the capture; Done closes once it is gone.
	Stop()
	Done() <-chan struct{}
}

// logLines forwards a device process's output lines to the log.
func logLines(r io.Reader, handle func(string)) {
	scanner := bufio.NewScanner(r)
	for scanner.Scan() {
		if line := strings.TrimSpace(scanner.Text()); line != "" {
			handle(line)
		}
	}
}

// ---- scrcpy ----

// ScrcpyConfig is how a scrcpy server is started.
type ScrcpyConfig struct {
	Jar     string
	Version string
	MaxSize int
	MaxFPS  int
	BitRate int
	Audio   bool
}

type scrcpySession struct {
	output net.Conn
	socket net.Conn
	once   sync.Once
	done   chan struct{}
}

func (s *scrcpySession) end() {
	s.once.Do(func() { close(s.done) })
}

func (s *scrcpySession) Done() <-chan struct{} { return s.done }

// Stop closes the media socket: the server exits once it closes.
func (s *scrcpySession) Stop() {
	if s.socket != nil {
		s.socket.Close()
	}
	if s.output != nil {
		s.output.Close()
	}
	s.end()
}

func scrcpyArgs(cfg ScrcpyConfig, scid string) []string {
	args := []string{
		cfg.Version,
		"scid=" + scid,
		"log_level=info",
		"audio=" + strconv.FormatBool(cfg.Audio),
	}
	if cfg.Audio {
		args = append(args, "video=false", "audio_codec=raw", "audio_source=output")
	}
	args = append(args, "control=false")
	if !cfg.Audio {
		args = append(args,
			"video_codec=h264",
			fmt.Sprintf("max_size=%d", cfg.MaxSize),
			fmt.Sprintf("video_bit_rate=%d", cfg.BitRate),
			fmt.Sprintf("max_fps=%d", cfg.MaxFPS),
			// Joining clients and clients that fell behind wait for a key frame
			"video_codec_options=i-frame-interval=2",
		)
	}
	return append(args,
		"tunnel_forward=true",
		"send_device_meta=false",
		"send_dummy_byte=false",
		"cleanup=false",
	)
}

func randomSCID() string {
	var b [4]byte
	rand.Read(b[:])
	return fmt.Sprintf("%08x", binary.BigEndian.Uint32(b[:])&0x7fffffff)
}

// startScrcpy launches a video-only or audio-only scrcpy server and streams
// its items to onItem from another goroutine until the session ends.
func startScrcpy(ctx context.Context, client *adb.Client, log *control.Link, cfg ScrcpyConfig, onItem func(Item)) (*scrcpySession, error) {
	scid := randomSCID()
	cmd := fmt.Sprintf("CLASSPATH=%s app_process / com.genymobile.scrcpy.Server %s", cfg.Jar, strings.Join(scrcpyArgs(cfg, scid), " "))
	log.Infof("%s", cmd)
	output, err := client.Shell(ctx, cmd)
	if err != nil {
		return nil, err
	}
	s := &scrcpySession{output: output, done: make(chan struct{})}
	go func() {
		logLines(output, func(line string) { log.Infof("scrcpy says: %q", line) })
		s.end()
	}()

	// The server takes well under a second to listen on an idle device, but
	// several while the device is busy (cleaned up after a session)
	socket, reader, err := connectFirstByte(ctx, client, "localabstract:scrcpy_"+scid, 50, 200*time.Millisecond, s.done)
	if err != nil {
		s.Stop()
		return nil, err
	}
	s.socket = socket
	want := uint32(CodecH264)
	if cfg.Audio {
		want = CodecRaw
	}
	go func() {
		defer s.Stop()
		ReadStream(reader, func(item Item) bool {
			if item.Type == ItemCodec && item.Codec != want {
				log.Warnf("Unavailable scrcpy stream (codec 0x%x)", item.Codec)
				return false
			}
			onItem(item)
			return true
		})
	}()
	return s, nil
}

// connectFirstByte opens address until something on the device answers: adb
// accepts the connection even before anything listens there, so only a first
// byte tells it is really open.
func connectFirstByte(ctx context.Context, client *adb.Client, address string, times int, delay time.Duration, abort <-chan struct{}) (net.Conn, *bufio.Reader, error) {
	var lastErr error
	for attempt := 1; attempt <= times; attempt++ {
		conn, err := client.OpenLocal(ctx, address)
		if err == nil {
			reader := bufio.NewReaderSize(conn, 256*1024)
			conn.SetReadDeadline(time.Now().Add(3 * time.Second))
			_, err = reader.Peek(1)
			conn.SetReadDeadline(time.Time{})
			if err == nil {
				return conn, reader, nil
			}
			conn.Close()
		}
		lastErr = err
		select {
		case <-abort:
			return nil, nil, errors.New("scrcpy server ended")
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		case <-time.After(delay):
		}
	}
	return nil, nil, lastErr
}

// ---- minicap ----

var pidLine = regexp.MustCompile(`^PID: (\d+)$`)

type minicapSession struct {
	client  *adb.Client
	log     *control.Link
	output  net.Conn
	socket  net.Conn
	reader  *bufio.Reader
	pid     int
	ended   chan struct{} // the output closed
	done    chan struct{}
	once    sync.Once
	stopped sync.Once
	Banner  *Banner
}

func (s *minicapSession) Done() <-chan struct{} { return s.done }

func (s *minicapSession) finish() {
	s.once.Do(func() { close(s.done) })
}

// startMinicap runs command (the minicap launcher with its arguments), waits
// for its pid, connects its socket and reads the banner. fatal is called when
// minicap reports an error.
func startMinicap(ctx context.Context, client *adb.Client, log *control.Link, command string, fatal func(error)) (*minicapSession, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	log.Infof("%s", command)
	output, err := client.Shell(ctx, command)
	if err != nil {
		return nil, err
	}
	s := &minicapSession{client: client, log: log, output: output, ended: make(chan struct{}), done: make(chan struct{})}
	pids := make(chan int, 1)
	go func() {
		defer close(s.ended)
		logLines(output, func(line string) {
			if strings.Contains(line, "ERROR") {
				log.Errorf("minicap error: %q", line)
				fatal(fmt.Errorf("minicap error: %s", line))
				return
			}
			if m := pidLine.FindStringSubmatch(line); m != nil {
				pid, _ := strconv.Atoi(m[1])
				select {
				case pids <- pid:
				default:
				}
			}
			log.Debugf("minicap says: %q", line)
		})
	}()

	select {
	case s.pid = <-pids:
	case <-time.After(5 * time.Second):
		s.Stop()
		return nil, errors.New("minicap pid timed out")
	case <-ctx.Done():
		s.Stop()
		return nil, ctx.Err()
	}

	log.Infof("Connecting to minicap service")
	delay := 100 * time.Millisecond
	for times := 10; ; times-- {
		s.socket, err = client.OpenLocal(ctx, "localabstract:minicap")
		if err == nil {
			break
		}
		if !strings.Contains(err.Error(), "closed") || times <= 1 {
			s.Stop()
			return nil, err
		}
		time.Sleep(delay)
		log.Infof("Retrying connect to minicap service")
		delay += 100 * time.Millisecond
	}

	log.Infof("Reading minicap banner")
	s.reader = bufio.NewReaderSize(s.socket, 256*1024)
	s.socket.SetReadDeadline(time.Now().Add(2 * time.Second))
	s.Banner, err = ReadBanner(s.reader)
	s.socket.SetReadDeadline(time.Time{})
	if err != nil {
		s.Stop()
		return nil, err
	}
	return s, nil
}

// Frames calls onFrame with each frame until the socket or the output ends.
// onFrame returns once every client took the frame: minicap runs with -S and
// skips frames meanwhile.
func (s *minicapSession) Frames(onFrame func([]byte)) {
	defer s.finish()
	go func() {
		<-s.ended
		s.socket.Close()
	}()
	for {
		frame, err := ReadFrame(s.reader)
		if err != nil {
			return
		}
		onFrame(frame)
	}
}

// Stop disconnects and kills minicap: SIGTERM, then SIGKILL, then just
// closing its shell as a last resort.
func (s *minicapSession) Stop() {
	s.stopped.Do(func() {
		s.log.Infof("Stopping minicap service")
		if s.socket != nil {
			s.socket.Close()
		}
		kill := func(signal int) bool {
			if s.pid <= 0 {
				return false
			}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			s.client.ShellOutput(ctx, adb.Command("kill", strconv.Itoa(-signal), strconv.Itoa(s.pid)))
			select {
			case <-s.ended:
				return true
			case <-ctx.Done():
				return false
			}
		}
		if !kill(15) && !kill(9) {
			s.log.Infof("Ending minicap I/O as a last resort")
		}
		s.output.Close()
		s.finish()
	})
}
