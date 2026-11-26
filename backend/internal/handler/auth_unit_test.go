package handler

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/auth/authtest"
)

func TestIsSafeReturnTo(t *testing.T) {
	ok := []string{"/", "/admin", "/admin/edit/a-b?x=1#y", "/admin/preview/%2F"}
	bad := []string{"", "admin", "//evil.com", "/\\evil.com", "https://evil.com", "/a\tb", "/a\x7fb",
		"/" + strings.Repeat("a", maxReturnToLen)}
	for _, p := range ok {
		if !isSafeReturnTo(p) {
			t.Errorf("expected %q to be safe", p)
		}
	}
	for _, p := range bad {
		if isSafeReturnTo(p) {
			t.Errorf("expected %q to be rejected", p)
		}
	}
}

func TestAuthMe_ExpiredTokenRefreshesAndResetsCookie(t *testing.T) {
	env := newAuthEnv(t)
	env.refresher.Next = auth.Session{AccessToken: env.jwks.Token(t, authtest.TokenOpts{}), RefreshToken: "refresh-2"}
	req := httptest.NewRequest(http.MethodGet, "/auth/me", nil)
	req.AddCookie(env.sealedCookie(t, env.jwks.Token(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)}), "refresh-1"))

	rec := env.do(req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if c := findSetCookie(rec, auth.DefaultCookieName); c == nil || c.Value == "" {
		t.Fatalf("expected the refreshed session cookie")
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("expected Cache-Control: no-store")
	}
}

func TestAuthMe_UserLookupFailureIs502(t *testing.T) {
	env := newAuthEnv(t)
	env.provider.userErr = errors.New("workos down")
	req := httptest.NewRequest(http.MethodGet, "/auth/me", nil)
	req.AddCookie(env.validCookie(t))

	rec := env.do(req)

	if rec.Code != http.StatusBadGateway {
		t.Fatalf("expected 502, got %d", rec.Code)
	}
	errorBody(t, rec)
}

func TestAuthLogout_ExpiredSessionStillGetsLogoutURLWithoutLeakingRefreshedCookie(t *testing.T) {
	env := newAuthEnv(t)
	env.refresher.Next = auth.Session{AccessToken: env.jwks.Token(t, authtest.TokenOpts{SID: "session_NEW"}), RefreshToken: "refresh-2"}
	req := httptest.NewRequest(http.MethodPost, "/auth/logout", nil)
	req.AddCookie(env.sealedCookie(t, env.jwks.Token(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)}), "refresh-1"))

	rec := env.do(req)

	if !strings.Contains(rec.Body.String(), "session_NEW") {
		t.Fatalf("expected a logout URL for the session, got %s", rec.Body.String())
	}
	cs := rec.Result().Cookies()
	if len(cs) != 1 || cs[0].MaxAge >= 0 {
		t.Fatalf("expected only the clearing Set-Cookie, got %+v", cs)
	}
}

func TestAuthLogin_ProviderErrorIs500(t *testing.T) {
	h := NewAuthHandler(AuthHandlerConfig{Provider: failingURLProvider{&fakeProvider{}}, FrontendURL: testFrontendURL})
	rec := httptest.NewRecorder()
	h.Login(rec, httptest.NewRequest(http.MethodGet, "/auth/login", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500, got %d", rec.Code)
	}
	if findSetCookie(rec, stateCookieName) != nil {
		t.Fatalf("no state cookie expected on failure")
	}
}

type failingURLProvider struct{ *fakeProvider }

func (failingURLProvider) AuthorizationURL(string, string) (string, error) {
	return "", errors.New("boom")
}
