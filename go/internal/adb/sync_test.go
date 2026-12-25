package adb_test

import (
	"bytes"
	"context"
	"io"
	"testing"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
)

func TestPushAndStat(t *testing.T) {
	server, err := adbtest.Start("s1")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	client := &adb.Client{Addr: server.Addr, Serial: "s1"}
	ctx := context.Background()
	data := bytes.Repeat([]byte("x"), 200_000) // several DATA chunks
	if err := client.Push(ctx, bytes.NewReader(data), "/data/local/tmp/f", 0o755); err != nil {
		t.Fatal(err)
	}
	f, ok := server.File("/data/local/tmp/f")
	if !ok || !bytes.Equal(f.Data, data) || f.Mode != 0o755 {
		t.Fatalf("pushed %v %d %o", ok, len(f.Data), f.Mode)
	}
	st, err := client.Stat(ctx, "/data/local/tmp/f")
	if err != nil || st.Mode&0o100 == 0 || st.Size != 200_000 {
		t.Fatalf("stat %+v %v", st, err)
	}
	if st, _ := client.Stat(ctx, "/missing"); st.Mode != 0 {
		t.Fatal("missing file has a mode")
	}
}

func TestListAndPull(t *testing.T) {
	server, _ := adbtest.Start("s1")
	defer server.Close()
	server.Put("/sdcard/a.txt", []byte("hello"), 0o644)
	server.Put("/sdcard/sub/b.txt", []byte("x"), 0o644)
	client := &adb.Client{Addr: server.Addr, Serial: "s1"}
	entries, err := client.List(context.Background(), "/sdcard")
	if err != nil || len(entries) != 1 || entries[0].Name != "a.txt" || entries[0].Size != 5 {
		t.Fatalf("%+v %v", entries, err)
	}
	r, err := client.Pull(context.Background(), "/sdcard/a.txt")
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(r)
	if err != nil || string(data) != "hello" {
		t.Fatalf("%q %v", data, err)
	}
	r, _ = client.Pull(context.Background(), "/missing")
	if _, err := io.ReadAll(r); err == nil {
		t.Fatal("missing file pulled")
	}
}
