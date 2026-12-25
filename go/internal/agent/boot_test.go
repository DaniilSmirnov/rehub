package agent

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
)

func TestWaitBootComplete(t *testing.T) {
	server, err := adbtest.Start("boot")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	booted := "\n\n1\n"
	server.Shell = func(command string) (string, bool) {
		if !strings.Contains(command, "sys.boot_completed") {
			t.Errorf("unexpected command %q", command)
		}
		return booted, true
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	client := &adb.Client{Addr: server.Addr, Serial: "boot"}
	if err := WaitBootComplete(context.Background(), client, time.Second, log); err != nil {
		t.Fatal(err)
	}
	booted = "\n\n"
	if err := WaitBootComplete(context.Background(), client, time.Second, log); err == nil {
		t.Fatal("an unbooted device passed")
	}
}
