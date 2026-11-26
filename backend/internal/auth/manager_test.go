package auth_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/auth/authtest"
)

type managerEnv struct {
	jwks      *authtest.JWKS
	sealer    *auth.Sealer
	refresher *authtest.Refresher
	m         *auth.SessionManager
}

func newManagerEnv(t *testing.T, cfg auth.SessionManagerConfig) *managerEnv {
	t.Helper()
	j := authtest.NewJWKS(t)
	sealer, _ := auth.NewSealer(authtest.SealingKey())
	ref := &authtest.Refresher{}
	cfg.Sealer = sealer
	cfg.Verifier = newVerifier(t, j)
	cfg.Refresher = ref
	m, err := auth.NewSessionManager(cfg)
	if err != nil {
		t.Fatalf("NewSessionManager: %v", err)
	}
	return &managerEnv{jwks: j, sealer: sealer, refresher: ref, m: m}
}

func (e *managerEnv) request(t *testing.T, access, refresh string) *http.Request {
	t.Helper()
	r := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	v, err := e.sealer.Seal(auth.Session{AccessToken: access, RefreshToken: refresh})
	if err != nil {
		t.Fatal(err)
	}
	r.AddCookie(&http.Cookie{Name: e.m.CookieName(), Value: v})
	return r
}

func onlyCookie(t *testing.T, rec *httptest.ResponseRecorder) *http.Cookie {
	t.Helper()
	cs := rec.Result().Cookies()
	if len(cs) != 1 {
		t.Fatalf("expected exactly one Set-Cookie, got %d", len(cs))
	}
	return cs[0]
}

func TestNewSessionManager_RequiresDependencies(t *testing.T) {
	sealer, _ := auth.NewSealer(authtest.SealingKey())
	j := authtest.NewJWKS(t)
	v := newVerifier(t, j)
	r := &authtest.Refresher{}
	for name, cfg := range map[string]auth.SessionManagerConfig{
		"no sealer":    {Verifier: v, Refresher: r},
		"no verifier":  {Sealer: sealer, Refresher: r},
		"no refresher": {Sealer: sealer, Verifier: v},
	} {
		if _, err := auth.NewSessionManager(cfg); err == nil {
			t.Fatalf("%s: expected error", name)
		}
	}
}

func TestSessionManager_SetAndClearCookieAttributes(t *testing.T) {
	e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
	if e.m.CookieName() != auth.DefaultCookieName {
		t.Fatalf("default cookie name = %q", e.m.CookieName())
	}
	rec := httptest.NewRecorder()
	if err := e.m.SetCookie(rec, auth.Session{AccessToken: "a", RefreshToken: "r"}); err != nil {
		t.Fatal(err)
	}
	c := onlyCookie(t, rec)
	if c.Name != auth.DefaultCookieName || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteStrictMode ||
		c.Path != "/" || c.Domain != "" || c.MaxAge != int((30*24*time.Hour).Seconds()) {
		t.Fatalf("set cookie attributes: %+v", c)
	}
	if s, err := e.sealer.Open(c.Value); err != nil || s.RefreshToken != "r" {
		t.Fatalf("cookie value does not open to the session: %v", err)
	}

	rec = httptest.NewRecorder()
	e.m.ClearCookie(rec)
	c = onlyCookie(t, rec)
	if c.Name != auth.DefaultCookieName || c.Value != "" || c.MaxAge >= 0 || !c.HttpOnly || !c.Secure ||
		c.SameSite != http.SameSiteStrictMode || c.Path != "/" {
		t.Fatalf("clear cookie attributes: %+v", c)
	}
}

func TestSessionManager_CustomNameInsecureAndMaxAge(t *testing.T) {
	e := newManagerEnv(t, auth.SessionManagerConfig{CookieName: "dev_session", Secure: false, MaxAge: time.Hour})
	rec := httptest.NewRecorder()
	if err := e.m.SetCookie(rec, auth.Session{AccessToken: "a", RefreshToken: "r"}); err != nil {
		t.Fatal(err)
	}
	c := onlyCookie(t, rec)
	if c.Name != "dev_session" || c.Secure || c.MaxAge != 3600 {
		t.Fatalf("cookie: %+v", c)
	}
}

func TestSessionManager_AuthenticateValidSession(t *testing.T) {
	e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
	r := e.request(t, e.jwks.Token(t, authtest.TokenOpts{Sub: "user_V", SID: "sid_V"}), "r1")
	rec := httptest.NewRecorder()

	c, err := e.m.Authenticate(rec, r)

	if err != nil || c.Sub != "user_V" || c.SID != "sid_V" {
		t.Fatalf("Authenticate = %+v, %v", c, err)
	}
	if len(rec.Result().Cookies()) != 0 || e.refresher.CallCount() != 0 {
		t.Fatal("valid session must not refresh or re-set the cookie")
	}
	if !e.m.HasCookie(r) {
		t.Fatal("HasCookie should be true")
	}
}

func TestSessionManager_AuthenticateRefreshesExpiredSession(t *testing.T) {
	e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
	e.refresher.Next = auth.Session{AccessToken: e.jwks.Token(t, authtest.TokenOpts{Sub: "user_V", SID: "sid_2"}), RefreshToken: "r2"}
	r := e.request(t, e.jwks.Token(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)}), "r1")
	rec := httptest.NewRecorder()

	c, err := e.m.Authenticate(rec, r)

	if err != nil || c.SID != "sid_2" {
		t.Fatalf("Authenticate = %+v, %v", c, err)
	}
	s, err := e.sealer.Open(onlyCookie(t, rec).Value)
	if err != nil || s.RefreshToken != "r2" {
		t.Fatalf("re-set cookie: %+v %v", s, err)
	}
}

func TestSessionManager_AuthenticateFailures(t *testing.T) {
	expired := func(e *managerEnv) string {
		return e.jwks.Token(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)})
	}
	cases := []struct {
		name  string
		setup func(e *managerEnv) *http.Request
		want  error
	}{
		{"no cookie", func(e *managerEnv) *http.Request {
			return httptest.NewRequest(http.MethodGet, "/", nil)
		}, auth.ErrNoSession},
		{"empty cookie", func(e *managerEnv) *http.Request {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.AddCookie(&http.Cookie{Name: auth.DefaultCookieName, Value: ""})
			return r
		}, auth.ErrNoSession},
		{"undecryptable", func(e *managerEnv) *http.Request {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.AddCookie(&http.Cookie{Name: auth.DefaultCookieName, Value: "garbage"})
			return r
		}, auth.ErrInvalidSession},
		{"invalid token", func(e *managerEnv) *http.Request {
			return e.request(t, e.jwks.Token(t, authtest.TokenOpts{ClientID: "nope"}), "r1")
		}, auth.ErrInvalidSession},
		{"refresh error", func(e *managerEnv) *http.Request {
			e.refresher.Err = errors.New("workos down")
			return e.request(t, expired(e), "r1")
		}, auth.ErrInvalidSession},
		{"refresh returns expired token", func(e *managerEnv) *http.Request {
			e.refresher.Next = auth.Session{AccessToken: expired(e), RefreshToken: "r2"}
			return e.request(t, expired(e), "r1")
		}, auth.ErrInvalidSession},
		{"refresh returns foreign token", func(e *managerEnv) *http.Request {
			e.refresher.Next = auth.Session{AccessToken: e.jwks.Token(t, authtest.TokenOpts{Issuer: "x"}), RefreshToken: "r2"}
			return e.request(t, expired(e), "r1")
		}, auth.ErrInvalidSession},
		{"expired with no refresh token", func(e *managerEnv) *http.Request {
			return e.request(t, expired(e), "")
		}, auth.ErrInvalidSession},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
			rec := httptest.NewRecorder()
			_, err := e.m.Authenticate(rec, tc.setup(e))
			if !errors.Is(err, tc.want) {
				t.Fatalf("expected %v, got %v", tc.want, err)
			}
			if len(rec.Result().Cookies()) != 0 {
				t.Fatal("a failed authentication must not set or clear the cookie")
			}
		})
	}
}

func TestClaimsContext(t *testing.T) {
	if _, ok := auth.ClaimsFromContext(context.Background()); ok {
		t.Fatal("empty context has no claims")
	}
	ctx := auth.WithClaims(context.Background(), auth.Claims{Sub: "u"})
	if c, ok := auth.ClaimsFromContext(ctx); !ok || c.Sub != "u" {
		t.Fatalf("claims from context = %+v %v", c, ok)
	}
}
