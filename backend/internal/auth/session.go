// Package auth holds the WorkOS session core: sealing the session cookie,
// verifying AuthKit access tokens, and refreshing them.
package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
)

// Session is the WorkOS token pair held in the sealed session cookie.
type Session struct {
	AccessToken  string `json:"accessToken"`
	RefreshToken string `json:"refreshToken"`
}

// sealAAD binds sealed values to this purpose and format version.
var sealAAD = []byte("blog-session-v1")

var errMalformedSeal = errors.New("malformed sealed session")

// Sealer encrypts and authenticates session values with AES-256-GCM.
// The sealed form is base64url(nonce || ciphertext), safe for a cookie value.
type Sealer struct {
	aead cipher.AEAD
}

// NewSealer returns a Sealer for a 32-byte key.
func NewSealer(key []byte) (*Sealer, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("session sealing key must be 32 bytes, got %d", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("aes cipher: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("gcm: %w", err)
	}
	return &Sealer{aead: aead}, nil
}

// Seal encrypts sess into an opaque, URL-safe string.
func (s *Sealer) Seal(sess Session) (string, error) {
	plain, err := json.Marshal(sess)
	if err != nil {
		return "", fmt.Errorf("marshal session: %w", err)
	}
	nonce := make([]byte, s.aead.NonceSize(), s.aead.NonceSize()+len(plain)+s.aead.Overhead())
	if _, err := rand.Read(nonce); err != nil {
		return "", fmt.Errorf("nonce: %w", err)
	}
	out := s.aead.Seal(nonce, nonce, plain, sealAAD)
	return base64.RawURLEncoding.EncodeToString(out), nil
}

// Open decrypts and authenticates a value produced by Seal.
func (s *Sealer) Open(value string) (Session, error) {
	raw, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		return Session{}, errMalformedSeal
	}
	ns := s.aead.NonceSize()
	if len(raw) < ns+s.aead.Overhead() {
		return Session{}, errMalformedSeal
	}
	plain, err := s.aead.Open(nil, raw[:ns], raw[ns:], sealAAD)
	if err != nil {
		return Session{}, errMalformedSeal
	}
	var sess Session
	if err := json.Unmarshal(plain, &sess); err != nil {
		return Session{}, errMalformedSeal
	}
	return sess, nil
}
