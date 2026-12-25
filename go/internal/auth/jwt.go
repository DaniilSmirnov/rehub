// Package auth checks the screen tokens that lib/util/jwtutil.ts issues.
//
// The tokens are compact JWS signed with HS256 through the jws package. They
// differ from a plain JWT in one way that matters here: the expiry is a
// millisecond timestamp in the protected header ("exp"), not a claim in the
// payload.
package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// User is the part of a token payload the screen stream reads.
type User struct {
	Email string `json:"email"`
	// Set on a watch token: the serial of the one device it may watch
	Watch *string `json:"watch,omitempty"`
}

var ErrInvalid = errors.New("invalid token")

type header struct {
	Alg string   `json:"alg"`
	Exp *float64 `json:"exp,omitempty"`
}

// Decode verifies token with secret and returns its payload, the way
// jwtutil.decode does: a bad signature or an expired token is ErrInvalid.
func Decode(token, secret string, now time.Time) (*User, error) {
	if token == "" || secret == "" {
		return nil, ErrInvalid
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, ErrInvalid
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(parts[0] + "." + parts[1]))
	sig, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(parts[2], "="))
	if err != nil || !hmac.Equal(sig, mac.Sum(nil)) {
		return nil, ErrInvalid
	}
	var h header
	if err := decodePart(parts[0], &h); err != nil || h.Alg != "HS256" {
		return nil, ErrInvalid
	}
	if h.Exp != nil && *h.Exp != 0 && *h.Exp <= float64(now.UnixMilli()) {
		return nil, ErrInvalid
	}
	var user User
	if err := decodePart(parts[1], &user); err != nil {
		return nil, ErrInvalid
	}
	return &user, nil
}

func decodePart(part string, into any) error {
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(part, "="))
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, into)
}

// Sign makes a token the way jwtutil.encode does. Only tests and tools use it.
func Sign(payload any, secret string, exp *time.Time) (string, error) {
	h := map[string]any{"alg": "HS256"}
	if exp != nil {
		h["exp"] = exp.UnixMilli()
	}
	hb, err := json.Marshal(h)
	if err != nil {
		return "", err
	}
	pb, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	input := base64.RawURLEncoding.EncodeToString(hb) + "." + base64.RawURLEncoding.EncodeToString(pb)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(input))
	return input + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}
