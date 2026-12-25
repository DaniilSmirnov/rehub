package android

import (
	"encoding/binary"
	"errors"
	"io"
)

// Banner is the first thing minicap sends (https://github.com/openstf/minicap),
// and, with Codec set, what the stream announces for scrcpy. The UI reads it
// from the "start <json>" message.
type Banner struct {
	Version       int    `json:"version"`
	Length        *int   `json:"length,omitempty"`
	Codec         string `json:"codec,omitempty"`
	PID           int    `json:"pid"`
	RealWidth     int    `json:"realWidth"`
	RealHeight    int    `json:"realHeight"`
	VirtualWidth  int    `json:"virtualWidth"`
	VirtualHeight int    `json:"virtualHeight"`
	Orientation   int    `json:"orientation"`
	Quirks        Quirks `json:"quirks"`
}

type Quirks struct {
	Dumb          bool `json:"dumb"`
	AlwaysUpright bool `json:"alwaysUpright"`
	Tear          bool `json:"tear"`
}

// ReadBanner reads minicap's banner: version, its own length, then
// little-endian pid, real and virtual sizes, orientation/90 and quirk bits.
func ReadBanner(r io.Reader) (*Banner, error) {
	var head [2]byte
	if _, err := io.ReadFull(r, head[:]); err != nil {
		return nil, err
	}
	length := int(head[1])
	if length < 24 {
		return nil, errors.New("minicap banner too short")
	}
	rest := make([]byte, length-2)
	if _, err := io.ReadFull(r, rest); err != nil {
		return nil, err
	}
	u32 := func(at int) int { return int(binary.LittleEndian.Uint32(rest[at-2:])) }
	quirks := rest[23-2]
	return &Banner{
		Version:       int(head[0]),
		Length:        &length,
		PID:           u32(2),
		RealWidth:     u32(6),
		RealHeight:    u32(10),
		VirtualWidth:  u32(14),
		VirtualHeight: u32(18),
		Orientation:   int(rest[22-2]) * 90,
		Quirks: Quirks{
			Dumb:          quirks&1 != 0,
			AlwaysUpright: quirks&2 != 0,
			Tear:          quirks&4 != 0,
		},
	}, nil
}

// maxFrame guards against a corrupt length
const maxFrame = 64 << 20

// ReadFrame reads one minicap frame: a little-endian u32 length and the image.
func ReadFrame(r io.Reader) ([]byte, error) {
	var length [4]byte
	if _, err := io.ReadFull(r, length[:]); err != nil {
		return nil, err
	}
	n := binary.LittleEndian.Uint32(length[:])
	if n > maxFrame {
		return nil, errors.New("minicap frame too large")
	}
	frame := make([]byte, n)
	if _, err := io.ReadFull(r, frame); err != nil {
		return nil, err
	}
	return frame, nil
}
