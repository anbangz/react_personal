package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/anbangz/react_personal/backend/internal/logger"
)

// DefaultCookieName is the session cookie name when none is configured.
const DefaultCookieName = "blog_session"

// DefaultMaxAge is the session cookie lifetime when none is configured. The
// WorkOS refresh token's own lifetime still bounds the real session.
const DefaultMaxAge = 30 * 24 * time.Hour

var (
	// ErrNoSession means the request carries no session cookie.
	ErrNoSession = errors.New("no session cookie")
	// ErrInvalidSession means the cookie is present but cannot authenticate.
	ErrInvalidSession = errors.New("invalid session")
)

// SessionManagerConfig configures a SessionManager.
type SessionManagerConfig struct {
	Sealer     *Sealer
	Verifier   TokenVerifier
	Refresher  TokenRefresher
	CookieName string        // default DefaultCookieName
	Secure     bool          // false only for http://localhost development
	MaxAge     time.Duration // default DefaultMaxAge
}

// SessionManager reads, verifies, refreshes, sets, and clears the sealed
// session cookie. The cookie is HttpOnly, SameSite=Strict, host-only, Path=/.
type SessionManager struct {
	sealer    *Sealer
	verifier  TokenVerifier
	refresher TokenRefresher
	name      string
	secure    bool
	maxAge    time.Duration
}

// NewSessionManager validates cfg and applies defaults.
func NewSessionManager(cfg SessionManagerConfig) (*SessionManager, error) {
	if cfg.Sealer == nil || cfg.Verifier == nil || cfg.Refresher == nil {
		return nil, errors.New("session manager requires a sealer, verifier, and refresher")
	}
	if cfg.CookieName == "" {
		cfg.CookieName = DefaultCookieName
	}
	if cfg.MaxAge <= 0 {
		cfg.MaxAge = DefaultMaxAge
	}
	return &SessionManager{
		sealer:    cfg.Sealer,
		verifier:  cfg.Verifier,
		refresher: cfg.Refresher,
		name:      cfg.CookieName,
		secure:    cfg.Secure,
		maxAge:    cfg.MaxAge,
	}, nil
}

// CookieName is the configured session cookie name.
func (m *SessionManager) CookieName() string { return m.name }

// HasCookie reports whether the request carries a non-empty session cookie.
func (m *SessionManager) HasCookie(r *http.Request) bool {
	c, err := r.Cookie(m.name)
	return err == nil && c.Value != ""
}

// SetCookie seals sess into the session cookie on w.
func (m *SessionManager) SetCookie(w http.ResponseWriter, sess Session) error {
	value, err := m.sealer.Seal(sess)
	if err != nil {
		return err
	}
	http.SetCookie(w, m.cookie(value, int(m.maxAge/time.Second)))
	return nil
}

// ClearCookie expires the session cookie on w.
func (m *SessionManager) ClearCookie(w http.ResponseWriter) {
	http.SetCookie(w, m.cookie("", -1))
}

func (m *SessionManager) cookie(value string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name:     m.name,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteStrictMode,
	}
}

// Authenticate verifies the request's session cookie. When the access token
// has expired it refreshes the session, verifies the new access token, and
// re-sets the cookie on w. Errors wrap ErrNoSession or ErrInvalidSession; a
// failed authentication never writes a cookie, so a transient WorkOS or JWKS
// outage does not sign the admin out.
func (m *SessionManager) Authenticate(w http.ResponseWriter, r *http.Request) (Claims, error) {
	c, err := r.Cookie(m.name)
	if err != nil || c.Value == "" {
		return Claims{}, ErrNoSession
	}
	sess, err := m.sealer.Open(c.Value)
	if err != nil {
		return Claims{}, fmt.Errorf("%w: %v", ErrInvalidSession, err)
	}

	ctx := r.Context()
	claims, err := m.verifier.Verify(ctx, sess.AccessToken)
	if err == nil {
		return claims, nil
	}
	if !errors.Is(err, ErrTokenExpired) {
		return Claims{}, fmt.Errorf("%w: %v", ErrInvalidSession, err)
	}
	if sess.RefreshToken == "" {
		return Claims{}, fmt.Errorf("%w: expired with no refresh token", ErrInvalidSession)
	}

	next, err := m.refresher.Refresh(ctx, sess.RefreshToken)
	if err != nil {
		return Claims{}, fmt.Errorf("%w: refresh: %v", ErrInvalidSession, err)
	}
	claims, err = m.verifier.Verify(ctx, next.AccessToken)
	if err != nil {
		return Claims{}, fmt.Errorf("%w: refreshed token: %v", ErrInvalidSession, err)
	}
	if err := m.SetCookie(w, next); err != nil {
		return Claims{}, fmt.Errorf("%w: reseal: %v", ErrInvalidSession, err)
	}
	logger.Info(ctx, "session refreshed", "sub", claims.Sub)
	return claims, nil
}

type claimsKey struct{}

// WithClaims returns ctx carrying the authenticated session's claims.
func WithClaims(ctx context.Context, c Claims) context.Context {
	return context.WithValue(ctx, claimsKey{}, c)
}

// ClaimsFromContext returns the claims set by WithClaims, if any.
func ClaimsFromContext(ctx context.Context) (Claims, bool) {
	c, ok := ctx.Value(claimsKey{}).(Claims)
	return c, ok
}
