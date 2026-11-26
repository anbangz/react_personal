package main

import (
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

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
	"WORKOS_REDIRECT_URI", "ADMIN_EMAILS", "FRONTEND_URL", "COOKIE_SECURE",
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
		"no admin emails":    func(t *testing.T) { t.Setenv("ADMIN_EMAILS", " , ") },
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
