// Package ios serves an iOS device's screen: the MJPEG stream of
// WebDriverAgent, one JPEG per WebSocket message.
package ios

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"strconv"
	"strings"
)

var (
	soi = []byte{0xff, 0xd8}
	eoi = []byte{0xff, 0xd9}
)

// maxFrame guards against a stream that never ends a frame
const maxFrame = 32 << 20

// ReadMJPEG reads a multipart/x-mixed-replace body and calls onFrame with
// each JPEG. A part with a Content-Length is read by it; otherwise the JPEG
// runs from its start marker to its end marker, as mjpeg-consumer does.
func ReadMJPEG(r io.Reader, onFrame func([]byte)) error {
	br := bufio.NewReaderSize(r, 512*1024)
	for {
		length, err := readPartHeaders(br)
		if err != nil {
			return err
		}
		var frame []byte
		if length >= 0 {
			if length > maxFrame {
				return errors.New("MJPEG frame too large")
			}
			frame = make([]byte, length)
			if _, err := io.ReadFull(br, frame); err != nil {
				return err
			}
		} else if frame, err = readJPEG(br); err != nil {
			return err
		}
		if len(frame) > 0 {
			onFrame(frame)
		}
	}
}

// readPartHeaders skips to the next part and reads its headers. It returns
// the Content-Length, or -1 without one.
func readPartHeaders(br *bufio.Reader) (int, error) {
	length := -1
	inHeaders := false
	for {
		// A JPEG may start right away when the server sends no headers
		if !inHeaders {
			if peek, err := br.Peek(2); err == nil && bytes.Equal(peek, soi) {
				return -1, nil
			}
		}
		line, err := br.ReadString('\n')
		if err != nil {
			return 0, err
		}
		line = strings.TrimRight(line, "\r\n")
		switch {
		case strings.HasPrefix(line, "--"):
			inHeaders = true
			length = -1
		case line == "" && inHeaders:
			return length, nil
		case inHeaders:
			name, value, ok := strings.Cut(line, ":")
			if ok && strings.EqualFold(strings.TrimSpace(name), "Content-Length") {
				if n, err := strconv.Atoi(strings.TrimSpace(value)); err == nil {
					length = n
				}
			}
		}
	}
}

func readJPEG(br *bufio.Reader) ([]byte, error) {
	var frame []byte
	// Find the start marker
	for {
		b, err := br.ReadByte()
		if err != nil {
			return nil, err
		}
		if b != 0xff {
			continue
		}
		next, err := br.Peek(1)
		if err != nil {
			return nil, err
		}
		if next[0] == 0xd8 {
			br.ReadByte()
			frame = append(frame, soi...)
			break
		}
	}
	for {
		chunk, err := br.ReadSlice(0xff)
		frame = append(frame, chunk...)
		if err != nil && !errors.Is(err, bufio.ErrBufferFull) {
			return nil, err
		}
		if len(frame) > maxFrame {
			return nil, errors.New("MJPEG frame too large")
		}
		if err == nil {
			next, err := br.Peek(1)
			if err != nil {
				return nil, err
			}
			if next[0] == eoi[1] {
				br.ReadByte()
				return append(frame, eoi[1]), nil
			}
		}
	}
}
