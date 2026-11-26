package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/handler"
	"github.com/aws/aws-sdk-go-v2/service/secretsmanager"
)

// secretGetter is the Secrets Manager call config loading needs.
type secretGetter interface {
	GetSecretValue(ctx context.Context, in *secretsmanager.GetSecretValueInput, optFns ...func(*secretsmanager.Options)) (*secretsmanager.GetSecretValueOutput, error)
}

// authOptions are non-environment inputs to loadAuth.
type authOptions struct {
	AllowedOrigin  string // FRONTEND_URL defaults to it
	WorkOSEndpoint string // "" = https://api.workos.com (tests point it at a fake)
}

// authSetup is the wired WorkOS sign-in; zero means cookie auth is disabled.
type authSetup struct {
	Sessions *auth.SessionManager
	Handler  *handler.AuthHandler
}

// loadAuth wires WorkOS sign-in from the environment:
//
//	WORKOS_CLIENT_ID, WORKOS_REDIRECT_URI, ADMIN_EMAILS (comma-separated)
//	WORKOS_API_KEY or WORKOS_API_KEY_SECRET_ARN
//	SESSION_KEY or SESSION_KEY_SECRET_ARN (base64 of 32 random bytes)
//	FRONTEND_URL (default opts.AllowedOrigin), COOKIE_SECURE (default true)
//
// Any missing or unreadable value returns a zero authSetup and an error that
// says why; the caller logs it and serves with cookie auth disabled. It never
// exits, so a Secrets Manager secret with no value yet cannot take the API down.
func loadAuth(ctx context.Context, sm secretGetter, opts authOptions) (authSetup, error) {
	clientID := strings.TrimSpace(os.Getenv("WORKOS_CLIENT_ID"))
	if clientID == "" {
		return authSetup{}, errors.New("WORKOS_CLIENT_ID is not set")
	}
	redirectURI := strings.TrimSpace(os.Getenv("WORKOS_REDIRECT_URI"))
	if redirectURI == "" {
		return authSetup{}, errors.New("WORKOS_REDIRECT_URI is not set")
	}
	admins := splitList(os.Getenv("ADMIN_EMAILS"))
	if len(admins) == 0 {
		return authSetup{}, errors.New("ADMIN_EMAILS is empty")
	}
	frontendURL := getEnv("FRONTEND_URL", opts.AllowedOrigin)
	if frontendURL == "" {
		return authSetup{}, errors.New("FRONTEND_URL is not set")
	}
	secure := !strings.EqualFold(strings.TrimSpace(os.Getenv("COOKIE_SECURE")), "false")

	apiKey, err := resolveEnvOrSecret(ctx, sm, "WORKOS_API_KEY", "WORKOS_API_KEY_SECRET_ARN")
	if err != nil {
		return authSetup{}, fmt.Errorf("workos api key: %w", err)
	}
	rawKey, err := resolveEnvOrSecret(ctx, sm, "SESSION_KEY", "SESSION_KEY_SECRET_ARN")
	if err != nil {
		return authSetup{}, fmt.Errorf("session key: %w", err)
	}
	key, err := auth.ParseSessionKey(rawKey)
	if err != nil {
		return authSetup{}, err
	}
	sealer, err := auth.NewSealer(key)
	if err != nil {
		return authSetup{}, err
	}

	workos, err := auth.NewWorkOSClient(auth.WorkOSConfig{
		APIKey: strings.TrimSpace(apiKey), ClientID: clientID, Endpoint: opts.WorkOSEndpoint,
	})
	if err != nil {
		return authSetup{}, err
	}
	jwksURL, err := workos.JWKSURL()
	if err != nil {
		return authSetup{}, err
	}
	verifier, err := auth.NewJWKSVerifier(clientID, "", jwksURL)
	if err != nil {
		return authSetup{}, err
	}
	sessions, err := auth.NewSessionManager(auth.SessionManagerConfig{
		Sealer: sealer, Verifier: verifier, Refresher: workos, Secure: secure,
	})
	if err != nil {
		return authSetup{}, err
	}

	return authSetup{
		Sessions: sessions,
		Handler: handler.NewAuthHandler(handler.AuthHandlerConfig{
			Provider:      workos,
			Sessions:      sessions,
			RedirectURI:   redirectURI,
			FrontendURL:   frontendURL,
			AdminEmails:   admins,
			SecureCookies: secure,
		}),
	}, nil
}

// splitList splits a comma-separated value, dropping blank entries.
func splitList(s string) []string {
	var out []string
	for _, part := range strings.Split(s, ",") {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}
