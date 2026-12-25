package agent

import (
	"bufio"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestSeqQueueOrderAndGaps(t *testing.T) {
	q := NewSeqQueue(100, 4)
	var got []int
	push := func(seq int) { q.Push(seq, func() { got = append(got, seq) }) }
	q.Start(98)
	push(0) // after 99, wrapping
	push(99)
	if fmt.Sprint(got) != "[99 0]" {
		t.Fatal(got)
	}
	// 1 never arrives: after 4 waiting the gap is skipped
	push(3)
	push(2)
	push(4)
	if len(got) != 2 {
		t.Fatal("delivered before the gap was given up", got)
	}
	// Like wire/seqqueue.ts, skipping a gap also spends one waiting slot
	push(5)
	if fmt.Sprint(got) != "[99 0 2 3 4]" {
		t.Fatal(got)
	}
	q.Stop()
	push(6)
	if len(got) != 5 {
		t.Fatal("delivered while stopped")
	}
}

func TestTouchBanner(t *testing.T) {
	b, err := ReadTouchBanner(bufio.NewReader(strings.NewReader("v 1\n^ 10 1079 2399 255\n$ 4321\n")))
	if err != nil || b.MaxX != 1079 || b.MaxY != 2399 || b.MaxPressure != 255 || b.PID != 4321 {
		t.Fatal(b, err)
	}
	if got := b.Command("d", TouchPoint{Contact: 1, X: 0.5, Y: 0.25}); got != "d 1 540 600 128\n" {
		t.Fatalf("%q", got)
	}
	if _, err := ReadTouchBanner(bufio.NewReader(strings.NewReader("x\n"))); err == nil {
		t.Fatal("bad banner accepted")
	}
}

func TestFailures(t *testing.T) {
	f := failures{limit: 3, window: 10 * time.Second}
	now := time.Now()
	for i := 0; i < 3; i++ {
		if f.add(now) {
			t.Fatal("limit hit early")
		}
	}
	if !f.add(now) {
		t.Fatal("limit not hit")
	}
	if f.add(now.Add(time.Minute)) {
		t.Fatal("old failures kept")
	}
}
