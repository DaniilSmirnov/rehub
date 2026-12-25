// Package adb is a small client of the adb server's host protocol: enough to
// run a shell command on a device and to open one of its local sockets.
//
// Protocol: each request is its length as 4 hex digits and the request; the
// server answers OKAY, or FAIL with a length-prefixed message. After
// host:transport:<serial> the connection talks to that device, and after a
// service request (shell:, localabstract:) it carries that service's bytes.
package adb

import (
	"context"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"time"
)

// Client reaches devices through one adb server.
type Client struct {
	Addr   string
	Serial string
	// Dial timeout; 0 means 10 s
	Timeout time.Duration
}

// Error is a FAIL answer of the adb server.
type Error struct {
	Message string
}

func (e *Error) Error() string { return "adb: " + e.Message }

func (c *Client) dial(ctx context.Context) (net.Conn, error) {
	timeout := c.Timeout
	if timeout == 0 {
		timeout = 10 * time.Second
	}
	dialer := net.Dialer{Timeout: timeout}
	return dialer.DialContext(ctx, "tcp", c.Addr)
}

// Open connects service on the device, such as "shell:ls" or
// "localabstract:minicap", and returns the connection carrying its bytes.
func (c *Client) Open(ctx context.Context, service string) (net.Conn, error) {
	conn, err := c.dial(ctx)
	if err != nil {
		return nil, err
	}
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if err := request(conn, "host:transport:"+c.Serial); err != nil {
		conn.Close()
		return nil, err
	}
	if err := request(conn, service); err != nil {
		conn.Close()
		return nil, err
	}
	if ctx.Err() != nil {
		conn.Close()
		return nil, ctx.Err()
	}
	return conn, nil
}

// Shell runs command and returns its output stream (stdout and stderr
// together). Closing the stream ends the command's connection.
func (c *Client) Shell(ctx context.Context, command string) (net.Conn, error) {
	return c.Open(ctx, "shell:"+command)
}

// ShellOutput runs command and returns all it printed.
func (c *Client) ShellOutput(ctx context.Context, command string) ([]byte, error) {
	conn, err := c.Shell(ctx, command)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	return io.ReadAll(conn)
}

// OpenLocal connects a socket on the device such as "localabstract:scrcpy".
func (c *Client) OpenLocal(ctx context.Context, address string) (net.Conn, error) {
	return c.Open(ctx, address)
}

func request(conn net.Conn, req string) error {
	if _, err := fmt.Fprintf(conn, "%04x%s", len(req), req); err != nil {
		return err
	}
	status := make([]byte, 4)
	if _, err := io.ReadFull(conn, status); err != nil {
		return err
	}
	switch string(status) {
	case "OKAY":
		return nil
	case "FAIL":
		message, err := readMessage(conn)
		if err != nil {
			return err
		}
		return &Error{Message: message}
	default:
		return fmt.Errorf("adb: unexpected reply %q", status)
	}
}

func readMessage(r io.Reader) (string, error) {
	length := make([]byte, 4)
	if _, err := io.ReadFull(r, length); err != nil {
		return "", err
	}
	n, err := strconv.ParseUint(string(length), 16, 32)
	if err != nil {
		return "", err
	}
	body := make([]byte, n)
	if _, err := io.ReadFull(r, body); err != nil {
		return "", err
	}
	return string(body), nil
}

// Quote escapes one shell argument the way adbkit does for an argument list.
func Quote(arg string) string {
	if arg != "" && strings.IndexFunc(arg, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune("-_./=:@%+,", r))
	}) < 0 {
		return arg
	}
	return "'" + strings.ReplaceAll(arg, "'", `'"'"'`) + "'"
}

// Command joins args into one shell command, quoting each.
func Command(args ...string) string {
	quoted := make([]string, len(args))
	for i, arg := range args {
		quoted[i] = Quote(arg)
	}
	return strings.Join(quoted, " ")
}
