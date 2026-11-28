package auth

import (
	"bytes"
	"encoding/base64"
	"strings"
	"testing"
)

var testKey = []byte("0123456789abcdef0123456789abcdef")

func TestNewSealer_RequiresA32ByteKey(t *testing.T) {
	for _, n := range []int{0, 16, 24, 31, 33} {
		if _, err := NewSealer(bytes.Repeat([]byte("k"), n)); err == nil {
			t.Fatalf("expected error for %d-byte key", n)
		}
	}
	if _, err := NewSealer(testKey); err != nil {
		t.Fatalf("32-byte key: %v", err)
	}
}

func TestSealer_RoundTripsAndUsesFreshNonces(t *testing.T) {
	s, _ := NewSealer(testKey)
	in := Session{AccessToken: "access.jwt.value", RefreshToken: "refresh-token"}
	a, err := s.Seal(in)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := s.Seal(in)
	if a == b {
		t.Fatal("two seals of the same session must differ (random nonce)")
	}
	if strings.Contains(a, "refresh-token") || strings.ContainsAny(a, ";, \"") {
		t.Fatalf("sealed value must be opaque and cookie-safe: %q", a)
	}
	out, err := s.Open(a)
	if err != nil {
		t.Fatal(err)
	}
	if out != in {
		t.Fatalf("round trip: got %+v", out)
	}
}

func TestSealer_RejectsTamperedForeignAndMalformed(t *testing.T) {
	s, _ := NewSealer(testKey)
	other, _ := NewSealer(bytes.Repeat([]byte("x"), 32))
	sealed, _ := s.Seal(Session{AccessToken: "a", RefreshToken: "r"})
	raw, _ := base64.RawURLEncoding.DecodeString(sealed)
	raw[len(raw)-1] ^= 0xff
	tampered := base64.RawURLEncoding.EncodeToString(raw)
	foreign, _ := other.Seal(Session{AccessToken: "a", RefreshToken: "r"})

	for name, v := range map[string]string{
		"empty":     "",
		"not b64":   "%%%",
		"too short": base64.RawURLEncoding.EncodeToString([]byte("short")),
		"tampered":  tampered,
		"foreign":   foreign,
	} {
		if _, err := s.Open(v); err == nil {
			t.Fatalf("%s: expected error", name)
		}
	}
}
