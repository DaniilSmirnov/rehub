package zmq

import (
	"bytes"
	"testing"
	"time"

	zmq4 "github.com/pebbe/zmq4"
)

func TestCurveKeysMatchNode(t *testing.T) {
	// From lib/util/zmqcurve.ts curveKeys('s3cret')
	keys := CurveKeys("s3cret")
	want := Keys{
		Server: KeyPair{Public: "H-QRMJaH5eAS$.fK3st%XwCKnzY4oZ=fPLYXL2By", Secret: "9.&7<T:vp]2wF=j!hVTDl-.9(7C@3(i02?<F4sje"},
		Client: KeyPair{Public: "dy.M!m>4SzxN($/WA2l-z=V*}w%/x=oc1qIrwW=[", Secret: "R?ejaJ@xgLCf>S8br}N^pH&QJ86m3l?me+7l#<[U"},
	}
	if *keys != want {
		t.Fatalf("got %+v", keys)
	}
	if CurveKeys("") != nil {
		t.Fatal("keys without a secret")
	}
}

func TestCheckEndpoint(t *testing.T) {
	if err := CheckEndpoint("tcp://127.0.0.1:7160", false); err != nil {
		t.Fatal(err)
	}
	if err := CheckEndpoint("tcp://processor:7160", false); err == nil {
		t.Fatal("insecure remote endpoint accepted")
	}
	if err := CheckEndpoint("tcp://processor:7160", true); err != nil {
		t.Fatal(err)
	}
}

func TestDealerOverCurve(t *testing.T) {
	keys := CurveKeys("s3cret")
	router, _ := zmq4.NewSocket(zmq4.ROUTER)
	defer router.Close()
	router.SetLinger(0)
	router.SetCurveServer(1)
	router.SetCurveSecretkey(keys.Server.Secret)
	router.SetRcvtimeo(5 * time.Second)
	if err := router.Bind("tcp://127.0.0.1:*"); err != nil {
		t.Fatal(err)
	}
	endpoint, _ := router.GetLastEndpoint()

	dealer, err := NewDealer(DealerOptions{RoutingID: "p\x00s", ProbeRouter: true, Keys: keys})
	if err != nil {
		t.Fatal(err)
	}
	if err := dealer.Connect(endpoint); err != nil {
		t.Fatal(err)
	}
	go dealer.Run()
	defer dealer.Close()

	// The probe arrives first: the identity and an empty frame
	probe, err := router.RecvMessageBytes(0)
	if err != nil || string(probe[0]) != "p\x00s" {
		t.Fatalf("probe %q, %v", probe, err)
	}
	dealer.Send([][]byte{[]byte("E"), []byte("hello")})
	got, err := router.RecvMessageBytes(0)
	if err != nil || len(got) != 3 || string(got[1]) != "E" || string(got[2]) != "hello" {
		t.Fatalf("got %q, %v", got, err)
	}
	router.SendMessage("p\x00s", "D", "p", "s", []byte{1, 2})
	select {
	case frames := <-dealer.Frames:
		if len(frames) != 4 || !bytes.Equal(frames[3], []byte{1, 2}) {
			t.Fatalf("dealer got %q", frames)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("nothing received")
	}
}
