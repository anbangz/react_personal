// Package authtest provides a fake WorkOS JWKS server, token minting, and a
// fake refresher for tests of code that uses the auth package.
package authtest

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/golang-jwt/jwt/v5"
)

const (
	ClientID = "client_test_123"
	Issuer   = "https://issuer.test/user_management/client_test_123"
	KeyID    = "key-1"
)

// JWKS is an httptest server publishing one RSA public key.
type JWKS struct {
	Server *httptest.Server
	Key    *rsa.PrivateKey
}

// NewJWKS starts a JWKS server with a fresh RSA key; it is closed on cleanup.
func NewJWKS(t testing.TB) *JWKS {
	t.Helper()
	key := NewRSAKey(t)
	body, err := json.Marshal(map[string]any{
		"keys": []map[string]string{{
			"kty": "RSA",
			"kid": KeyID,
			"alg": "RS256",
			"use": "sig",
			"n":   base64.RawURLEncoding.EncodeToString(key.PublicKey.N.Bytes()),
			"e":   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.PublicKey.E)).Bytes()),
		}},
	})
	if err != nil {
		t.Fatalf("marshal jwks: %v", err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write(body)
	}))
	t.Cleanup(srv.Close)
	return &JWKS{Server: srv, Key: key}
}

// URL is the JWKS endpoint.
func (j *JWKS) URL() string { return j.Server.URL }

// NewRSAKey generates a 2048-bit RSA key.
func NewRSAKey(t testing.TB) *rsa.PrivateKey {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate rsa key: %v", err)
	}
	return key
}

// TokenOpts customizes a minted access token. Zero values mean "valid".
type TokenOpts struct {
	Sub      string
	SID      string
	Issuer   string
	ClientID string
	Expiry   time.Time
	Key      *rsa.PrivateKey // defaults to the JWKS key
	KeyID    string
}

// Token mints an RS256 access token shaped like a WorkOS AuthKit token.
func (j *JWKS) Token(t testing.TB, o TokenOpts) string {
	t.Helper()
	if o.Sub == "" {
		o.Sub = "user_01TEST"
	}
	if o.SID == "" {
		o.SID = "session_01TEST"
	}
	if o.Issuer == "" {
		o.Issuer = Issuer
	}
	if o.ClientID == "" {
		o.ClientID = ClientID
	}
	if o.Expiry.IsZero() {
		o.Expiry = time.Now().Add(5 * time.Minute)
	}
	if o.Key == nil {
		o.Key = j.Key
	}
	if o.KeyID == "" {
		o.KeyID = KeyID
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{
		"sub":       o.Sub,
		"sid":       o.SID,
		"iss":       o.Issuer,
		"client_id": o.ClientID,
		"exp":       o.Expiry.Unix(),
		"iat":       time.Now().Add(-time.Minute).Unix(),
	})
	tok.Header["kid"] = o.KeyID
	s, err := tok.SignedString(o.Key)
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	return s
}

// Refresher is a fake auth.TokenRefresher.
type Refresher struct {
	mu     sync.Mutex
	Next   auth.Session
	Err    error
	Calls  []string
	Before func()
}

var ErrRefreshFailed = errors.New("refresh failed")

// Refresh records the call and returns Next or Err.
func (f *Refresher) Refresh(ctx context.Context, refreshToken string) (auth.Session, error) {
	if f.Before != nil {
		f.Before()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Calls = append(f.Calls, refreshToken)
	if f.Err != nil {
		return auth.Session{}, f.Err
	}
	return f.Next, nil
}

// CallCount is safe for concurrent use.
func (f *Refresher) CallCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.Calls)
}

// SealingKey is a fixed 32-byte test key.
func SealingKey() []byte {
	return []byte("0123456789abcdef0123456789abcdef")
}
