package android

import (
	"encoding/binary"
	"io"
)

// The scrcpy media socket (doc/develop.md in scrcpy, "Video and audio"):
//   - codec id (u32), once;
//   - then 12-byte headers, each followed by its payload for a media packet:
//     session packet: MSB set, (u32 flags, u32 width, u32 height);
//     media packet:   MSB clear, (u64 config/key-frame flags + PTS, u32 size).

const (
	CodecH264 = 0x68323634
	CodecRaw  = 0x00726177

	headerLength = 12

	configFlag   = uint64(1) << 62
	keyFrameFlag = uint64(1) << 61
	ptsMask      = keyFrameFlag - 1
)

// ItemType tells the kind of a stream item.
type ItemType int

const (
	ItemCodec ItemType = iota
	ItemSession
	ItemPacket
)

// Item is one parsed piece of the stream. Raw is the bytes as received: the
// 12-byte session packet, or a media header followed by its payload.
type Item struct {
	Type     ItemType
	Codec    uint32
	Width    uint32
	Height   uint32
	Config   bool
	KeyFrame bool
	PTS      uint64
	Raw      []byte
}

// maxPacket guards against a corrupt size: no encoded frame comes near it.
const maxPacket = 64 << 20

// ReadStream reads items from r until it fails, calling emit for each. emit
// may keep Raw: every item has its own buffer.
func ReadStream(r io.Reader, emit func(Item) bool) error {
	var codec [4]byte
	if _, err := io.ReadFull(r, codec[:]); err != nil {
		return err
	}
	if !emit(Item{Type: ItemCodec, Codec: binary.BigEndian.Uint32(codec[:])}) {
		return nil
	}
	for {
		header := make([]byte, headerLength)
		if _, err := io.ReadFull(r, header); err != nil {
			return err
		}
		if header[0]&0x80 != 0 {
			if !emit(Item{
				Type:   ItemSession,
				Width:  binary.BigEndian.Uint32(header[4:]),
				Height: binary.BigEndian.Uint32(header[8:]),
				Raw:    header,
			}) {
				return nil
			}
			continue
		}
		size := binary.BigEndian.Uint32(header[8:])
		if size > maxPacket {
			return io.ErrUnexpectedEOF
		}
		raw := make([]byte, headerLength+int(size))
		copy(raw, header)
		if _, err := io.ReadFull(r, raw[headerLength:]); err != nil {
			return err
		}
		flags := binary.BigEndian.Uint64(header)
		if !emit(Item{
			Type:     ItemPacket,
			Config:   flags&configFlag != 0,
			KeyFrame: flags&keyFrameFlag != 0,
			PTS:      flags & ptsMask,
			Raw:      raw,
		}) {
			return nil
		}
	}
}
