package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/auth/authtest"
	"github.com/anbangz/react_personal/backend/internal/handler"
	"github.com/aws/aws-sdk-go-v2/service/secretsmanager"
)

type fakeSecrets struct {
	values map[string]string
	err    error
}

func (f *fakeSecrets) GetSecretValue(ctx context.Context, in *secretsmanager.GetSecretValueInput, _ ...func(*secretsmanager.Options)) (*secretsmanager.GetSecretValueOutput, error) {
	if f.err != nil {
		return nil, f.err
	}
	v, ok := f.values[*in.SecretId]
	if !ok {
		return nil, errors.New("ResourceNotFoundException: secret has no value")
	}
	return &secretsmanager.GetSecretValueOutput{SecretString: &v}, nil
}

var authEnvKeys = []string{
	"WORKOS_CLIENT_ID", "WORKOS_API_KEY", "WORKOS_API_KEY_SECRET_ARN", "SESSION_KEY", "SESSION_KEY_SECRET_ARN",
	"WORKOS_REDIRECT_URI", "ADMIN_EMAILS", "ADMIN_EMAILS_SECRET_ARN", "FRONTEND_URL", "COOKIE_SECURE", "WORKOS_ISSUER",
}

func clearAuthEnv(t *testing.T) {
	t.Helper()
	for _, k := range authEnvKeys {
		t.Setenv(k, "")
	}
}

func testSessionKey() string {
	return base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef"))
}

func setFullAuthEnv(t *testing.T) {
	t.Helper()
	clearAuthEnv(t)
	t.Setenv("WORKOS_CLIENT_ID", "client_123")
	t.Setenv("WORKOS_API_KEY", "sk_test_123")
	t.Setenv("SESSION_KEY", testSessionKey())
	t.Setenv("WORKOS_REDIRECT_URI", "http://localhost:8081/auth/callback")
	t.Setenv("ADMIN_EMAILS", "me@example.com")
}

func fakeWorkOS(t *testing.T) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"keys":[]}`))
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func authRouter(setup authSetup) http.Handler {
	return handler.NewRouter(handler.RouterConfig{
		APIKey:        "k",
		AllowedOrigin: "http://localhost:8080",
		Sessions:      setup.Sessions,
		AuthHandler:   setup.Handler,
	})
}

// R5
func TestLoadAuth_MissingConfigDisablesCookieAuthWithoutCrashing(t *testing.T) {
	clearAuthEnv(t)
	setup, err := loadAuth(context.Background(), &fakeSecrets{}, authOptions{AllowedOrigin: "http://localhost:8080"})
	if err == nil || !strings.Contains(err.Error(), "WORKOS_CLIENT_ID") {
		t.Fatalf("expected a disabled reason naming WORKOS_CLIENT_ID, got %v", err)
	}
	if setup.Sessions != nil || setup.Handler != nil {
		t.Fatalf("expected cookie auth disabled, got %+v", setup)
	}
}

// R5
func TestLoadAuth_PartialOrUnreadableConfigDisablesCookieAuth(t *testing.T) {
	cases := map[string]func(t *testing.T){
		"secret ARN set but secret has no value": func(t *testing.T) {
			t.Setenv("WORKOS_API_KEY", "PLACEHOLDER_SET_VIA_SECRETS")
			t.Setenv("WORKOS_API_KEY_SECRET_ARN", "arn:aws:secretsmanager:us-east-1:1:secret:dev/blog-api/workos-api-key")
		},
		"no admin emails": func(t *testing.T) { t.Setenv("ADMIN_EMAILS", " , ") },
		"admin email with inner space": func(t *testing.T) {
			t.Setenv("ADMIN_EMAILS", "me@example.com, not an@example.com")
		},
		"admin email with unicode space": func(t *testing.T) { t.Setenv("ADMIN_EMAILS", "me@example.com\u00a0") },
		"non-ascii admin email":          func(t *testing.T) { t.Setenv("ADMIN_EMAILS", "mé@example.com") },
		"admin emails placeholder without secret ARN": func(t *testing.T) {
			t.Setenv("ADMIN_EMAILS", "PLACEHOLDER_SET_VIA_SECRETS")
		},
		"admin emails secret unreadable": func(t *testing.T) {
			t.Setenv("ADMIN_EMAILS", "PLACEHOLDER_SET_VIA_SECRETS")
			t.Setenv("ADMIN_EMAILS_SECRET_ARN", "arn:aws:secretsmanager:us-east-1:1:secret:dev/blog-api/admin-emails")
		},
		"admin emails secret unset": func(t *testing.T) {
			t.Setenv("ADMIN_EMAILS", "")
			t.Setenv("ADMIN_EMAILS_SECRET_ARN", "arn:aws:secretsmanager:us-east-1:1:secret:dev/blog-api/admin-emails")
		},
		"no redirect uri":    func(t *testing.T) { t.Setenv("WORKOS_REDIRECT_URI", "") },
		"short session key":  func(t *testing.T) { t.Setenv("SESSION_KEY", base64.StdEncoding.EncodeToString([]byte("short"))) },
		"session key absent": func(t *testing.T) { t.Setenv("SESSION_KEY", "") },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			setFullAuthEnv(t)
			mutate(t)
			setup, err := loadAuth(context.Background(), &fakeSecrets{}, authOptions{WorkOSEndpoint: fakeWorkOS(t)})
			if err == nil {
				t.Fatalf("expected a disabled reason")
			}
			if setup.Sessions != nil || setup.Handler != nil {
				t.Fatalf("expected cookie auth disabled")
			}
		})
	}
}

// R5
func TestLoadAuth_FullConfigEnablesSignIn(t *testing.T) {
	setFullAuthEnv(t)
	t.Setenv("WORKOS_API_KEY", "PLACEHOLDER_SET_VIA_SECRETS")
	t.Setenv("WORKOS_API_KEY_SECRET_ARN", "arn:workos")
	t.Setenv("SESSION_KEY", "")
	t.Setenv("SESSION_KEY_SECRET_ARN", "arn:session")
	t.Setenv("COOKIE_SECURE", "false")
	secrets := &fakeSecrets{values: map[string]string{"arn:workos": "sk_test_123", "arn:session": testSessionKey()}}

	setup, err := loadAuth(context.Background(), secrets, authOptions{AllowedOrigin: "http://localhost:8080", WorkOSEndpoint: fakeWorkOS(t)})
	if err != nil {
		t.Fatalf("expected sign-in enabled, got %v", err)
	}
	if setup.Sessions == nil || setup.Handler == nil {
		t.Fatalf("expected sessions and handler")
	}

	rec := httptest.NewRecorder()
	authRouter(setup).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/auth/login", nil))
	if rec.Code != http.StatusFound {
		t.Fatalf("expected 302, got %d: %s", rec.Code, rec.Body.String())
	}
	loc, _ := url.Parse(rec.Header().Get("Location"))
	q := loc.Query()
	if !strings.HasSuffix(loc.Path, "/user_management/authorize") || q.Get("client_id") != "client_123" ||
		q.Get("redirect_uri") != "http://localhost:8081/auth/callback" || q.Get("provider") != "authkit" {
		t.Fatalf("unexpected authorization URL %q", loc)
	}
	for _, c := range rec.Result().Cookies() {
		if c.Secure {
			t.Fatalf("COOKIE_SECURE=false must produce non-Secure cookies for localhost, got %+v", c)
		}
	}
}

// fakeWorkOSWithJWKS serves the JWKS of j at /sso/jwks/*, user as
// GET /user_management/users/{user.ID}, and answers a refresh with refreshed.
func fakeWorkOSWithJWKS(t *testing.T, j *authtest.JWKS, user auth.User, refreshed string) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/sso/jwks/"):
			j.Handler().ServeHTTP(w, r)
		case r.Method == http.MethodPost && r.URL.Path == "/user_management/authenticate" && refreshed != "":
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprintf(w, `{"access_token":%q,"refresh_token":"r2"}`, refreshed)
		case r.Method == http.MethodGet && r.URL.Path == "/user_management/users/"+user.ID:
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprintf(w, `{"id":%q,"email":%q,"first_name":"A","last_name":"Z","email_verified":true}`, user.ID, user.Email)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

// meWithToken loads auth from the environment and calls GET /auth/me with a
// session cookie holding access.
func meWithToken(t *testing.T, secrets secretGetter, endpoint, access string) *httptest.ResponseRecorder {
	t.Helper()
	setup, err := loadAuth(context.Background(), secrets, authOptions{AllowedOrigin: "http://localhost:8080", WorkOSEndpoint: endpoint})
	if err != nil {
		t.Fatalf("expected sign-in enabled, got %v", err)
	}
	sealer, _ := auth.NewSealer([]byte("0123456789abcdef0123456789abcdef"))
	v, _ := sealer.Seal(auth.Session{AccessToken: access, RefreshToken: "r"})
	req := httptest.NewRequest(http.MethodGet, "/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: auth.DefaultCookieName(true), Value: v})
	rec := httptest.NewRecorder()
	authRouter(setup).ServeHTTP(rec, req)
	return rec
}

func TestLoadAuth_IssuerIsConfigurable(t *testing.T) {
	const custom = "https://auth.example.test"
	j := authtest.NewJWKS(t)
	user := auth.User{ID: "user_01TEST", Email: "me@example.com"}
	tok := j.Token(t, authtest.TokenOpts{Sub: user.ID, Issuer: custom, ClientID: "client_123"})

	setFullAuthEnv(t)
	if rec := meWithToken(t, &fakeSecrets{}, fakeWorkOSWithJWKS(t, j, user, ""), tok); rec.Code != http.StatusUnauthorized {
		t.Fatalf("without WORKOS_ISSUER a custom issuer must be rejected, got %d", rec.Code)
	}

	t.Setenv("WORKOS_ISSUER", custom)
	if rec := meWithToken(t, &fakeSecrets{}, fakeWorkOSWithJWKS(t, j, user, ""), tok); rec.Code != http.StatusOK {
		t.Fatalf("WORKOS_ISSUER must set the accepted issuer, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestLoadAuth_AdminEmailsFromSecretsManager(t *testing.T) {
	j := authtest.NewJWKS(t)
	user := auth.User{ID: "user_01TEST", Email: "second@example.com"}
	opts := authtest.TokenOpts{Sub: user.ID, ClientID: "client_123"}
	fresh := j.Token(t, opts)
	opts.Expiry = time.Now().Add(-time.Minute)
	// An expired token makes the session refresh, which re-checks the allowlist.
	expired := j.Token(t, opts)

	for secret, want := range map[string]int{
		"first@example.com, Second@Example.com\n": http.StatusOK,
		"first@example.com":                       http.StatusUnauthorized,
	} {
		setFullAuthEnv(t)
		t.Setenv("ADMIN_EMAILS", "PLACEHOLDER_SET_VIA_SECRETS")
		t.Setenv("ADMIN_EMAILS_SECRET_ARN", "arn:admins")
		t.Setenv("WORKOS_ISSUER", authtest.Issuer)
		secrets := &fakeSecrets{values: map[string]string{"arn:admins": secret}}

		rec := meWithToken(t, secrets, fakeWorkOSWithJWKS(t, j, user, fresh), expired)

		if rec.Code != want {
			t.Fatalf("secret %q: expected %d, got %d: %s", secret, want, rec.Code, rec.Body.String())
		}
	}
}
