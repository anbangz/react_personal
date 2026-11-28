package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/auth/authtest"
	"github.com/anbangz/react_personal/backend/internal/service"
)

const (
	testFrontendURL  = "https://anbangz.me"
	testRedirectURI  = "https://api.anbangz.me/auth/callback"
	testAuthorizeURL = "https://workos.test/user_management/authorize"
)

// fakeProvider is an in-memory IdentityProvider.
type fakeProvider struct {
	mu          sync.Mutex
	codeResults map[string]auth.AuthResult
	codeErr     error
	users       map[string]auth.User
	userErr     error
	codes       []string
	logoutSIDs  []string
}

func (f *fakeProvider) AuthorizationURL(redirectURI, state string) (string, error) {
	q := url.Values{}
	q.Set("provider", "authkit")
	q.Set("redirect_uri", redirectURI)
	q.Set("state", state)
	q.Set("client_id", authtest.ClientID)
	q.Set("response_type", "code")
	return testAuthorizeURL + "?" + q.Encode(), nil
}

func (f *fakeProvider) AuthenticateWithCode(ctx context.Context, code string) (auth.AuthResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.codes = append(f.codes, code)
	if f.codeErr != nil {
		return auth.AuthResult{}, f.codeErr
	}
	res, ok := f.codeResults[code]
	if !ok {
		return auth.AuthResult{}, errors.New("invalid code")
	}
	return res, nil
}

func (f *fakeProvider) GetUser(ctx context.Context, userID string) (auth.User, error) {
	if f.userErr != nil {
		return auth.User{}, f.userErr
	}
	u, ok := f.users[userID]
	if !ok {
		return auth.User{}, errors.New("user not found")
	}
	return u, nil
}

func (f *fakeProvider) LogoutURL(sessionID, returnTo string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.logoutSIDs = append(f.logoutSIDs, sessionID)
	return "https://workos.test/user_management/sessions/logout?session_id=" + url.QueryEscape(sessionID) +
		"&return_to=" + url.QueryEscape(returnTo), nil
}

type authEnv struct {
	*adminEnv
	provider *fakeProvider
}

var adminUser = auth.User{
	ID: "user_01TEST", Email: "Anbang@Example.com", FirstName: "Anbang", LastName: "Zhang", EmailVerified: true,
}

func newAuthEnv(t *testing.T) *authEnv {
	t.Helper()
	base := newAdminEnv(t, true)
	provider := &fakeProvider{
		codeResults: map[string]auth.AuthResult{},
		users:       map[string]auth.User{adminUser.ID: adminUser},
	}
	admins, err := auth.NewAllowlist([]string{"anbang@example.com", "other-admin@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	sessions := sessionsFromRouterEnv(t, base, provider, admins)
	ah := NewAuthHandler(AuthHandlerConfig{
		Provider:      provider,
		Sessions:      sessions,
		RedirectURI:   testRedirectURI,
		FrontendURL:   testFrontendURL,
		AllowedOrigin: testAllowedOrigin,
		Admins:        admins,
		SecureCookies: true,
	})
	base.router = NewRouter(RouterConfig{
		PostHandler:   NewPostHandler(service.NewPostService(base.repo)),
		APIKey:        testAPIKey,
		AllowedOrigin: testAllowedOrigin,
		Sessions:      sessions,
		AuthHandler:   ah,
	})
	return &authEnv{adminEnv: base, provider: provider}
}

// sessionsFromRouterEnv builds a SessionManager over the env's JWKS, sealer,
// and refresher (the same wiring newAdminEnv uses) with the given users.
func sessionsFromRouterEnv(t *testing.T, e *adminEnv, users auth.UserLookup, admins auth.Allowlist) *auth.SessionManager {
	t.Helper()
	verifier, err := auth.NewJWKSVerifier(authtest.ClientID, authtest.Issuer, e.jwks.URL())
	if err != nil {
		t.Fatalf("NewJWKSVerifier: %v", err)
	}
	m, err := auth.NewSessionManager(auth.SessionManagerConfig{
		Sealer: e.sealer, Verifier: verifier, Refresher: e.refresher, Users: users, Admins: admins, Secure: true,
	})
	if err != nil {
		t.Fatalf("NewSessionManager: %v", err)
	}
	return m
}

// login runs GET /auth/login and returns the response, the state cookie, and
// the state the provider URL carries.
func (e *authEnv) login(t *testing.T, returnTo string) (*httptest.ResponseRecorder, *http.Cookie, string) {
	t.Helper()
	target := "/auth/login"
	if returnTo != "" {
		target += "?returnTo=" + url.QueryEscape(returnTo)
	}
	rec := e.do(httptest.NewRequest(http.MethodGet, target, nil))
	sc := findSetCookie(rec, stateCookieName)
	loc, _ := url.Parse(rec.Header().Get("Location"))
	state := ""
	if loc != nil {
		state = loc.Query().Get("state")
	}
	return rec, sc, state
}

func (e *authEnv) callback(t *testing.T, query string, stateCookie *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/auth/callback?"+query, nil)
	if stateCookie != nil {
		req.AddCookie(&http.Cookie{Name: stateCookie.Name, Value: stateCookie.Value})
	}
	return e.do(req)
}

func assertRedirect(t *testing.T, rec *httptest.ResponseRecorder, want string) {
	t.Helper()
	if rec.Code != http.StatusFound {
		t.Fatalf("expected 302, got %d: %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Location"); got != want {
		t.Fatalf("expected redirect to %q, got %q", want, got)
	}
}

func assertNoSession(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if c := findSetCookie(rec, sessionCookieName); c != nil && c.Value != "" {
		t.Fatalf("expected no session cookie, got %+v", c)
	}
}

func assertStateCleared(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	c := findSetCookie(rec, stateCookieName)
	if c == nil || c.MaxAge >= 0 || c.Value != "" {
		t.Fatalf("expected the state cookie to be cleared, got %+v", c)
	}
}

// R1
func TestAuthLogin_RedirectsToWorkOSWithStateCookie(t *testing.T) {
	env := newAuthEnv(t)
	rec, sc, state := env.login(t, "/admin/edit/my-post")

	if rec.Code != http.StatusFound {
		t.Fatalf("expected 302, got %d: %s", rec.Code, rec.Body.String())
	}
	loc, err := url.Parse(rec.Header().Get("Location"))
	if err != nil || !strings.HasPrefix(loc.String(), testAuthorizeURL+"?") {
		t.Fatalf("expected the WorkOS authorization URL, got %q", rec.Header().Get("Location"))
	}
	q := loc.Query()
	if q.Get("provider") != "authkit" || q.Get("redirect_uri") != testRedirectURI {
		t.Fatalf("wrong provider or redirect_uri: %v", q)
	}
	if len(state) < 32 {
		t.Fatalf("expected a long random state, got %q", state)
	}
	if sc == nil || sc.Value == "" {
		t.Fatalf("expected a state cookie")
	}
	if !sc.HttpOnly || !sc.Secure || sc.SameSite != http.SameSiteLaxMode || sc.MaxAge != 600 || sc.Domain != "" {
		t.Fatalf("state cookie has wrong attributes: %+v", sc)
	}

	_, _, state2 := env.login(t, "")
	if state2 == state {
		t.Fatalf("state must be random per login")
	}

	// The cookie round-trips through the callback with the requested returnTo.
	env.provider.codeResults["code-ok"] = auth.AuthResult{User: adminUser, Session: auth.Session{AccessToken: "a", RefreshToken: "r"}}
	cb := env.callback(t, "code=code-ok&state="+url.QueryEscape(state), sc)
	assertRedirect(t, cb, testFrontendURL+"/admin/edit/my-post")
}

// R1
func TestAuthLogin_UnsafeReturnToFallsBackToAdmin(t *testing.T) {
	cases := []string{"https://evil.com/x", "//evil.com", "/\\evil.com", "admin", "/admin\r\nX: y"}
	for _, rt := range cases {
		t.Run(rt, func(t *testing.T) {
			env := newAuthEnv(t)
			env.provider.codeResults["c"] = auth.AuthResult{User: adminUser, Session: auth.Session{AccessToken: "a", RefreshToken: "r"}}
			rec, sc, state := env.login(t, rt)
			if rec.Code != http.StatusFound || sc == nil {
				t.Fatalf("login should still redirect with a state cookie, got %d", rec.Code)
			}
			cb := env.callback(t, "code=c&state="+url.QueryEscape(state), sc)
			assertRedirect(t, cb, testFrontendURL+"/admin")
		})
	}
}

// R2
func TestAuthCallback_MissingOrMismatchedStateIsAuthFailed(t *testing.T) {
	cases := map[string]func(env *authEnv, sc *http.Cookie, state string) *httptest.ResponseRecorder{
		"no state cookie": func(env *authEnv, sc *http.Cookie, state string) *httptest.ResponseRecorder {
			return env.callback(t, "code=c&state="+url.QueryEscape(state), nil)
		},
		"mismatched state": func(env *authEnv, sc *http.Cookie, state string) *httptest.ResponseRecorder {
			return env.callback(t, "code=c&state=not-the-state", sc)
		},
		"missing state param": func(env *authEnv, sc *http.Cookie, state string) *httptest.ResponseRecorder {
			return env.callback(t, "code=c", sc)
		},
		"garbage state cookie": func(env *authEnv, sc *http.Cookie, state string) *httptest.ResponseRecorder {
			return env.callback(t, "code=c&state="+url.QueryEscape(state), &http.Cookie{Name: stateCookieName, Value: "%%%"})
		},
	}
	for name, run := range cases {
		t.Run(name, func(t *testing.T) {
			env := newAuthEnv(t)
			env.provider.codeResults["c"] = auth.AuthResult{User: adminUser, Session: auth.Session{AccessToken: "a", RefreshToken: "r"}}
			_, sc, state := env.login(t, "/admin")
			rec := run(env, sc, state)
			assertRedirect(t, rec, testFrontendURL+"/admin?error=auth_failed")
			assertNoSession(t, rec)
			if len(env.provider.codes) != 0 {
				t.Fatalf("code must not be exchanged without a matching state")
			}
		})
	}
}

// R3
func TestAuthCallback_AllowlistedVerifiedUserGetsSession(t *testing.T) {
	env := newAuthEnv(t)
	access := env.jwks.Token(t, authtest.TokenOpts{})
	env.provider.codeResults["code-ok"] = auth.AuthResult{
		User:    adminUser, // mixed-case email; allowlist entry is lower-case
		Session: auth.Session{AccessToken: access, RefreshToken: "refresh-1"},
	}
	_, sc, state := env.login(t, "/admin/new")

	rec := env.callback(t, "code=code-ok&state="+url.QueryEscape(state), sc)

	assertRedirect(t, rec, testFrontendURL+"/admin/new")
	assertStateCleared(t, rec)
	c := findSetCookie(rec, sessionCookieName)
	if c == nil {
		t.Fatalf("expected a session cookie")
	}
	if !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.Domain != "" {
		t.Fatalf("session cookie has wrong attributes: %+v", c)
	}
	got, err := env.sealer.Open(c.Value)
	if err != nil || got.AccessToken != access || got.RefreshToken != "refresh-1" {
		t.Fatalf("session cookie holds the wrong session (err %v)", err)
	}

	// The new cookie authenticates /admin.
	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.AddCookie(&http.Cookie{Name: c.Name, Value: c.Value})
	if adm := env.do(req); adm.Code != http.StatusOK {
		t.Fatalf("expected the new session to reach /admin, got %d", adm.Code)
	}
}

// R3
func TestAuthCallback_OtherUsersAreForbidden(t *testing.T) {
	cases := map[string]auth.User{
		"not allowlisted": {ID: "user_02", Email: "stranger@example.com", EmailVerified: true},
		"unverified":      {ID: "user_03", Email: "anbang@example.com", EmailVerified: false},
		"empty email":     {ID: "user_04", Email: "", EmailVerified: true},
		"padded email":    {ID: "user_05", Email: " anbang@example.com", EmailVerified: true},
		"unicode space":   {ID: "user_06", Email: "anbang@example.com\u00a0", EmailVerified: true},
		"non-ascii":       {ID: "user_07", Email: "anbang@exampl\u0435.com", EmailVerified: true}, // Cyrillic e
	}
	for name, user := range cases {
		t.Run(name, func(t *testing.T) {
			env := newAuthEnv(t)
			env.provider.codeResults["c"] = auth.AuthResult{User: user, Session: auth.Session{AccessToken: "a", RefreshToken: "r"}}
			_, sc, state := env.login(t, "/admin/new")
			rec := env.callback(t, "code=c&state="+url.QueryEscape(state), sc)
			assertRedirect(t, rec, testFrontendURL+"/admin?error=forbidden")
			assertNoSession(t, rec)
			assertStateCleared(t, rec)
		})
	}
}

// R4
func TestAuthMe_ReturnsSignedInUser(t *testing.T) {
	env := newAuthEnv(t)
	req := httptest.NewRequest(http.MethodGet, "/auth/me", nil)
	req.AddCookie(env.validCookie(t))

	rec := env.do(req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("bad JSON: %v", err)
	}
	want := map[string]string{"id": "user_01TEST", "email": "Anbang@Example.com", "firstName": "Anbang", "lastName": "Zhang"}
	for k, v := range want {
		if body[k] != v {
			t.Fatalf("expected %s=%q, got %q (body %s)", k, v, body[k], rec.Body.String())
		}
	}
	if len(body) != len(want) {
		t.Fatalf("unexpected fields in %s", rec.Body.String())
	}
}

// R4
func TestAuthMe_WithoutValidSessionIs401(t *testing.T) {
	env := newAuthEnv(t)
	cases := map[string]func(*http.Request){
		"no cookie":       func(r *http.Request) {},
		"tampered cookie": func(r *http.Request) { r.AddCookie(&http.Cookie{Name: sessionCookieName, Value: "garbage"}) },
		"api key only":    func(r *http.Request) { r.Header.Set("X-API-Key", testAPIKey) },
		"expired, refresh fails": func(r *http.Request) {
			env.refresher.Err = authtest.ErrRefreshFailed
			r.AddCookie(env.sealedCookie(t, env.jwks.Token(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)}), "r"))
		},
	}
	for name, setup := range cases {
		t.Run(name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/auth/me", nil)
			setup(req)
			rec := env.do(req)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("expected 401, got %d: %s", rec.Code, rec.Body.String())
			}
			errorBody(t, rec)
		})
	}
}

// R4
func TestAuthLogout_ClearsCookieAndReturnsLogoutURL(t *testing.T) {
	env := newAuthEnv(t)
	req := httptest.NewRequest(http.MethodPost, "/auth/logout", nil)
	req.Header.Set("Origin", testAllowedOrigin)
	req.AddCookie(env.sealedCookie(t, env.jwks.Token(t, authtest.TokenOpts{SID: "session_ABC"}), "r"))

	rec := env.do(req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("bad JSON: %v", err)
	}
	u, err := url.Parse(body["logoutUrl"])
	if err != nil || u.Query().Get("session_id") != "session_ABC" {
		t.Fatalf("expected the WorkOS logout URL for the session's sid, got %q", body["logoutUrl"])
	}
	if u.Query().Get("return_to") != testFrontendURL {
		t.Fatalf("expected return_to = frontend home, got %q", u.Query().Get("return_to"))
	}
	c := findSetCookie(rec, sessionCookieName)
	if c == nil || c.MaxAge >= 0 || c.Value != "" {
		t.Fatalf("expected the session cookie to be cleared, got %+v", c)
	}
	if n := len(rec.Result().Cookies()); n != 1 {
		t.Fatalf("expected exactly one Set-Cookie (the clear), got %d", n)
	}
}

// R4
func TestAuthLogout_WithoutSessionReturnsEmptyURL(t *testing.T) {
	env := newAuthEnv(t)
	req := httptest.NewRequest(http.MethodPost, "/auth/logout", nil)
	req.Header.Set("Origin", testAllowedOrigin)
	rec := env.do(req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if strings.TrimSpace(rec.Body.String()) != `{"logoutUrl":""}` {
		t.Fatalf("expected empty logoutUrl, got %s", rec.Body.String())
	}
	if c := findSetCookie(rec, sessionCookieName); c == nil || c.MaxAge >= 0 {
		t.Fatalf("expected the session cookie to be cleared, got %+v", c)
	}
}

func TestAuthLogout_RequiresAllowedOrigin(t *testing.T) {
	for _, origin := range []string{"", "https://evil.example", "https://anbangz.me.evil.example", "null"} {
		t.Run(origin, func(t *testing.T) {
			env := newAuthEnv(t)
			req := httptest.NewRequest(http.MethodPost, "/auth/logout", nil)
			if origin != "" {
				req.Header.Set("Origin", origin)
			}
			req.AddCookie(env.validCookie(t))

			rec := env.do(req)

			if rec.Code != http.StatusForbidden {
				t.Fatalf("expected 403, got %d: %s", rec.Code, rec.Body.String())
			}
			errorBody(t, rec)
			if len(rec.Result().Cookies()) != 0 || len(env.provider.logoutSIDs) != 0 {
				t.Fatal("a cross-origin logout must not touch the cookie or build a logout URL")
			}
		})
	}
}

func TestAuthMe_SessionUnavailableIs503(t *testing.T) {
	env := newAuthEnv(t)
	env.refresher.Err = authtest.ErrProviderDown
	req := httptest.NewRequest(http.MethodGet, "/auth/me", nil)
	req.AddCookie(env.sealedCookie(t, env.jwks.Token(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)}), "r"))

	rec := env.do(req)

	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503, got %d: %s", rec.Code, rec.Body.String())
	}
	if msg := errorBody(t, rec); msg != "sign-in service temporarily unavailable" {
		t.Fatalf("unexpected error %q", msg)
	}
	if len(rec.Result().Cookies()) != 0 {
		t.Fatal("the cookie must be left alone")
	}
}

// R5, R6
func TestRouter_AuthDisabled_AuthRoutes503AndAPIKeyStillWorks(t *testing.T) {
	env := newAdminEnv(t, false) // no Sessions, no AuthHandler
	for _, rt := range []struct{ method, path string }{
		{http.MethodGet, "/auth/login"},
		{http.MethodGet, "/auth/callback?code=c&state=s"},
		{http.MethodGet, "/auth/me"},
		{http.MethodPost, "/auth/logout"},
	} {
		rec := env.do(httptest.NewRequest(rt.method, rt.path, nil))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("%s %s: expected 503, got %d", rt.method, rt.path, rec.Code)
		}
		if msg := errorBody(t, rec); !strings.Contains(msg, "not configured") {
			t.Fatalf("%s %s: unclear error %q", rt.method, rt.path, msg)
		}
	}
	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.Header.Set("X-API-Key", testAPIKey)
	if rec := env.do(req); rec.Code != http.StatusOK {
		t.Fatalf("API key must still work, got %d", rec.Code)
	}
}

// R6
func TestAuthCallback_ExchangeFailureOrProviderErrorIsAuthFailed(t *testing.T) {
	t.Run("exchange fails", func(t *testing.T) {
		env := newAuthEnv(t)
		env.provider.codeErr = errors.New("invalid_grant")
		_, sc, state := env.login(t, "/admin")
		rec := env.callback(t, "code=bad&state="+url.QueryEscape(state), sc)
		assertRedirect(t, rec, testFrontendURL+"/admin?error=auth_failed")
		assertNoSession(t, rec)
		assertStateCleared(t, rec)
	})
	t.Run("provider error param", func(t *testing.T) {
		env := newAuthEnv(t)
		_, sc, state := env.login(t, "/admin")
		rec := env.callback(t, "error=access_denied&state="+url.QueryEscape(state), sc)
		assertRedirect(t, rec, testFrontendURL+"/admin?error=auth_failed")
		assertNoSession(t, rec)
		if len(env.provider.codes) != 0 {
			t.Fatalf("no code exchange expected")
		}
	})
}
