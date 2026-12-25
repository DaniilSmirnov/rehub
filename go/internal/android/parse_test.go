package android

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func scrcpyPacket(flags uint64, payload []byte) []byte {
	b := make([]byte, 12+len(payload))
	binary.BigEndian.PutUint64(b, flags)
	binary.BigEndian.PutUint32(b[8:], uint32(len(payload)))
	copy(b[12:], payload)
	return b
}

func sessionPacket(width, height uint32) []byte {
	b := make([]byte, 12)
	b[0] = 0x80
	binary.BigEndian.PutUint32(b[4:], width)
	binary.BigEndian.PutUint32(b[8:], height)
	return b
}

func TestReadStream(t *testing.T) {
	var stream bytes.Buffer
	binary.Write(&stream, binary.BigEndian, uint32(CodecH264))
	stream.Write(sessionPacket(1080, 1920))
	stream.Write(scrcpyPacket(configFlag, []byte{1, 2}))
	stream.Write(scrcpyPacket(keyFrameFlag|42, []byte{3, 4, 5}))
	stream.Write(scrcpyPacket(43, nil))

	var items []Item
	ReadStream(&stream, func(item Item) bool {
		items = append(items, item)
		return true
	})
	if len(items) != 5 {
		t.Fatalf("got %d items", len(items))
	}
	if items[0].Type != ItemCodec || items[0].Codec != CodecH264 {
		t.Fatalf("codec %+v", items[0])
	}
	if items[1].Type != ItemSession || items[1].Width != 1080 || items[1].Height != 1920 || len(items[1].Raw) != 12 {
		t.Fatalf("session %+v", items[1])
	}
	if !items[2].Config || items[2].KeyFrame || len(items[2].Raw) != 14 {
		t.Fatalf("config %+v", items[2])
	}
	if !items[3].KeyFrame || items[3].PTS != 42 || !bytes.Equal(items[3].Raw[12:], []byte{3, 4, 5}) {
		t.Fatalf("key frame %+v", items[3])
	}
	if items[4].KeyFrame || items[4].Config || items[4].PTS != 43 {
		t.Fatalf("delta %+v", items[4])
	}
}

type fakeRelayClient struct {
	sent     [][]byte
	buffered int64
}

func (f *fakeRelayClient) SendBinary(data []byte) <-chan error {
	f.sent = append(f.sent, data)
	ch := make(chan error, 1)
	ch <- nil
	return ch
}

func (f *fakeRelayClient) Buffered() int64 { return f.buffered }

func TestH264Relay(t *testing.T) {
	relay := NewH264Relay(100)
	session := Item{Type: ItemSession, Raw: []byte("S")}
	config := Item{Type: ItemPacket, Config: true, Raw: []byte("C")}
	key := Item{Type: ItemPacket, KeyFrame: true, Raw: []byte("K")}
	delta := Item{Type: ItemPacket, Raw: []byte("D")}

	early := &fakeRelayClient{}
	relay.Add("early", early)
	relay.Push(session)
	relay.Push(config)
	relay.Push(delta) // before any key frame: nobody can decode it
	relay.Push(key)
	relay.Push(delta)
	if got := join(early.sent); got != "SCKD" {
		t.Fatalf("early client got %q", got)
	}

	// A late client gets the session, the config and the current group
	late := &fakeRelayClient{}
	relay.Add("late", late)
	if got := join(late.sent); got != "SCKD" {
		t.Fatalf("late client got %q", got)
	}

	// A client that backs up skips until the next key frame
	early.buffered = 1000
	relay.Push(delta)
	early.buffered = 0
	relay.Push(delta)
	relay.Push(key)
	if got := join(early.sent); got != "SCKDK" {
		t.Fatalf("slow client got %q", got)
	}

	relay.Remove("late")
	relay.Reset()
	relay.Push(delta)
	if got := join(early.sent); got != "SCKDK" {
		t.Fatalf("after reset got %q", got)
	}
}

func join(parts [][]byte) string {
	return string(bytes.Join(parts, nil))
}

func TestMinicapBannerAndFrames(t *testing.T) {
	banner := []byte{1, 24}
	le := func(v uint32) {
		banner = binary.LittleEndian.AppendUint32(banner, v)
	}
	le(1234)
	le(1080)
	le(1920)
	le(540)
	le(960)
	banner = append(banner, 1, 2|4)
	var stream bytes.Buffer
	stream.Write(banner)
	stream.Write(binary.LittleEndian.AppendUint32(nil, 3))
	stream.Write([]byte{0xff, 0xd8, 0xff})

	b, err := ReadBanner(&stream)
	if err != nil {
		t.Fatal(err)
	}
	if b.PID != 1234 || b.RealWidth != 1080 || b.RealHeight != 1920 || b.VirtualWidth != 540 ||
		b.VirtualHeight != 960 || b.Orientation != 90 || b.Quirks.Dumb || !b.Quirks.AlwaysUpright || !b.Quirks.Tear || *b.Length != 24 {
		t.Fatalf("banner %+v", b)
	}
	frame, err := ReadFrame(&stream)
	if err != nil || !bytes.Equal(frame, []byte{0xff, 0xd8, 0xff}) {
		t.Fatalf("frame %v, %v", frame, err)
	}
}

func TestScrcpyBitRate(t *testing.T) {
	cases := map[[2]int]int{
		{8_000_000, 80}:  8_000_000,
		{8_000_000, 40}:  4_000_000,
		{8_000_000, 0}:   200_000,
		{8_000_000, 200}: 10_000_000,
		{1_000_000, 10}:  200_000,
	}
	for in, want := range cases {
		if got := ScrcpyBitRate(in[0], in[1]); got != want {
			t.Errorf("ScrcpyBitRate(%d, %d) = %d, want %d", in[0], in[1], got, want)
		}
	}
}

func TestFrameConfigString(t *testing.T) {
	f := frameConfig{realWidth: 1080, realHeight: 1920, virtualWidth: 540, virtualHeight: 960, rotation: 90}
	if f.String() != "1080x1920@540x960/90" {
		t.Fatal(f.String())
	}
}
