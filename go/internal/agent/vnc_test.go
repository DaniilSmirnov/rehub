package agent

import "testing"

func TestKeySym(t *testing.T) {
	for name, want := range map[string]uint32{"del": 0xff08, "ENTER": 0xff0d, "a": 'a', "é": 0xe9, "ж": 0x01000436, "meta_left": 0xffeb, "space": 0x20} {
		if got, ok := KeySym(name); !ok || got != want {
			t.Errorf("%s: %x", name, got)
		}
	}
	if _, ok := KeySym("nonsense"); ok {
		t.Error("unknown key mapped")
	}
	if CharKeySym('\n') != 0xff0d {
		t.Error("newline")
	}
}
