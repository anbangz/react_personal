package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/auth/authtest"
	"github.com/anbangz/react_personal/backend/internal/model"
	"github.com/anbangz/react_personal/backend/internal/service"
	"go.mongodb.org/mongo-driver/bson"
)

const (
	testAPIKey        = "test-api-key"
	testAllowedOrigin = "https://anbangz.me"
)

// sessionCookieName is the session cookie name with Secure cookies.
var sessionCookieName = auth.DefaultCookieName(true)

// memPostRepo is a minimal in-memory repository.PostRepository.
type memPostRepo struct{ posts []model.Post }

func (m *memPostRepo) FindPublished(ctx context.Context, page, limit int) ([]model.Post, int64, error) {
	var out []model.Post
	for _, p := range m.posts {
		if p.Published {
			out = append(out, p)
		}
	}
	return out, int64(len(out)), nil
}

func (m *memPostRepo) FindAll(ctx context.Context, page, limit int) ([]model.Post, int64, error) {
	return append([]model.Post{}, m.posts...), int64(len(m.posts)), nil
}

func (m *memPostRepo) FindBySlug(ctx context.Context, slug string, publishedOnly bool) (*model.Post, error) {
	for i := range m.posts {
		if m.posts[i].Slug == slug {
			if publishedOnly && !m.posts[i].Published {
				return nil, nil
			}
			p := m.posts[i]
			return &p, nil
		}
	}
	return nil, nil
}

func (m *memPostRepo) Create(ctx context.Context, post *model.Post) error {
	m.posts = append(m.posts, *post)
	return nil
}

func (m *memPostRepo) Update(ctx context.Context, slug string, update bson.M) error {
	for i := range m.posts {
		if m.posts[i].Slug == slug {
			if v, ok := update["title"]; ok {
				m.posts[i].Title = v.(string)
			}
			return nil
		}
	}
	return errNotFound(slug)
}

func (m *memPostRepo) Delete(ctx context.Context, slug string) error {
	for i := range m.posts {
		if m.posts[i].Slug == slug {
			m.posts = append(m.posts[:i], m.posts[i+1:]...)
			return nil
		}
	}
	return errNotFound(slug)
}

type notFoundErr string

func (e notFoundErr) Error() string { return "post not found: " + string(e) }
func errNotFound(slug string) error { return notFoundErr(slug) }

type adminEnv struct {
	router    http.Handler
	jwks      *authtest.JWKS
	sealer    *auth.Sealer
	refresher *authtest.Refresher
	users     *authtest.Users
	repo      *memPostRepo
}

func newAdminEnv(t *testing.T, withSessions bool) *adminEnv {
	t.Helper()
	jwks := authtest.NewJWKS(t)
	sealer, err := auth.NewSealer(authtest.SealingKey())
	if err != nil {
		t.Fatalf("NewSealer: %v", err)
	}
	refresher := &authtest.Refresher{}
	users := authtest.NewUsers()
	repo := &memPostRepo{posts: []model.Post{
		{Slug: "published-post", Title: "Published", Content: "hi", Published: true},
		{Slug: "draft-post", Title: "Draft", Content: "wip", Published: false},
	}}

	var sessions *auth.SessionManager
	if withSessions {
		verifier, err := auth.NewJWKSVerifier(authtest.ClientID, authtest.Issuer, jwks.URL())
		if err != nil {
			t.Fatalf("NewJWKSVerifier: %v", err)
		}
		sessions, err = auth.NewSessionManager(auth.SessionManagerConfig{
			Sealer:    sealer,
			Verifier:  verifier,
			Refresher: refresher,
			Users:     users,
			Admins:    authtest.Admins(t),
			Secure:    true,
		})
		if err != nil {
			t.Fatalf("NewSessionManager: %v", err)
		}
	}

	router := NewRouter(RouterConfig{
		PostHandler:   NewPostHandler(service.NewPostService(repo)),
		APIKey:        testAPIKey,
		AllowedOrigin: testAllowedOrigin,
		Sessions:      sessions,
	})
	return &adminEnv{router: router, jwks: jwks, sealer: sealer, refresher: refresher, users: users, repo: repo}
}

func (e *adminEnv) sealedCookie(t *testing.T, access, refresh string) *http.Cookie {
	t.Helper()
	v, err := e.sealer.Seal(auth.Session{AccessToken: access, RefreshToken: refresh})
	if err != nil {
		t.Fatalf("Seal: %v", err)
	}
	return &http.Cookie{Name: sessionCookieName, Value: v}
}

func (e *adminEnv) validCookie(t *testing.T) *http.Cookie {
	return e.sealedCookie(t, e.jwks.Token(t, authtest.TokenOpts{}), "refresh-1")
}

func (e *adminEnv) do(req *http.Request) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	e.router.ServeHTTP(rec, req)
	return rec
}

func errorBody(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var body model.ErrorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("expected JSON error body, got %q: %v", rec.Body.String(), err)
	}
	if body.Error == "" {
		t.Fatalf("expected non-empty error field, got %q", rec.Body.String())
	}
	return body.Error
}

func findSetCookie(rec *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, c := range rec.Result().Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

// R1
func TestAdminAuth_ValidSessionCookieReachesAdmin(t *testing.T) {
	env := newAdminEnv(t, true)
	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.AddCookie(env.validCookie(t))

	rec := env.do(req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var page model.PaginatedResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil || page.Total != 2 {
		t.Fatalf("expected both posts, got %s (err %v)", rec.Body.String(), err)
	}
	if env.refresher.CallCount() != 0 {
		t.Fatalf("valid token must not be refreshed")
	}
	if c := findSetCookie(rec, sessionCookieName); c != nil {
		t.Fatalf("valid session must not re-set the cookie, got %v", c)
	}
}

// R2
func TestAdminAuth_ExpiredTokenIsRefreshedAndCookieReset(t *testing.T) {
	env := newAdminEnv(t, true)
	expired := env.jwks.Token(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)})
	fresh := env.jwks.Token(t, authtest.TokenOpts{})
	env.refresher.Next = auth.Session{AccessToken: fresh, RefreshToken: "refresh-2"}

	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.AddCookie(env.sealedCookie(t, expired, "refresh-1"))
	rec := env.do(req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 after refresh, got %d: %s", rec.Code, rec.Body.String())
	}
	if len(env.refresher.Calls) != 1 || env.refresher.Calls[0] != "refresh-1" {
		t.Fatalf("expected one refresh with the cookie's refresh token, got %v", env.refresher.Calls)
	}
	c := findSetCookie(rec, sessionCookieName)
	if c == nil {
		t.Fatalf("expected the session cookie to be re-set")
	}
	if !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.Domain != "" {
		t.Fatalf("re-set cookie has wrong attributes: %+v", c)
	}
	got, err := env.sealer.Open(c.Value)
	if err != nil {
		t.Fatalf("re-set cookie does not open: %v", err)
	}
	if got.AccessToken != fresh || got.RefreshToken != "refresh-2" {
		t.Fatalf("re-set cookie holds the wrong session")
	}
}

// R2
func TestAdminAuth_RefreshFailureIs401(t *testing.T) {
	env := newAdminEnv(t, true)
	expired := env.jwks.Token(t, authtest.TokenOpts{Expiry: time.Now().Add(-time.Minute)})
	env.refresher.Err = authtest.ErrRefreshFailed

	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.AddCookie(env.sealedCookie(t, expired, "refresh-1"))
	rec := env.do(req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d: %s", rec.Code, rec.Body.String())
	}
	errorBody(t, rec)
}

// R3
func TestAdminAuth_InvalidCookiesAre401(t *testing.T) {
	env := newAdminEnv(t, true)
	otherKey := authtest.NewRSAKey(t)
	otherSealer, err := auth.NewSealer([]byte("ffffffffffffffffffffffffffffffff"))
	if err != nil {
		t.Fatal(err)
	}
	foreignSealed, _ := otherSealer.Seal(auth.Session{AccessToken: env.jwks.Token(t, authtest.TokenOpts{}), RefreshToken: "r"})
	valid := env.validCookie(t).Value
	tampered := []byte(valid)
	tampered[len(tampered)/2] ^= 0x01
	if tampered[len(tampered)/2] == valid[len(valid)/2] {
		t.Fatal("tamper did not change the cookie")
	}

	cases := map[string]*http.Cookie{
		"missing":       nil,
		"tampered":      {Name: sessionCookieName, Value: string(tampered)},
		"garbage":       {Name: sessionCookieName, Value: "not-a-sealed-value"},
		"foreign key":   {Name: sessionCookieName, Value: foreignSealed},
		"bad signature": env.sealedCookie(t, env.jwks.Token(t, authtest.TokenOpts{Key: otherKey}), "r"),
		"wrong issuer":  env.sealedCookie(t, env.jwks.Token(t, authtest.TokenOpts{Issuer: "https://evil.test"}), "r"),
		"wrong client":  env.sealedCookie(t, env.jwks.Token(t, authtest.TokenOpts{ClientID: "client_other"}), "r"),
	}
	for name, cookie := range cases {
		t.Run(name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
			if cookie != nil {
				req.AddCookie(cookie)
			}
			rec := env.do(req)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("expected 401, got %d: %s", rec.Code, rec.Body.String())
			}
			errorBody(t, rec)
		})
	}
	if env.refresher.CallCount() != 0 {
		t.Fatalf("invalid tokens must never be refreshed, got %d calls", env.refresher.CallCount())
	}
}

// R4
func TestAdminAuth_APIKeyBehavesAsBefore(t *testing.T) {
	for _, withSessions := range []bool{false, true} {
		env := newAdminEnv(t, withSessions)

		req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
		rec := env.do(req)
		if rec.Code != http.StatusUnauthorized || errorBody(t, rec) != "missing X-API-Key header" {
			t.Fatalf("sessions=%v missing key: got %d %s", withSessions, rec.Code, rec.Body.String())
		}

		req = httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
		req.Header.Set("X-API-Key", "wrong")
		rec = env.do(req)
		if rec.Code != http.StatusUnauthorized || errorBody(t, rec) != "invalid API key" {
			t.Fatalf("sessions=%v invalid key: got %d %s", withSessions, rec.Code, rec.Body.String())
		}

		req = httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
		req.Header.Set("X-API-Key", testAPIKey)
		rec = env.do(req)
		if rec.Code != http.StatusOK {
			t.Fatalf("sessions=%v valid key: got %d %s", withSessions, rec.Code, rec.Body.String())
		}
	}
}

// R4
func TestAdminAuth_NoSessionManagerIgnoresCookie(t *testing.T) {
	env := newAdminEnv(t, false)
	req := httptest.NewRequest(http.MethodGet, "/admin/posts", nil)
	req.AddCookie(env.validCookie(t))

	rec := env.do(req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 with cookie auth disabled, got %d: %s", rec.Code, rec.Body.String())
	}
}

// R5
func TestAdminAuth_CookieUnsafeMethodsRequireAllowedOrigin(t *testing.T) {
	env := newAdminEnv(t, true)
	type call struct{ method, path, body string }
	calls := []call{
		{http.MethodPost, "/admin/posts", `{"slug":"new-post","title":"New","content":"x"}`},
		{http.MethodPut, "/admin/posts/draft-post", `{"title":"Renamed"}`},
		{http.MethodDelete, "/admin/posts/published-post", ""},
	}
	for _, c := range calls {
		for _, origin := range []string{"", "https://evil.example", "https://anbangz.me.evil.example"} {
			req := httptest.NewRequest(c.method, c.path, strings.NewReader(c.body))
			req.AddCookie(env.validCookie(t))
			if origin != "" {
				req.Header.Set("Origin", origin)
			}
			rec := env.do(req)
			if rec.Code != http.StatusForbidden {
				t.Fatalf("%s %s origin=%q: expected 403, got %d: %s", c.method, c.path, origin, rec.Code, rec.Body.String())
			}
			errorBody(t, rec)
		}
	}
	if len(env.repo.posts) != 2 || env.repo.posts[1].Title != "Draft" {
		t.Fatalf("forbidden requests must not change data: %+v", env.repo.posts)
	}

	want := []int{http.StatusCreated, http.StatusOK, http.StatusNoContent}
	for i, c := range calls {
		req := httptest.NewRequest(c.method, c.path, strings.NewReader(c.body))
		req.AddCookie(env.validCookie(t))
		req.Header.Set("Origin", testAllowedOrigin)
		rec := env.do(req)
		if rec.Code != want[i] {
			t.Fatalf("%s %s with allowed origin: expected %d, got %d: %s", c.method, c.path, want[i], rec.Code, rec.Body.String())
		}
	}
}

// R5
func TestAdminAuth_APIKeyRequestsSkipOriginCheck(t *testing.T) {
	env := newAdminEnv(t, true)
	req := httptest.NewRequest(http.MethodPost, "/admin/posts", strings.NewReader(`{"slug":"curl-post","title":"Curl","content":"x"}`))
	req.Header.Set("X-API-Key", testAPIKey)
	req.Header.Set("Origin", "https://evil.example")

	rec := env.do(req)

	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for API key without allowed origin, got %d: %s", rec.Code, rec.Body.String())
	}
}

// R6
func TestAdminGetPostBySlug_ReturnsDraftsAnd404(t *testing.T) {
	env := newAdminEnv(t, true)

	req := httptest.NewRequest(http.MethodGet, "/admin/posts/draft-post", nil)
	req.AddCookie(env.validCookie(t))
	rec := env.do(req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for draft, got %d: %s", rec.Code, rec.Body.String())
	}
	var post model.Post
	if err := json.Unmarshal(rec.Body.Bytes(), &post); err != nil || post.Slug != "draft-post" || post.Published || post.Content != "wip" {
		t.Fatalf("expected the full draft post, got %s", rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodGet, "/admin/posts/no-such-post", nil)
	req.Header.Set("X-API-Key", testAPIKey)
	rec = env.do(req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d: %s", rec.Code, rec.Body.String())
	}
	errorBody(t, rec)

	req = httptest.NewRequest(http.MethodGet, "/admin/posts/draft-post", nil)
	rec = env.do(req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 unauthenticated, got %d", rec.Code)
	}
}

// R7
func TestCORS_AllowsCredentials(t *testing.T) {
	env := newAdminEnv(t, true)

	for _, req := range []*http.Request{
		httptest.NewRequest(http.MethodOptions, "/admin/posts", nil),
		httptest.NewRequest(http.MethodGet, "/posts", nil),
		httptest.NewRequest(http.MethodGet, "/admin/posts", nil),
	} {
		req.Header.Set("Origin", testAllowedOrigin)
		rec := env.do(req)
		h := rec.Header()
		if h.Get("Access-Control-Allow-Credentials") != "true" {
			t.Fatalf("%s %s: missing Allow-Credentials, headers %v", req.Method, req.URL.Path, h)
		}
		if h.Get("Access-Control-Allow-Origin") != testAllowedOrigin {
			t.Fatalf("%s %s: wrong Allow-Origin %q", req.Method, req.URL.Path, h.Get("Access-Control-Allow-Origin"))
		}
		if h.Get("Access-Control-Allow-Headers") != "Content-Type, X-API-Key" {
			t.Fatalf("%s %s: wrong Allow-Headers %q", req.Method, req.URL.Path, h.Get("Access-Control-Allow-Headers"))
		}
	}
}
