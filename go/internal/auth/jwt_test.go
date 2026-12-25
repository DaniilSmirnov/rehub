package auth

import (
	"testing"
	"time"
)

// Made by jws 3.2.2, as jwtutil.encode does: sign({header: {alg: 'HS256', exp: 4102444800000}, payload: {email: 'a@b.c'}, secret: 's'})
const nodeToken = "eyJhbGciOiJIUzI1NiIsImV4cCI6NDEwMjQ0NDgwMDAwMH0.eyJlbWFpbCI6ImFAYi5jIn0.HmaN-XDAquJnvCubfduS4Q6Qjj64sn4tuEjMdAQag7c"

func TestDecodeNodeToken(t *testing.T) {
	user, err := Decode(nodeToken, "s", time.UnixMilli(0))
	if err != nil {
		t.Fatal(err)
	}
	if user.Email != "a@b.c" || user.Watch != nil {
		t.Fatalf("unexpected user %+v", user)
	}
	if _, err := Decode(nodeToken, "other", time.UnixMilli(0)); err == nil {
		t.Fatal("wrong secret accepted")
	}
	if _, err := Decode(nodeToken, "s", time.UnixMilli(4102444800000)); err == nil {
		t.Fatal("expired token accepted")
	}
}

func TestSignRoundTrip(t *testing.T) {
	exp := time.Now().Add(time.Minute)
	serial := "emulator-5554"
	token, err := Sign(map[string]any{"email": "x@y.z", "watch": serial}, "secret", &exp)
	if err != nil {
		t.Fatal(err)
	}
	user, err := Decode(token, "secret", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if user.Email != "x@y.z" || user.Watch == nil || *user.Watch != serial {
		t.Fatalf("unexpected user %+v", user)
	}
	noExp, _ := Sign(map[string]any{"email": "x@y.z"}, "secret", nil)
	if _, err := Decode(noExp, "secret", time.Now().Add(1000*time.Hour)); err != nil {
		t.Fatal("token without expiry rejected")
	}
	for _, bad := range []string{"", "a.b", "a.b.c", token + "x"} {
		if _, err := Decode(bad, "secret", time.Now()); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}
