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
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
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
	Server  *httptest.Server
	Key     *rsa.PrivateKey
	handler http.Handler
	down    atomic.Bool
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
	j := &JWKS{Key: key}
	j.handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if j.down.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(body)
	})
	j.Server = httptest.NewServer(j.handler)
	t.Cleanup(j.Server.Close)
	return j
}

// URL is the JWKS endpoint.
func (j *JWKS) URL() string { return j.Server.URL }

// Handler serves the JWKS document, e.g. from a fake WorkOS API server.
func (j *JWKS) Handler() http.Handler { return j.handler }

// SetDown makes the JWKS endpoint answer 503 (true) or serve keys (false).
func (j *JWKS) SetDown(down bool) { j.down.Store(down) }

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
	// NoClientID omits the client_id claim.
	NoClientID bool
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
	claims := jwt.MapClaims{
		"sub":       o.Sub,
		"sid":       o.SID,
		"iss":       o.Issuer,
		"client_id": o.ClientID,
		"exp":       o.Expiry.Unix(),
		"iat":       time.Now().Add(-time.Minute).Unix(),
	}
	if o.NoClientID {
		delete(claims, "client_id")
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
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

var (
	// ErrRefreshFailed is WorkOS rejecting the refresh token (e.g. invalid_grant).
	ErrRefreshFailed = fmt.Errorf("%w: invalid_grant", auth.ErrProviderRejected)
	// ErrProviderDown is a transient WorkOS failure (network error, 5xx).
	ErrProviderDown = errors.New("workos unreachable")
)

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

// AdminEmail is on the allowlist returned by Admins.
const AdminEmail = "admin@example.com"

// AdminUser is the verified admin whose ID is the default token subject.
func AdminUser() auth.User {
	return auth.User{ID: "user_01TEST", Email: AdminEmail, FirstName: "Ada", LastName: "Admin", EmailVerified: true}
}

// Admins is an allowlist holding AdminEmail plus any extra emails.
func Admins(t testing.TB, extra ...string) auth.Allowlist {
	t.Helper()
	a, err := auth.NewAllowlist(append([]string{AdminEmail}, extra...))
	if err != nil {
		t.Fatalf("NewAllowlist: %v", err)
	}
	return a
}

// Users is a fake auth.UserLookup.
type Users struct {
	mu    sync.Mutex
	Users map[string]auth.User
	Err   error
	Calls []string
}

// NewUsers returns a lookup that knows AdminUser.
func NewUsers() *Users {
	u := AdminUser()
	return &Users{Users: map[string]auth.User{u.ID: u}}
}

// GetUser records the call and returns the user, Err, or a rejection for an
// unknown id (as WorkOS answers 404).
func (f *Users) GetUser(ctx context.Context, userID string) (auth.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Calls = append(f.Calls, userID)
	if f.Err != nil {
		return auth.User{}, f.Err
	}
	u, ok := f.Users[userID]
	if !ok {
		return auth.User{}, fmt.Errorf("%w: user not found", auth.ErrProviderRejected)
	}
	return u, nil
}

// CallCount is safe for concurrent use.
func (f *Users) CallCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.Calls)
}

// SealingKey is a fixed 32-byte test key.
func SealingKey() []byte {
	return []byte("0123456789abcdef0123456789abcdef")
}
