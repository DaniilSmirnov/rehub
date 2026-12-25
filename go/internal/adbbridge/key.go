package adbbridge

import (
	"crypto"
	"crypto/md5"
	"crypto/rsa"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"strings"
)

// PublicKey is an adb RSA public key: the struct adb sends (word count,
// n0inv, modulus, R², exponent, little endian) and the key it encodes.
type PublicKey struct {
	Key         *rsa.PublicKey
	Fingerprint string
	Comment     string
	// The struct as received; its base64 is the key's stored form
	Struct []byte
}

var keyFormat = regexp.MustCompile(`^((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)\x00?( .*|)\s*$`)

// ParsePublicKey reads a key as adb keeps it: base64 struct, a space and a comment.
func ParsePublicKey(text string) (*PublicKey, error) {
	m := keyFormat.FindStringSubmatch(text)
	if m == nil {
		return nil, errors.New("unrecognizable public key format")
	}
	raw, err := base64.StdEncoding.DecodeString(m[1])
	if err != nil {
		return nil, err
	}
	return readStruct(raw, strings.TrimSpace(m[2]))
}

func readStruct(raw []byte, comment string) (*PublicKey, error) {
	if len(raw) < 4 {
		return nil, errors.New("invalid public key")
	}
	size := int(binary.LittleEndian.Uint32(raw)) * 4
	if size <= 0 || len(raw) != 4+4+size+size+4 {
		return nil, errors.New("invalid public key")
	}
	n := make([]byte, size)
	copy(n, raw[8:8+size])
	for i, j := 0, len(n)-1; i < j; i, j = i+1, j-1 {
		n[i], n[j] = n[j], n[i]
	}
	e := binary.LittleEndian.Uint32(raw[8+2*size:])
	if e != 3 && e != 65537 {
		return nil, fmt.Errorf("invalid exponent %d, only 3 and 65537 are supported", e)
	}
	sum := md5.Sum(raw)
	parts := make([]string, len(sum))
	for i, b := range sum {
		parts[i] = fmt.Sprintf("%02x", b)
	}
	return &PublicKey{
		Key:         &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(e)},
		Fingerprint: strings.Join(parts, ":"),
		Comment:     comment,
		Struct:      raw,
	}, nil
}

// Verify checks a signature of the auth token: adb signs the token as if it
// were a SHA-1 digest (RSA_sign with NID_sha1).
func (k *PublicKey) Verify(token, signature []byte) bool {
	return rsa.VerifyPKCS1v15(k.Key, crypto.SHA1, token, signature) == nil
}

// Encode is the key as adb and the database keep it.
func (k *PublicKey) Encode() string {
	out := base64.StdEncoding.EncodeToString(k.Struct)
	if k.Comment != "" {
		out += " " + k.Comment
	}
	return out
}

// EncodeStruct builds the adb struct of an RSA key (for tests and clients).
func EncodeStruct(key *rsa.PublicKey) []byte {
	words := (key.N.BitLen() + 31) / 32
	size := words * 4
	out := make([]byte, 4+4+size+size+4)
	binary.LittleEndian.PutUint32(out, uint32(words))
	r32 := new(big.Int).Lsh(big.NewInt(1), 32)
	n0 := new(big.Int).Mod(key.N, r32)
	inv := new(big.Int).ModInverse(n0, r32)
	n0inv := new(big.Int).Sub(r32, inv)
	binary.LittleEndian.PutUint32(out[4:], uint32(n0inv.Uint64()))
	writeLE(out[8:8+size], key.N)
	rr := new(big.Int).Exp(big.NewInt(2), big.NewInt(int64(2*size*8)), key.N)
	writeLE(out[8+size:8+2*size], rr)
	binary.LittleEndian.PutUint32(out[8+2*size:], uint32(key.E))
	return out
}

func writeLE(dst []byte, v *big.Int) {
	b := v.Bytes()
	for i := 0; i < len(b) && i < len(dst); i++ {
		dst[i] = b[len(b)-1-i]
	}
}
