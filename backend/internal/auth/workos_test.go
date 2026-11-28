package auth_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/anbangz/react_personal/backend/internal/auth"
)

// fakeWorkOSAPI records the last request body and answers the user-management
// endpoints the adapter calls.
type fakeWorkOSAPI struct {
	srv      *httptest.Server
	lastBody map[string]any
	status   int
}

func newFakeWorkOSAPI(t *testing.T) *fakeWorkOSAPI {
	t.Helper()
	f := &fakeWorkOSAPI{status: http.StatusOK}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if f.status != http.StatusOK {
			w.WriteHeader(f.status)
			w.Write([]byte(`{"error":"invalid_grant","error_description":"bad"}`))
			return
		}
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/user_management/authenticate":
			f.lastBody = map[string]any{}
			json.NewDecoder(r.Body).Decode(&f.lastBody)
			if f.lastBody["grant_type"] == "refresh_token" {
				w.Write([]byte(`{"access_token":"access-2","refresh_token":"refresh-2"}`))
				return
			}
			w.Write([]byte(`{"user":{"id":"user_1","email":"me@example.com","first_name":"A","last_name":"Z","email_verified":true},
				"access_token":"access-1","refresh_token":"refresh-1"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/user_management/users/user_1":
			if r.Header.Get("Authorization") != "Bearer sk_test" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			w.Write([]byte(`{"id":"user_1","email":"me@example.com","first_name":"A","last_name":"Z","email_verified":false}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func newWorkOSClient(t *testing.T, endpoint string) *auth.WorkOSClient {
	t.Helper()
	c, err := auth.NewWorkOSClient(auth.WorkOSConfig{APIKey: "sk_test", ClientID: "client_1", Endpoint: endpoint})
	if err != nil {
		t.Fatalf("NewWorkOSClient: %v", err)
	}
	return c
}

func TestNewWorkOSClient_RequiresKeyAndClientID(t *testing.T) {
	if _, err := auth.NewWorkOSClient(auth.WorkOSConfig{ClientID: "c"}); err == nil {
		t.Fatal("expected error without api key")
	}
	if _, err := auth.NewWorkOSClient(auth.WorkOSConfig{APIKey: "k"}); err == nil {
		t.Fatal("expected error without client id")
	}
}

func TestWorkOSClient_AuthorizationURL(t *testing.T) {
	c := newWorkOSClient(t, "")
	raw, err := c.AuthorizationURL("https://api.anbangz.me/auth/callback", "st4te")
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(raw)
	q := u.Query()
	if u.Host != "api.workos.com" || u.Path != "/user_management/authorize" {
		t.Fatalf("unexpected URL %q", raw)
	}
	if q.Get("provider") != "authkit" || q.Get("client_id") != "client_1" || q.Get("state") != "st4te" ||
		q.Get("redirect_uri") != "https://api.anbangz.me/auth/callback" || q.Get("response_type") != "code" {
		t.Fatalf("unexpected query %v", q)
	}
}

func TestWorkOSClient_AuthenticateWithCode(t *testing.T) {
	f := newFakeWorkOSAPI(t)
	c := newWorkOSClient(t, f.srv.URL)
	res, err := c.AuthenticateWithCode(context.Background(), "code-1")
	if err != nil {
		t.Fatal(err)
	}
	want := auth.AuthResult{
		User:    auth.User{ID: "user_1", Email: "me@example.com", FirstName: "A", LastName: "Z", EmailVerified: true},
		Session: auth.Session{AccessToken: "access-1", RefreshToken: "refresh-1"},
	}
	if res != want {
		t.Fatalf("got %+v, want %+v", res, want)
	}
	if f.lastBody["code"] != "code-1" || f.lastBody["client_id"] != "client_1" ||
		f.lastBody["client_secret"] != "sk_test" || f.lastBody["grant_type"] != "authorization_code" {
		t.Fatalf("unexpected request body %v", f.lastBody)
	}
}

func TestWorkOSClient_RefreshRotatesTokens(t *testing.T) {
	f := newFakeWorkOSAPI(t)
	c := newWorkOSClient(t, f.srv.URL)
	var _ auth.TokenRefresher = c
	sess, err := c.Refresh(context.Background(), "refresh-1")
	if err != nil {
		t.Fatal(err)
	}
	if sess != (auth.Session{AccessToken: "access-2", RefreshToken: "refresh-2"}) {
		t.Fatalf("got %+v", sess)
	}
	if f.lastBody["refresh_token"] != "refresh-1" || f.lastBody["grant_type"] != "refresh_token" {
		t.Fatalf("unexpected request body %v", f.lastBody)
	}
}

func TestWorkOSClient_ErrorsPropagate(t *testing.T) {
	f := newFakeWorkOSAPI(t)
	f.status = http.StatusBadRequest
	c := newWorkOSClient(t, f.srv.URL)
	if _, err := c.AuthenticateWithCode(context.Background(), "x"); err == nil {
		t.Fatal("expected code exchange error")
	}
	if _, err := c.Refresh(context.Background(), "x"); err == nil {
		t.Fatal("expected refresh error")
	}
	if _, err := c.GetUser(context.Background(), "user_1"); err == nil {
		t.Fatal("expected get user error")
	}
}

func TestWorkOSClient_ClassifiesRejectionsAndTransientFailures(t *testing.T) {
	calls := map[string]func(c *auth.WorkOSClient) error{
		"refresh": func(c *auth.WorkOSClient) error {
			_, err := c.Refresh(context.Background(), "refresh-1")
			return err
		},
		"get user": func(c *auth.WorkOSClient) error {
			_, err := c.GetUser(context.Background(), "user_1")
			return err
		},
	}
	for name, call := range calls {
		for _, status := range []int{http.StatusBadRequest, http.StatusUnauthorized, http.StatusNotFound, http.StatusUnprocessableEntity} {
			f := newFakeWorkOSAPI(t)
			f.status = status
			if err := call(newWorkOSClient(t, f.srv.URL)); !errors.Is(err, auth.ErrProviderRejected) {
				t.Errorf("%s, HTTP %d: expected ErrProviderRejected, got %v", name, status, err)
			}
		}
		for _, status := range []int{http.StatusRequestTimeout, http.StatusTooManyRequests, http.StatusInternalServerError, http.StatusBadGateway, http.StatusServiceUnavailable} {
			f := newFakeWorkOSAPI(t)
			f.status = status
			if err := call(newWorkOSClient(t, f.srv.URL)); err == nil || errors.Is(err, auth.ErrProviderRejected) {
				t.Errorf("%s, HTTP %d: expected a transient (not rejected) error, got %v", name, status, err)
			}
		}
		down := newFakeWorkOSAPI(t)
		down.srv.Close()
		if err := call(newWorkOSClient(t, down.srv.URL)); err == nil || errors.Is(err, auth.ErrProviderRejected) {
			t.Errorf("%s, network error: expected a transient (not rejected) error, got %v", name, err)
		}
	}
}

func TestWorkOSClient_GetUser(t *testing.T) {
	f := newFakeWorkOSAPI(t)
	c := newWorkOSClient(t, f.srv.URL)
	u, err := c.GetUser(context.Background(), "user_1")
	if err != nil {
		t.Fatal(err)
	}
	if u != (auth.User{ID: "user_1", Email: "me@example.com", FirstName: "A", LastName: "Z"}) {
		t.Fatalf("got %+v", u)
	}
}

func TestWorkOSClient_LogoutAndJWKSURLs(t *testing.T) {
	c := newWorkOSClient(t, "")
	raw, err := c.LogoutURL("session_1", "https://anbangz.me")
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(raw)
	if u.Path != "/user_management/sessions/logout" || u.Query().Get("session_id") != "session_1" ||
		u.Query().Get("return_to") != "https://anbangz.me" {
		t.Fatalf("unexpected logout URL %q", raw)
	}
	if _, err := c.LogoutURL("", "x"); err == nil {
		t.Fatal("expected error for empty session id")
	}
	jwks, err := c.JWKSURL()
	if err != nil || jwks != auth.DefaultJWKSURL("client_1") {
		t.Fatalf("JWKSURL = %q, %v", jwks, err)
	}
}

func TestParseSessionKey(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		got, err := auth.ParseSessionKey(" " + enc.EncodeToString(key) + "\n")
		if err != nil || string(got) != string(key) {
			t.Fatalf("decode failed: %v", err)
		}
	}
	if _, err := auth.ParseSessionKey(base64.StdEncoding.EncodeToString([]byte("short"))); err == nil ||
		!strings.Contains(err.Error(), "32 bytes") {
		t.Fatalf("expected length error, got %v", err)
	}
	if _, err := auth.ParseSessionKey("not base64 !!"); err == nil {
		t.Fatal("expected decode error")
	}
	if _, err := auth.ParseSessionKey(""); err == nil {
		t.Fatal("expected error for empty key")
	}
}
