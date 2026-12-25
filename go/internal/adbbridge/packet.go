// Package adbbridge serves a device to remote adb clients (`adb connect
// host:port`) the way adbkit's tcpusb server does: it speaks the adb
// transport protocol (CNXN, AUTH, OPEN, OKAY, WRTE, CLSE) to the client and
// relays every stream to the device through the local adb server. `reverse:`
// requests are answered here and tunnelled back through minirev, so that
// a reverse forward reaches the user's machine, never the provider's.
package adbbridge

import (
	"encoding/binary"
	"errors"
	"io"
)

// Packet commands.
const (
	ASync = 0x434e5953
	ACnxn = 0x4e584e43
	AOpen = 0x4e45504f
	AOkay = 0x59414b4f
	AClse = 0x45534c43
	AWrte = 0x45545257
	AAuth = 0x48545541
)

const headerSize = 24

// Packet is one adb transport message.
type Packet struct {
	Command, Arg0, Arg1 uint32
	Data                []byte
}

func checksum(data []byte) uint32 {
	var sum uint32
	for _, b := range data {
		sum += uint32(b)
	}
	return sum
}

// Assemble encodes a packet, byte for byte as adbkit's Packet.assemble.
func Assemble(command, arg0, arg1 uint32, data []byte) []byte {
	out := make([]byte, headerSize+len(data))
	binary.LittleEndian.PutUint32(out[0:], command)
	binary.LittleEndian.PutUint32(out[4:], arg0)
	binary.LittleEndian.PutUint32(out[8:], arg1)
	binary.LittleEndian.PutUint32(out[12:], uint32(len(data)))
	binary.LittleEndian.PutUint32(out[16:], checksum(data))
	binary.LittleEndian.PutUint32(out[20:], command^0xffffffff)
	copy(out[headerSize:], data)
	return out
}

var (
	ErrMagic    = errors.New("adb: magic value mismatch")
	ErrChecksum = errors.New("adb: checksum mismatch")
	ErrTooLarge = errors.New("adb: packet too large")
)

// ReadPacket reads one packet, checking its magic and (when set) checksum.
func ReadPacket(r io.Reader) (*Packet, error) {
	var header [headerSize]byte
	if _, err := io.ReadFull(r, header[:]); err != nil {
		return nil, err
	}
	p := &Packet{
		Command: binary.LittleEndian.Uint32(header[0:]),
		Arg0:    binary.LittleEndian.Uint32(header[4:]),
		Arg1:    binary.LittleEndian.Uint32(header[8:]),
	}
	length := binary.LittleEndian.Uint32(header[12:])
	check := binary.LittleEndian.Uint32(header[16:])
	if binary.LittleEndian.Uint32(header[20:]) != p.Command^0xffffffff {
		return nil, ErrMagic
	}
	if length > 1<<20 {
		return nil, ErrTooLarge
	}
	p.Data = make([]byte, length)
	if _, err := io.ReadFull(r, p.Data); err != nil {
		return nil, err
	}
	if check != 0 && check != checksum(p.Data) {
		return nil, ErrChecksum
	}
	return p, nil
}

func swap32(n uint32) uint32 {
	var b [4]byte
	binary.LittleEndian.PutUint32(b[:], n)
	return binary.BigEndian.Uint32(b[:])
}

// counter is adbkit's RollingCounter: ids from 2 up to max, then again from 2.
type counter struct{ now uint32 }

func (c *counter) next() uint32 {
	if c.now < 1 || c.now >= 0xffffffff {
		c.now = 1
	}
	c.now++
	return c.now
}
