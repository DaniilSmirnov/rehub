// Package zmq is the ROUTER/DEALER bus over libzmq (lib/util/zmqsocket.ts),
// with the CURVE keys every unit derives from ZMQ_SECRET (lib/util/zmqcurve.ts).
package zmq

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"

	"golang.org/x/crypto/curve25519"
)

// RFC 32 alphabet
const z85 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#"

// Z85 encodes data, whose length is a multiple of 4.
func Z85(data []byte) string {
	out := make([]byte, 0, len(data)*5/4)
	for i := 0; i+4 <= len(data); i += 4 {
		value := binary.BigEndian.Uint32(data[i:])
		var chunk [5]byte
		for j := 4; j >= 0; j-- {
			chunk[j] = z85[value%85]
			value /= 85
		}
		out = append(out, chunk[:]...)
	}
	return string(out)
}

// KeyPair is a CURVE key pair in Z85.
type KeyPair struct {
	Public string
	Secret string
}

// Keys are the server and client key pairs of a deployment.
type Keys struct {
	Server KeyPair
	Client KeyPair
}

// The HMAC label must stay as it is: every unit of a running deployment
// derives the same keys from it.
func deriveKeyPair(secret, role string) KeyPair {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("devicehub-zmq-curve-" + role))
	secretKey := mac.Sum(nil)
	publicKey, err := curve25519.X25519(secretKey, curve25519.Basepoint)
	if err != nil {
		panic(err)
	}
	return KeyPair{Public: Z85(publicKey), Secret: Z85(secretKey)}
}

// CurveKeys derives the keys of secret; nil when it is empty (no security).
func CurveKeys(secret string) *Keys {
	if secret == "" {
		return nil
	}
	return &Keys{Server: deriveKeyPair(secret, "server"), Client: deriveKeyPair(secret, "client")}
}
