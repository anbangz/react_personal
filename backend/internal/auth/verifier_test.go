package auth_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/auth/authtest"
	"github.com/golang-jwt/jwt/v5"
)

func newVerifier(t *testing.T, j *authtest.JWKS) *auth.JWKSVerifier {
	t.Helper()
	v, err := auth.NewJWKSVerifier(authtest.ClientID, authtest.Issuer, j.URL())
	if err != nil {
		t.Fatalf("NewJWKSVerifier: %v", err)
	}
	return v
}

func TestJWKSVerifier_AcceptsValidTokenAndReturnsClaims(t *testing.T) {
	j := authtest.NewJWKS(t)
	exp := time.Now().Add(3 * time.Minute).Truncate(time.Second)
	tok := j.Token(t, authtest.TokenOpts{Sub: "user_A", SID: "session_A", Expiry: exp})

	c, err := newVerifier(t, j).Verify(context.Background(), tok)

	if err != nil {
		t.Fatalf("Verify: %v", err)
	}
	if c.Sub != "user_A" || c.SID != "session_A" || !c.Expiry.Equal(exp) {
		t.Fatalf("claims = %+v", c)
	}
}

func TestJWKSVerifier_ExpiredTokenIsErrTokenExpiredWithClaims(t *testing.T) {
	j := authtest.NewJWKS(t)
	tok := j.Token(t, authtest.TokenOpts{Sub: "user_E", SID: "session_E", Expiry: time.Now().Add(-time.Second)})

	c, err := newVerifier(t, j).Verify(context.Background(), tok)

	if !errors.Is(err, auth.ErrTokenExpired) {
		t.Fatalf("expected ErrTokenExpired, got %v", err)
	}
	if c.Sub != "user_E" || c.SID != "session_E" {
		t.Fatalf("an expired but genuine token must still return its claims, got %+v", c)
	}
}

func TestJWKSVerifier_AcceptsTokenWithoutClientIDClaim(t *testing.T) {
	j := authtest.NewJWKS(t)
	tok := j.Token(t, authtest.TokenOpts{Sub: "user_N", NoClientID: true})

	c, err := newVerifier(t, j).Verify(context.Background(), tok)

	if err != nil || c.Sub != "user_N" {
		t.Fatalf("a token without client_id must be accepted (the JWKS is per client), got %+v, %v", c, err)
	}
}

func TestJWKSVerifier_JWKSOutageIsUnavailableNotInvalid(t *testing.T) {
	t.Run("down from the start", func(t *testing.T) {
		j := authtest.NewJWKS(t)
		j.SetDown(true)
		v := newVerifier(t, j)

		_, err := v.Verify(context.Background(), j.Token(t, authtest.TokenOpts{}))

		if !errors.Is(err, auth.ErrJWKSUnavailable) {
			t.Fatalf("expected ErrJWKSUnavailable, got %v", err)
		}
		if errors.Is(err, auth.ErrInvalidToken) || errors.Is(err, auth.ErrTokenExpired) {
			t.Fatalf("an outage must not look like a bad or expired token: %v", err)
		}
	})
	t.Run("down after keys were cached", func(t *testing.T) {
		j := authtest.NewJWKS(t)
		v := newVerifier(t, j)
		j.SetDown(true)

		if _, err := v.Verify(context.Background(), j.Token(t, authtest.TokenOpts{})); err != nil {
			t.Fatalf("a cached key must still verify: %v", err)
		}
		other := authtest.NewRSAKey(t)
		_, err := v.Verify(context.Background(), j.Token(t, authtest.TokenOpts{Key: other, KeyID: "key-2"}))
		if !errors.Is(err, auth.ErrJWKSUnavailable) {
			t.Fatalf("an unknown kid while the JWKS is down must be ErrJWKSUnavailable, got %v", err)
		}
	})
	t.Run("unknown kid while reachable is invalid", func(t *testing.T) {
		j := authtest.NewJWKS(t)
		v := newVerifier(t, j)
		other := authtest.NewRSAKey(t)

		_, err := v.Verify(context.Background(), j.Token(t, authtest.TokenOpts{Key: other, KeyID: "key-2"}))

		if !errors.Is(err, auth.ErrInvalidToken) || errors.Is(err, auth.ErrJWKSUnavailable) {
			t.Fatalf("expected ErrInvalidToken only, got %v", err)
		}
	})
}

func TestJWKSVerifier_RejectsInvalidTokensAsNotExpired(t *testing.T) {
	j := authtest.NewJWKS(t)
	other := authtest.NewRSAKey(t)
	past := time.Now().Add(-time.Minute)

	hs := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sub": "u", "iss": authtest.Issuer, "client_id": authtest.ClientID, "exp": time.Now().Add(time.Minute).Unix(),
	})
	hs.Header["kid"] = authtest.KeyID
	hsTok, _ := hs.SignedString([]byte("secret"))

	noneTok, _ := jwt.NewWithClaims(jwt.SigningMethodNone, jwt.MapClaims{
		"sub": "u", "iss": authtest.Issuer, "client_id": authtest.ClientID, "exp": time.Now().Add(time.Minute).Unix(),
	}).SignedString(jwt.UnsafeAllowNoneSignatureType)

	noExp := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{
		"sub": "u", "iss": authtest.Issuer, "client_id": authtest.ClientID,
	})
	noExp.Header["kid"] = authtest.KeyID
	noExpTok, _ := noExp.SignedString(j.Key)

	cases := map[string]string{
		"empty":                    "",
		"garbage":                  "a.b.c",
		"bad signature":            j.Token(t, authtest.TokenOpts{Key: other}),
		"bad signature, expired":   j.Token(t, authtest.TokenOpts{Key: other, Expiry: past}),
		"unknown kid":              j.Token(t, authtest.TokenOpts{Key: other, KeyID: "other-kid"}),
		"wrong issuer":             j.Token(t, authtest.TokenOpts{Issuer: "https://evil.test"}),
		"wrong issuer, expired":    j.Token(t, authtest.TokenOpts{Issuer: "https://evil.test", Expiry: past}),
		"wrong client_id":          j.Token(t, authtest.TokenOpts{ClientID: "client_other"}),
		"wrong client_id, expired": j.Token(t, authtest.TokenOpts{ClientID: "client_other", Expiry: past}),
		"HS256":                    hsTok,
		"alg none":                 noneTok,
		"missing exp":              noExpTok,
	}
	v := newVerifier(t, j)
	for name, tok := range cases {
		_, err := v.Verify(context.Background(), tok)
		if err == nil {
			t.Fatalf("%s: expected error", name)
		}
		if errors.Is(err, auth.ErrTokenExpired) {
			t.Fatalf("%s: must not be reported as expired (would trigger refresh): %v", name, err)
		}
		if !errors.Is(err, auth.ErrInvalidToken) {
			t.Fatalf("%s: expected ErrInvalidToken, got %v", name, err)
		}
	}
}

func TestNewJWKSVerifier_DefaultsAndValidation(t *testing.T) {
	if _, err := auth.NewJWKSVerifier("", "", ""); err == nil {
		t.Fatal("expected error without client id")
	}
	if got := auth.DefaultIssuer("client_X"); got != "https://api.workos.com/user_management/client_X" {
		t.Fatalf("DefaultIssuer = %q", got)
	}
	if got := auth.DefaultJWKSURL("client_X"); got != "https://api.workos.com/sso/jwks/client_X" {
		t.Fatalf("DefaultJWKSURL = %q", got)
	}
}
