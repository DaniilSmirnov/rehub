package provider

import (
	"context"
	"io"
	"log/slog"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestEmulatorsRestart(t *testing.T) {
	var mu sync.Mutex
	var calls []string
	e := &Emulators{
		Binary: "emulator", AVDs: []string{"a", "b"}, ExtraArgs: []string{"-gpu", "off"},
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Command: func(ctx context.Context, name string, args ...string) *exec.Cmd {
			mu.Lock()
			calls = append(calls, name+" "+strings.Join(args, " "))
			mu.Unlock()
			return exec.CommandContext(ctx, "true")
		},
	}
	if got := strings.Join(e.Serials(), ","); got != "emulator-5554,emulator-5556" || !e.Owns("emulator-5556") || e.Owns("emulator-5558") {
		t.Fatal(got)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	e.Run(ctx)
	mu.Lock()
	defer mu.Unlock()
	if len(calls) != 4 {
		t.Fatalf("%d starts: %q", len(calls), calls)
	}
	want := "emulator -avd a -port 5554 -no-window -no-audio -no-boot-anim -read-only -no-snapshot-save -gpu off"
	found := false
	for _, c := range calls {
		found = found || c == want
	}
	if !found {
		t.Fatal(calls)
	}
	if err := (&Emulators{AVDs: make([]string, 66)}).Check(); err == nil {
		t.Fatal("66 emulators accepted")
	}
}
