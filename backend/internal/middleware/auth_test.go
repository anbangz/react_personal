package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/auth/authtest"
)

type authFixture struct {
	jwks      *authtest.JWKS
	sealer    *auth.Sealer
	refresher *authtest.Refresher
	handler   http.Handler
	seen      *auth.Claims
}

func newAuthFixture(t *testing.T) *authFixture {
	t.Helper()
	j := authtest.NewJWKS(t)
	sealer, _ := auth.NewSealer(authtest.SealingKey())
	v, err := auth.NewJWKSVerifier(authtest.ClientID, authtest.Issuer, j.URL())
	if err != nil {
		t.Fatal(err)
	}
	ref := &authtest.Refresher{}
	sm, err := auth.NewSessionManager(auth.SessionManagerConfig{
		Sealer: sealer, Verifier: v, Refresher: ref, Users: authtest.NewUsers(), Admins: authtest.Admins(t), Secure: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	f := &authFixture{jwks: j, sealer: sealer, refresher: ref}
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c, ok := auth.ClaimsFromContext(r.Context()); ok {
			f.seen = &c
		}
		w.WriteHeader(http.StatusTeapot)
	})
	f.handler = AdminAuth(AdminAuthConfig{APIKey: "k", Sessions: sm, AllowedOrigin: "https://anbangz.me"})(next)
	return f
}

func (f *authFixture) cookie(t *testing.T, opts authtest.TokenOpts) *http.Cookie {
	v, err := f.sealer.Seal(auth.Session{AccessToken: f.jwks.Token(t, opts), RefreshToken: "r1"})
	if err != nil {
		t.Fatal(err)
	}
	return &http.Cookie{Name: auth.DefaultCookieName(true), Value: v}
}

func TestAdminAuth_SessionUnavailableIs503(t *testing.T) {
	f := newAuthFixture(t)
	f.refresher.Err = authtest.ErrProviderDown
	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.AddCookie(f.cookie(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)}))
	rec := httptest.NewRecorder()

	f.handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("a transient WorkOS failure must be 503, not a sign-out; got %d", rec.Code)
	}
	if got := strings.TrimSpace(rec.Body.String()); got != `{"error":"sign-in service temporarily unavailable"}` {
		t.Fatalf("unexpected body %s", got)
	}
	if len(rec.Result().Cookies()) != 0 {
		t.Fatal("the cookie must be left alone")
	}
}

func TestAdminAuth_RejectedRefreshIs401(t *testing.T) {
	f := newAuthFixture(t)
	f.refresher.Err = authtest.ErrRefreshFailed
	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.AddCookie(f.cookie(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)}))
	rec := httptest.NewRecorder()

	f.handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", rec.Code)
	}
}

func TestAdminAuth_CookieSessionPutsClaimsInContext(t *testing.T) {
	f := newAuthFixture(t)
	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.AddCookie(f.cookie(t, authtest.TokenOpts{Sub: "user_ctx"}))
	rec := httptest.NewRecorder()

	f.handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusTeapot || f.seen == nil || f.seen.Sub != "user_ctx" {
		t.Fatalf("code %d, claims %+v", rec.Code, f.seen)
	}
}

func TestAdminAuth_SafeMethodsWithCookieNeedNoOrigin(t *testing.T) {
	f := newAuthFixture(t)
	for _, m := range []string{http.MethodGet, http.MethodHead} {
		req := httptest.NewRequest(m, "/admin/posts", nil)
		req.AddCookie(f.cookie(t, authtest.TokenOpts{}))
		rec := httptest.NewRecorder()
		f.handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusTeapot {
			t.Fatalf("%s: expected pass-through, got %d", m, rec.Code)
		}
	}
}

func TestAdminAuth_ForbiddenOriginDoesNotRefresh(t *testing.T) {
	f := newAuthFixture(t)
	req := httptest.NewRequest(http.MethodPatch, "/admin/posts/x", nil)
	req.AddCookie(f.cookie(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)}))
	req.Header.Set("Origin", "https://evil.example")
	rec := httptest.NewRecorder()

	f.handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403, got %d", rec.Code)
	}
	if f.refresher.CallCount() != 0 || len(rec.Result().Cookies()) != 0 {
		t.Fatal("a cross-origin request must not trigger a refresh")
	}
}

func TestAdminAuth_APIKeyWinsOverCookie(t *testing.T) {
	f := newAuthFixture(t)
	req := httptest.NewRequest(http.MethodPost, "/admin/posts", nil)
	req.AddCookie(f.cookie(t, authtest.TokenOpts{}))
	req.Header.Set("X-API-Key", "wrong")
	rec := httptest.NewRecorder()

	f.handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("an invalid API key must be rejected even with a valid cookie, got %d", rec.Code)
	}
}

func TestAdminAuth_EmptyConfiguredAPIKeyNeverMatches(t *testing.T) {
	h := AdminAuth(AdminAuthConfig{})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))
	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.Header.Set("X-API-Key", "anything")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", rec.Code)
	}
}
