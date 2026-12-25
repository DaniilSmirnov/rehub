// Package vnc serves the screen of a VNC/RFB device (lib/units/vnc-device):
// an RFB client keeps a framebuffer, which goes to the viewers as JPEG.
package vnc

import (
	"bufio"
	"crypto/des"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"sync"
)

// RFB 6143 encodings this client asks for
const (
	encodingRaw         = 0
	encodingCopyRect    = 1
	encodingDesktopSize = -223
)

const (
	securityNone    = 1
	securityVNCAuth = 2
)

var supportedVersions = map[string]bool{
	"RFB 003.003\n": true,
	"RFB 003.007\n": true,
	"RFB 003.008\n": true,
}

// Rect is one framebuffer update rectangle.
type Rect struct {
	X, Y, Width, Height int
	Encoding            int32
	// Raw: Width*Height pixels, 4 bytes each, B G R X
	Data []byte
	// CopyRect: where the pixels come from
	SrcX, SrcY int
}

// Conn is a connected RFB client.
type Conn struct {
	conn    net.Conn
	r       *bufio.Reader
	wmu     sync.Mutex
	Version string
	Width   int
	Height  int
	Name    string
}

// Handshake negotiates version and security, then sets the pixel format
// (32-bit little-endian true colour) and encodings.
func Handshake(conn net.Conn, password string) (*Conn, error) {
	c := &Conn{conn: conn, r: bufio.NewReaderSize(conn, 1<<20)}
	version := make([]byte, 12)
	if _, err := io.ReadFull(c.r, version); err != nil {
		return nil, err
	}
	c.Version = string(version)
	if !supportedVersions[c.Version] {
		return nil, errors.New("Unsupported RFB protocol version")
	}
	// Answer with the server's own version, so 3.3 and 3.7 servers work
	if _, err := conn.Write(version); err != nil {
		return nil, err
	}

	allowed := []byte{securityNone, securityVNCAuth}
	if password != "" {
		allowed = []byte{securityVNCAuth}
	}
	var security byte
	if c.Version == "RFB 003.003\n" {
		var t uint32
		if err := binary.Read(c.r, binary.BigEndian, &t); err != nil {
			return nil, err
		}
		if t == 0 {
			return nil, c.readReason()
		}
		if t > 255 || indexOf(allowed, byte(t)) < 0 {
			return nil, fmt.Errorf("unsupported VNC security type %d", t)
		}
		security = byte(t)
	} else {
		count, err := c.r.ReadByte()
		if err != nil {
			return nil, err
		}
		if count == 0 {
			return nil, c.readReason()
		}
		offered := make([]byte, count)
		if _, err := io.ReadFull(c.r, offered); err != nil {
			return nil, err
		}
		for _, t := range allowed {
			if indexOf(offered, t) >= 0 {
				security = t
				break
			}
		}
		if security == 0 {
			return nil, fmt.Errorf("no supported VNC security type in %v", offered)
		}
		if _, err := conn.Write([]byte{security}); err != nil {
			return nil, err
		}
	}

	if security == securityVNCAuth {
		challenge := make([]byte, 16)
		if _, err := io.ReadFull(c.r, challenge); err != nil {
			return nil, err
		}
		response, err := vncAuthResponse(password, challenge)
		if err != nil {
			return nil, err
		}
		if _, err := conn.Write(response); err != nil {
			return nil, err
		}
	}

	// 3.3 sends no SecurityResult for None, 3.7 neither; 3.8 always does
	if security == securityVNCAuth || c.Version == "RFB 003.008\n" {
		var result uint32
		if err := binary.Read(c.r, binary.BigEndian, &result); err != nil {
			return nil, err
		}
		if result != 0 {
			if c.Version == "RFB 003.008\n" {
				return nil, c.readReason()
			}
			return nil, errors.New("VNC authentication failed")
		}
	}

	// ClientInit: share the desktop with other clients
	if _, err := conn.Write([]byte{1}); err != nil {
		return nil, err
	}
	var init struct {
		Width, Height uint16
		PixelFormat   [16]byte
		NameLength    uint32
	}
	if err := binary.Read(c.r, binary.BigEndian, &init); err != nil {
		return nil, err
	}
	if init.NameLength > 1<<16 {
		return nil, errors.New("VNC desktop name too long")
	}
	name := make([]byte, init.NameLength)
	if _, err := io.ReadFull(c.r, name); err != nil {
		return nil, err
	}
	c.Width, c.Height, c.Name = int(init.Width), int(init.Height), string(name)

	pixelFormat := []byte{
		0, 0, 0, 0, // SetPixelFormat + padding
		32, 24, 0, 1, // bpp, depth, little-endian, true colour
		0, 255, 0, 255, 0, 255, // red, green, blue max
		16, 8, 0, // red, green, blue shift
		0, 0, 0, // padding
	}
	encodings := []int32{encodingRaw, encodingCopyRect, encodingDesktopSize}
	setEncodings := make([]byte, 4+4*len(encodings))
	setEncodings[0] = 2
	binary.BigEndian.PutUint16(setEncodings[2:], uint16(len(encodings)))
	for i, e := range encodings {
		binary.BigEndian.PutUint32(setEncodings[4+4*i:], uint32(e))
	}
	if err := c.write(append(pixelFormat, setEncodings...)); err != nil {
		return nil, err
	}
	return c, nil
}

func indexOf(list []byte, b byte) int {
	for i, v := range list {
		if v == b {
			return i
		}
	}
	return -1
}

func (c *Conn) readReason() error {
	var length uint32
	if err := binary.Read(c.r, binary.BigEndian, &length); err != nil {
		return err
	}
	if length > 1<<16 {
		return errors.New("VNC connection refused")
	}
	reason := make([]byte, length)
	if _, err := io.ReadFull(c.r, reason); err != nil {
		return err
	}
	return fmt.Errorf("VNC connection refused: %s", reason)
}

// vncAuthResponse encrypts the challenge with DES, keyed by the password with
// each byte's bits reversed (RFB 6143, 7.2.2).
func vncAuthResponse(password string, challenge []byte) ([]byte, error) {
	key := make([]byte, 8)
	copy(key, password)
	for i, b := range key {
		var r byte
		for bit := 0; bit < 8; bit++ {
			if b&(1<<bit) != 0 {
				r |= 0x80 >> bit
			}
		}
		key[i] = r
	}
	block, err := des.NewCipher(key)
	if err != nil {
		return nil, err
	}
	out := make([]byte, 16)
	block.Encrypt(out[:8], challenge[:8])
	block.Encrypt(out[8:], challenge[8:])
	return out, nil
}

func (c *Conn) write(data []byte) error {
	c.wmu.Lock()
	defer c.wmu.Unlock()
	_, err := c.conn.Write(data)
	return err
}

// RequestUpdate asks for the area, or only its changes when incremental.
func (c *Conn) RequestUpdate(incremental bool, x, y, width, height int) error {
	msg := make([]byte, 10)
	msg[0] = 3
	if incremental {
		msg[1] = 1
	}
	binary.BigEndian.PutUint16(msg[2:], uint16(x))
	binary.BigEndian.PutUint16(msg[4:], uint16(y))
	binary.BigEndian.PutUint16(msg[6:], uint16(width))
	binary.BigEndian.PutUint16(msg[8:], uint16(height))
	return c.write(msg)
}

func (c *Conn) PointerEvent(x, y, buttons int) error {
	msg := make([]byte, 6)
	msg[0] = 5
	msg[1] = byte(buttons)
	binary.BigEndian.PutUint16(msg[2:], uint16(x))
	binary.BigEndian.PutUint16(msg[4:], uint16(y))
	return c.write(msg)
}

func (c *Conn) KeyEvent(keysym uint32, down bool) error {
	msg := make([]byte, 8)
	msg[0] = 4
	if down {
		msg[1] = 1
	}
	binary.BigEndian.PutUint32(msg[4:], keysym)
	return c.write(msg)
}

func (c *Conn) Close() error { return c.conn.Close() }

// maxRaw guards against a corrupt rectangle
const maxRaw = 16777216 * 4

// ReadUpdates reads server messages until the connection fails. onRects gets
// each FramebufferUpdate; after it returns, the next incremental update is
// requested.
func (c *Conn) ReadUpdates(onRects func([]Rect) error) error {
	for {
		kind, err := c.r.ReadByte()
		if err != nil {
			return err
		}
		switch kind {
		case 0: // FramebufferUpdate
			var head struct {
				Pad   byte
				Count uint16
			}
			if err := binary.Read(c.r, binary.BigEndian, &head); err != nil {
				return err
			}
			rects := make([]Rect, 0, head.Count)
			for i := 0; i < int(head.Count); i++ {
				var h struct {
					X, Y, W, H uint16
					Encoding   int32
				}
				if err := binary.Read(c.r, binary.BigEndian, &h); err != nil {
					return err
				}
				rect := Rect{X: int(h.X), Y: int(h.Y), Width: int(h.W), Height: int(h.H), Encoding: h.Encoding}
				switch h.Encoding {
				case encodingRaw:
					size := rect.Width * rect.Height * 4
					if size > maxRaw {
						return errors.New("VNC rectangle too large")
					}
					rect.Data = make([]byte, size)
					if _, err := io.ReadFull(c.r, rect.Data); err != nil {
						return err
					}
				case encodingCopyRect:
					var src struct{ X, Y uint16 }
					if err := binary.Read(c.r, binary.BigEndian, &src); err != nil {
						return err
					}
					rect.SrcX, rect.SrcY = int(src.X), int(src.Y)
				case encodingDesktopSize:
				default:
					return fmt.Errorf("unsupported VNC encoding %d", h.Encoding)
				}
				rects = append(rects, rect)
			}
			if err := onRects(rects); err != nil {
				return err
			}
			if err := c.RequestUpdate(true, 0, 0, c.Width, c.Height); err != nil {
				return err
			}
		case 1: // SetColourMapEntries
			var head struct {
				Pad          byte
				First, Count uint16
			}
			if err := binary.Read(c.r, binary.BigEndian, &head); err != nil {
				return err
			}
			if _, err := c.r.Discard(int(head.Count) * 6); err != nil {
				return err
			}
		case 2: // Bell
		case 3: // ServerCutText
			var head struct {
				Pad    [3]byte
				Length uint32
			}
			if err := binary.Read(c.r, binary.BigEndian, &head); err != nil {
				return err
			}
			if head.Length > 1<<24 {
				return errors.New("VNC cut text too long")
			}
			if _, err := c.r.Discard(int(head.Length)); err != nil {
				return err
			}
		default:
			return fmt.Errorf("unsupported VNC message %d", kind)
		}
	}
}
