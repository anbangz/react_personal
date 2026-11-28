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
	users     *authtest.Users
	m         *auth.SessionManager
	name      string
}

func newManagerEnv(t *testing.T, cfg auth.SessionManagerConfig) *managerEnv {
	t.Helper()
	return newManagerEnvWithJWKS(t, authtest.NewJWKS(t), cfg)
}

func newManagerEnvWithJWKS(t *testing.T, j *authtest.JWKS, cfg auth.SessionManagerConfig) *managerEnv {
	t.Helper()
	sealer, _ := auth.NewSealer(authtest.SealingKey())
	ref := &authtest.Refresher{}
	users := authtest.NewUsers()
	cfg.Sealer = sealer
	cfg.Verifier = newVerifier(t, j)
	cfg.Refresher = ref
	cfg.Users = users
	cfg.Admins = authtest.Admins(t)
	m, err := auth.NewSessionManager(cfg)
	if err != nil {
		t.Fatalf("NewSessionManager: %v", err)
	}
	name := cfg.CookieName
	if name == "" {
		name = auth.DefaultCookieName(cfg.Secure)
	}
	return &managerEnv{jwks: j, sealer: sealer, refresher: ref, users: users, m: m, name: name}
}

func (e *managerEnv) expired(t *testing.T, o authtest.TokenOpts) string {
	t.Helper()
	o.Expiry = time.Now().Add(-time.Minute)
	return e.jwks.Token(t, o)
}

func (e *managerEnv) request(t *testing.T, access, refresh string) *http.Request {
	t.Helper()
	r := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	v, err := e.sealer.Seal(auth.Session{AccessToken: access, RefreshToken: refresh})
	if err != nil {
		t.Fatal(err)
	}
	r.AddCookie(&http.Cookie{Name: e.name, Value: v})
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
	u := authtest.NewUsers()
	a := authtest.Admins(t)
	for name, cfg := range map[string]auth.SessionManagerConfig{
		"no sealer":    {Verifier: v, Refresher: r, Users: u, Admins: a},
		"no verifier":  {Sealer: sealer, Refresher: r, Users: u, Admins: a},
		"no refresher": {Sealer: sealer, Verifier: v, Users: u, Admins: a},
		"no users":     {Sealer: sealer, Verifier: v, Refresher: r, Admins: a},
		"no admins":    {Sealer: sealer, Verifier: v, Refresher: r, Users: u},
	} {
		if _, err := auth.NewSessionManager(cfg); err == nil {
			t.Fatalf("%s: expected error", name)
		}
	}
}

func TestSessionManager_SetAndClearCookieAttributes(t *testing.T) {
	e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
	rec := httptest.NewRecorder()
	if err := e.m.SetCookie(rec, auth.Session{AccessToken: "a", RefreshToken: "r"}); err != nil {
		t.Fatal(err)
	}
	c := onlyCookie(t, rec)
	if c.Name != "__Host-blog_session" || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode ||
		c.Path != "/" || c.Domain != "" || c.MaxAge != int((30*24*time.Hour).Seconds()) {
		t.Fatalf("set cookie attributes: %+v", c)
	}
	if s, err := e.sealer.Open(c.Value); err != nil || s.RefreshToken != "r" {
		t.Fatalf("cookie value does not open to the session: %v", err)
	}

	rec = httptest.NewRecorder()
	e.m.ClearCookie(rec)
	c = onlyCookie(t, rec)
	if c.Name != "__Host-blog_session" || c.Value != "" || c.MaxAge >= 0 || !c.HttpOnly || !c.Secure ||
		c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.Domain != "" {
		t.Fatalf("clear cookie attributes: %+v", c)
	}
}

func TestSessionManager_InsecureDefaultCookieNameHasNoHostPrefix(t *testing.T) {
	e := newManagerEnv(t, auth.SessionManagerConfig{Secure: false})
	rec := httptest.NewRecorder()
	if err := e.m.SetCookie(rec, auth.Session{AccessToken: "a", RefreshToken: "r"}); err != nil {
		t.Fatal(err)
	}
	// Browsers reject __Host- cookies without Secure, so local http keeps the plain name.
	if c := onlyCookie(t, rec); c.Name != "blog_session" || c.Secure {
		t.Fatalf("cookie: %+v", c)
	}
	if auth.DefaultCookieName(true) != "__Host-blog_session" || auth.DefaultCookieName(false) != "blog_session" {
		t.Fatal("DefaultCookieName mismatch")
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
	if len(rec.Result().Cookies()) != 0 || e.refresher.CallCount() != 0 || e.users.CallCount() != 0 {
		t.Fatal("valid session must not refresh, look up the user, or re-set the cookie")
	}
	if !e.m.HasCookie(r) {
		t.Fatal("HasCookie should be true")
	}
}

func TestSessionManager_AuthenticateRefreshesExpiredSession(t *testing.T) {
	e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
	e.users.Users["user_V"] = auth.User{ID: "user_V", Email: "Admin@Example.com", EmailVerified: true}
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
	if len(e.users.Calls) != 1 || e.users.Calls[0] != "user_V" {
		t.Fatalf("refresh must re-check the admin by the new token's sub, got lookups %v", e.users.Calls)
	}
}

func TestSessionManager_RefreshRechecksAdminAllowlist(t *testing.T) {
	cases := map[string]func(u *authtest.Users){
		"no longer allowlisted": func(u *authtest.Users) {
			u.Users["user_01TEST"] = auth.User{ID: "user_01TEST", Email: "former@example.com", EmailVerified: true}
		},
		"email no longer verified": func(u *authtest.Users) {
			u.Users["user_01TEST"] = auth.User{ID: "user_01TEST", Email: authtest.AdminEmail, EmailVerified: false}
		},
		"email with unicode space": func(u *authtest.Users) {
			u.Users["user_01TEST"] = auth.User{ID: "user_01TEST", Email: authtest.AdminEmail + "\u00a0", EmailVerified: true}
		},
		"user deleted in WorkOS": func(u *authtest.Users) { delete(u.Users, "user_01TEST") },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
			mutate(e.users)
			e.refresher.Next = auth.Session{AccessToken: e.jwks.Token(t, authtest.TokenOpts{}), RefreshToken: "r2"}
			rec := httptest.NewRecorder()

			_, err := e.m.Authenticate(rec, e.request(t, e.expired(t, authtest.TokenOpts{}), "r1"))

			if !errors.Is(err, auth.ErrInvalidSession) || errors.Is(err, auth.ErrSessionUnavailable) {
				t.Fatalf("expected ErrInvalidSession, got %v", err)
			}
			if c := onlyCookie(t, rec); c.Name != e.name || c.Value != "" || c.MaxAge >= 0 {
				t.Fatalf("a non-admin session must be cleared, got %+v", c)
			}
		})
	}
}

func TestSessionManager_TransientFailuresAreUnavailable(t *testing.T) {
	t.Run("refresh fails transiently", func(t *testing.T) {
		e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
		e.refresher.Err = authtest.ErrProviderDown
		rec := httptest.NewRecorder()

		_, err := e.m.Authenticate(rec, e.request(t, e.expired(t, authtest.TokenOpts{}), "r1"))

		assertUnavailable(t, err)
		if len(rec.Result().Cookies()) != 0 {
			t.Fatal("a transient refresh failure must not touch the cookie")
		}
	})
	t.Run("JWKS down verifying the cookie", func(t *testing.T) {
		j := authtest.NewJWKS(t)
		j.SetDown(true)
		e := newManagerEnvWithJWKS(t, j, auth.SessionManagerConfig{Secure: true})
		rec := httptest.NewRecorder()

		_, err := e.m.Authenticate(rec, e.request(t, e.jwks.Token(t, authtest.TokenOpts{}), "r1"))

		assertUnavailable(t, err)
		if len(rec.Result().Cookies()) != 0 || e.refresher.CallCount() != 0 {
			t.Fatal("a JWKS outage must not refresh or touch the cookie")
		}
	})

	// After WorkOS rotated the refresh token, a transient failure keeps the
	// new refresh token (with the old, expired access token) so the next
	// request refreshes again and re-runs every check.
	keepsRotatedRefreshToken := func(t *testing.T, e *managerEnv, rec *httptest.ResponseRecorder, oldAccess string) {
		t.Helper()
		c := onlyCookie(t, rec)
		s, err := e.sealer.Open(c.Value)
		if err != nil || s.AccessToken != oldAccess || s.RefreshToken != "r2" {
			t.Fatalf("expected {old access, new refresh} in the cookie, got %+v (%v)", s, err)
		}
	}
	t.Run("user lookup fails transiently after refresh", func(t *testing.T) {
		e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
		e.users.Err = authtest.ErrProviderDown
		e.refresher.Next = auth.Session{AccessToken: e.jwks.Token(t, authtest.TokenOpts{}), RefreshToken: "r2"}
		old := e.expired(t, authtest.TokenOpts{})
		rec := httptest.NewRecorder()

		_, err := e.m.Authenticate(rec, e.request(t, old, "r1"))

		assertUnavailable(t, err)
		keepsRotatedRefreshToken(t, e, rec, old)
	})
	t.Run("JWKS down verifying the refreshed token", func(t *testing.T) {
		e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
		old := e.expired(t, authtest.TokenOpts{})
		// The old token's key is cached; the refreshed token uses a new key
		// that cannot be fetched while the JWKS is down.
		e.jwks.SetDown(true)
		e.refresher.Next = auth.Session{
			AccessToken:  e.jwks.Token(t, authtest.TokenOpts{Key: authtest.NewRSAKey(t), KeyID: "key-2"}),
			RefreshToken: "r2",
		}
		rec := httptest.NewRecorder()

		_, err := e.m.Authenticate(rec, e.request(t, old, "r1"))

		assertUnavailable(t, err)
		if e.users.CallCount() != 0 {
			t.Fatal("the user must not be looked up before the refreshed token verifies")
		}
		keepsRotatedRefreshToken(t, e, rec, old)
	})
}

func assertUnavailable(t *testing.T, err error) {
	t.Helper()
	if !errors.Is(err, auth.ErrSessionUnavailable) {
		t.Fatalf("expected ErrSessionUnavailable, got %v", err)
	}
	if errors.Is(err, auth.ErrInvalidSession) || errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("a transient failure must not look like a sign-out: %v", err)
	}
}

func TestSessionManager_SessionIDNeverRefreshes(t *testing.T) {
	e := newManagerEnv(t, auth.SessionManagerConfig{Secure: true})
	e.refresher.Next = auth.Session{AccessToken: e.jwks.Token(t, authtest.TokenOpts{SID: "sid_NEW"}), RefreshToken: "r2"}
	other := authtest.NewRSAKey(t)
	cases := map[string]struct {
		req  *http.Request
		want string
	}{
		"valid":     {e.request(t, e.jwks.Token(t, authtest.TokenOpts{SID: "sid_A"}), "r1"), "sid_A"},
		"expired":   {e.request(t, e.expired(t, authtest.TokenOpts{SID: "sid_OLD"}), "r1"), "sid_OLD"},
		"no cookie": {httptest.NewRequest(http.MethodPost, "/auth/logout", nil), ""},
		"forged":    {e.request(t, e.jwks.Token(t, authtest.TokenOpts{SID: "sid_X", Key: other}), "r1"), ""},
		"foreign":   {e.request(t, e.expired(t, authtest.TokenOpts{SID: "sid_Y", Issuer: "https://evil.test"}), "r1"), ""},
	}
	for name, tc := range cases {
		if got := e.m.SessionID(tc.req); got != tc.want {
			t.Errorf("%s: SessionID = %q, want %q", name, got, tc.want)
		}
	}
	if e.refresher.CallCount() != 0 {
		t.Fatalf("SessionID must never refresh, got %d calls", e.refresher.CallCount())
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
			r.AddCookie(&http.Cookie{Name: e.name, Value: ""})
			return r
		}, auth.ErrNoSession},
		{"undecryptable", func(e *managerEnv) *http.Request {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.AddCookie(&http.Cookie{Name: e.name, Value: "garbage"})
			return r
		}, auth.ErrInvalidSession},
		{"invalid token", func(e *managerEnv) *http.Request {
			return e.request(t, e.jwks.Token(t, authtest.TokenOpts{ClientID: "nope"}), "r1")
		}, auth.ErrInvalidSession},
		{"refresh rejected", func(e *managerEnv) *http.Request {
			e.refresher.Err = authtest.ErrRefreshFailed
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
