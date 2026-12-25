// Package control is the link between rehub-screen and the Node device worker
// that starts it.
//
// The worker writes one JSON object per line to stdin (commands) and reads one
// JSON object per line from stdout (events). Logs go to stderr as
// "<level> <message>" lines, which the worker forwards to its own logger.
// When stdin closes, the worker is gone and the process exits.
package control

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sync"
)

// Command is one line from the worker. Type picks the handler, the rest is
// read by it.
type Command struct {
	Type string          `json:"type"`
	Raw  json.RawMessage `json:"-"`
}

// Decode reads the command into a typed value.
func (c Command) Decode(into any) error {
	return json.Unmarshal(c.Raw, into)
}

// Link carries commands in and events out.
type Link struct {
	mu  sync.Mutex
	out io.Writer
	log io.Writer
}

func New(out, log io.Writer) *Link {
	return &Link{out: out, log: log}
}

// Std is the link over the process's own stdio.
func Std() *Link {
	return New(os.Stdout, os.Stderr)
}

// Emit sends an event to the worker.
func (l *Link) Emit(event any) {
	data, err := json.Marshal(event)
	if err != nil {
		l.Logf("error", "unable to encode event: %v", err)
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.out.Write(append(data, '\n'))
}

// Logf writes a log line at level (debug, info, warn, error).
func (l *Link) Logf(level, format string, args ...any) {
	l.mu.Lock()
	defer l.mu.Unlock()
	fmt.Fprintf(l.log, "%s %s\n", level, fmt.Sprintf(format, args...))
}

func (l *Link) Infof(format string, args ...any)  { l.Logf("info", format, args...) }
func (l *Link) Warnf(format string, args ...any)  { l.Logf("warn", format, args...) }
func (l *Link) Errorf(format string, args ...any) { l.Logf("error", format, args...) }
func (l *Link) Debugf(format string, args ...any) { l.Logf("debug", format, args...) }

// Fatal tells the worker the stream cannot go on; the worker fails like it
// does when its own stream fails (lifecycle.fatal).
func (l *Link) Fatal(err error) {
	l.Emit(map[string]string{"type": "fatal", "message": err.Error()})
}

// Read calls handle for each command until in ends. Malformed lines are logged
// and skipped.
func (l *Link) Read(in io.Reader, handle func(Command)) error {
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 64*1024), 16*1024*1024)
	for scanner.Scan() {
		line := scanner.Bytes()
		if len(line) == 0 {
			continue
		}
		var cmd Command
		if err := json.Unmarshal(line, &cmd); err != nil || cmd.Type == "" {
			l.Warnf("ignoring malformed command %q", line)
			continue
		}
		cmd.Raw = append(json.RawMessage(nil), line...)
		handle(cmd)
	}
	return scanner.Err()
}
