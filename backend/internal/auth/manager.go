package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/anbangz/react_personal/backend/internal/logger"
)

// Session cookie names. With Secure cookies the __Host- prefix makes the
// browser enforce Secure, Path=/ and no Domain; browsers reject that prefix
// without Secure, so local http development uses the plain name.
const (
	SecureCookieName   = "__Host-blog_session"
	InsecureCookieName = "blog_session"
)

// DefaultCookieName is the session cookie name when none is configured.
func DefaultCookieName(secure bool) string {
	if secure {
		return SecureCookieName
	}
	return InsecureCookieName
}

// sessionSameSite is the session cookie's SameSite mode. Lax lets the cookie
// ride top-level navigations back from WorkOS; cross-site unsafe requests are
// refused by the Origin check (middleware.AdminAuth, AuthHandler.Logout).
const sessionSameSite = http.SameSiteLaxMode

// DefaultMaxAge is the session cookie lifetime when none is configured. The
// WorkOS refresh token's own lifetime still bounds the real session.
const DefaultMaxAge = 30 * 24 * time.Hour

var (
	// ErrNoSession means the request carries no session cookie.
	ErrNoSession = errors.New("no session cookie")
	// ErrInvalidSession means the cookie is present but cannot authenticate
	// (the user must sign in again).
	ErrInvalidSession = errors.New("invalid session")
	// ErrSessionUnavailable means the session could not be checked because
	// WorkOS or its JWKS is temporarily unreachable; the session may still be
	// good, so it is not signed out.
	ErrSessionUnavailable = errors.New("session temporarily unavailable")
)

// SessionManagerConfig configures a SessionManager.
type SessionManagerConfig struct {
	Sealer    *Sealer
	Verifier  TokenVerifier
	Refresher TokenRefresher
	// Users and Admins re-check, on every refresh, that the user still has a
	// verified allowlisted email.
	Users      UserLookup
	Admins     Allowlist
	CookieName string        // default DefaultCookieName(Secure)
	Secure     bool          // false only for http://localhost development
	MaxAge     time.Duration // default DefaultMaxAge
}

// SessionManager reads, verifies, refreshes, sets, and clears the sealed
// session cookie. The cookie is HttpOnly, SameSite=sessionSameSite,
// host-only, Path=/.
type SessionManager struct {
	sealer    *Sealer
	verifier  TokenVerifier
	refresher TokenRefresher
	users     UserLookup
	admins    Allowlist
	name      string
	secure    bool
	maxAge    time.Duration
}

// NewSessionManager validates cfg and applies defaults.
func NewSessionManager(cfg SessionManagerConfig) (*SessionManager, error) {
	if cfg.Sealer == nil || cfg.Verifier == nil || cfg.Refresher == nil || cfg.Users == nil {
		return nil, errors.New("session manager requires a sealer, verifier, refresher, and user lookup")
	}
	if cfg.Admins.empty() {
		return nil, errors.New("session manager requires a non-empty admin allowlist")
	}
	if cfg.CookieName == "" {
		cfg.CookieName = DefaultCookieName(cfg.Secure)
	}
	if cfg.MaxAge <= 0 {
		cfg.MaxAge = DefaultMaxAge
	}
	return &SessionManager{
		sealer:    cfg.Sealer,
		verifier:  cfg.Verifier,
		refresher: cfg.Refresher,
		users:     cfg.Users,
		admins:    cfg.Admins,
		name:      cfg.CookieName,
		secure:    cfg.Secure,
		maxAge:    cfg.MaxAge,
	}, nil
}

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
		SameSite: sessionSameSite,
	}
}

func (m *SessionManager) open(r *http.Request) (Session, error) {
	c, err := r.Cookie(m.name)
	if err != nil || c.Value == "" {
		return Session{}, ErrNoSession
	}
	sess, err := m.sealer.Open(c.Value)
	if err != nil {
		return Session{}, fmt.Errorf("%w: %v", ErrInvalidSession, err)
	}
	return sess, nil
}

// SessionID returns the WorkOS session id (sid) of the request's session, or
// "" when there is none. An expired but genuine access token still yields its
// sid; it never refreshes.
func (m *SessionManager) SessionID(r *http.Request) string {
	sess, err := m.open(r)
	if err != nil {
		return ""
	}
	claims, err := m.verifier.Verify(r.Context(), sess.AccessToken)
	if err != nil && !errors.Is(err, ErrTokenExpired) {
		return ""
	}
	return claims.SID
}

// Authenticate verifies the request's session cookie. When the access token
// has expired it refreshes the session, verifies the new access token,
// re-checks that the user is still an allowlisted admin, and re-sets the
// cookie on w. Errors wrap one of:
//
//   - ErrNoSession: no cookie.
//   - ErrInvalidSession: sign in again. The cookie is cleared only when the
//     user is no longer an admin; otherwise it is left alone.
//   - ErrSessionUnavailable: WorkOS or the JWKS is temporarily unreachable.
//     If WorkOS already rotated the refresh token, the cookie keeps the new
//     refresh token (with the old, expired access token) so the next request
//     refreshes and re-runs every check; otherwise it is left alone.
func (m *SessionManager) Authenticate(w http.ResponseWriter, r *http.Request) (Claims, error) {
	sess, err := m.open(r)
	if err != nil {
		return Claims{}, err
	}

	ctx := r.Context()
	claims, err := m.verifier.Verify(ctx, sess.AccessToken)
	switch {
	case err == nil:
		return claims, nil
	case errors.Is(err, ErrJWKSUnavailable):
		return Claims{}, fmt.Errorf("%w: %v", ErrSessionUnavailable, err)
	case !errors.Is(err, ErrTokenExpired):
		return Claims{}, fmt.Errorf("%w: %v", ErrInvalidSession, err)
	}
	if sess.RefreshToken == "" {
		return Claims{}, fmt.Errorf("%w: expired with no refresh token", ErrInvalidSession)
	}

	next, err := m.refresher.Refresh(ctx, sess.RefreshToken)
	if err != nil {
		if errors.Is(err, ErrProviderRejected) {
			return Claims{}, fmt.Errorf("%w: refresh: %v", ErrInvalidSession, err)
		}
		return Claims{}, fmt.Errorf("%w: refresh: %v", ErrSessionUnavailable, err)
	}
	// From here WorkOS has rotated the refresh token: on a transient failure
	// keep the new one so the session survives the outage.
	unavailable := func(stage string, err error) (Claims, error) {
		_ = m.SetCookie(w, Session{AccessToken: sess.AccessToken, RefreshToken: next.RefreshToken})
		return Claims{}, fmt.Errorf("%w: %s: %v", ErrSessionUnavailable, stage, err)
	}

	claims, err = m.verifier.Verify(ctx, next.AccessToken)
	if errors.Is(err, ErrJWKSUnavailable) {
		return unavailable("refreshed token", err)
	}
	if err != nil {
		return Claims{}, fmt.Errorf("%w: refreshed token: %v", ErrInvalidSession, err)
	}

	user, err := m.users.GetUser(ctx, claims.Sub)
	if err != nil && !errors.Is(err, ErrProviderRejected) {
		return unavailable("load user", err)
	}
	if err != nil || !m.admins.Allows(user) {
		m.ClearCookie(w)
		logger.Warn(ctx, "session ended: no longer an admin", "sub", claims.Sub)
		return Claims{}, fmt.Errorf("%w: user is not an admin", ErrInvalidSession)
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
