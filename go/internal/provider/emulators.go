package provider

import (
	"context"
	"fmt"
	"log/slog"
	"os/exec"
	"strconv"
	"sync"
	"syscall"
	"time"
)

// Console ports of the emulators: each takes two, the console and adb next to it.
const (
	FirstConsolePort = 5554
	LastConsolePort  = 5682
)

// BaseEmulatorArgs boot an emulator headless from its AVD's clean state each
// time, so that starting a used one again resets it.
var BaseEmulatorArgs = []string{"-no-window", "-no-audio", "-no-boot-anim", "-read-only", "-no-snapshot-save"}

const (
	minBackoff = time.Second
	maxBackoff = time.Minute
	// An emulator that ran this long is healthy: its next exit starts the backoff over
	stableRun = time.Minute
)

// EmulatorSerial is the adb serial of the emulator with this console port.
func EmulatorSerial(port int) string { return "emulator-" + strconv.Itoa(port) }

// Emulators keeps a set of Android emulators running (--emulator-avd). Each
// AVD has a fixed console port, so its serial stays the same across starts and
// the provider serves it like any other device. One that exits is started again.
type Emulators struct {
	Binary    string
	AVDs      []string
	ExtraArgs []string
	Log       *slog.Logger
	// Starts a process; exec.CommandContext in production
	Command func(ctx context.Context, name string, args ...string) *exec.Cmd
}

// Serials are the adb serials of the emulators, in the order of AVDs.
func (e *Emulators) Serials() []string {
	if e == nil {
		return nil
	}
	out := make([]string, len(e.AVDs))
	for i := range e.AVDs {
		out[i] = EmulatorSerial(FirstConsolePort + 2*i)
	}
	return out
}

// Owns tells whether serial is one of the emulators.
func (e *Emulators) Owns(serial string) bool {
	for _, s := range e.Serials() {
		if s == serial {
			return true
		}
	}
	return false
}

// Check refuses more emulators than there are console ports.
func (e *Emulators) Check() error {
	if last := FirstConsolePort + 2*(len(e.AVDs)-1); len(e.AVDs) > 0 && last > LastConsolePort {
		return fmt.Errorf("too many emulators: console ports end at %d", LastConsolePort)
	}
	return nil
}

// Run keeps every emulator running until ctx ends; ending ctx stops them.
func (e *Emulators) Run(ctx context.Context) {
	command := e.Command
	if command == nil {
		command = exec.CommandContext
	}
	var wg sync.WaitGroup
	for i, avd := range e.AVDs {
		port := FirstConsolePort + 2*i
		wg.Add(1)
		go func() {
			defer wg.Done()
			backoff := minBackoff
			for ctx.Err() == nil {
				args := append([]string{"-avd", avd, "-port", strconv.Itoa(port)}, BaseEmulatorArgs...)
				args = append(args, e.ExtraArgs...)
				e.Log.Info("starting emulator", "avd", avd, "serial", EmulatorSerial(port))
				started := time.Now()
				cmd := command(ctx, e.Binary, args...)
				cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
				cmd.WaitDelay = 10 * time.Second
				err := cmd.Run()
				if ctx.Err() != nil {
					return
				}
				if time.Since(started) >= stableRun {
					backoff = minBackoff
				}
				e.Log.Info("emulator exited, starting it again", "avd", avd, "err", err, "in", backoff)
				select {
				case <-ctx.Done():
					return
				case <-time.After(backoff):
				}
				backoff = min(2*backoff, maxBackoff)
			}
		}()
	}
	wg.Wait()
}
