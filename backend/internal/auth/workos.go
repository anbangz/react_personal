package auth

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/workos/workos-go/v4/pkg/usermanagement"
	"github.com/workos/workos-go/v4/pkg/workos_errors"
)

// ErrProviderRejected means WorkOS answered and refused the request (an HTTP
// 4xx such as invalid_grant for a revoked refresh token, or 404 for a deleted
// user). Any other WorkOS error (network, timeout, 408, 429, 5xx) is
// transient and does not wrap it.
var ErrProviderRejected = errors.New("rejected by WorkOS")

// classify wraps err with ErrProviderRejected when WorkOS refused the request.
func classify(op string, err error) error {
	if status, ok := workosStatus(err); ok && status >= 400 && status < 500 &&
		status != http.StatusRequestTimeout && status != http.StatusTooManyRequests {
		return fmt.Errorf("%s: %w: %v", op, ErrProviderRejected, err)
	}
	return fmt.Errorf("%s: %w", op, err)
}

// workosStatus extracts the HTTP status from a workos-go error: a generic
// workos_errors.HTTPError (value or pointer) or one of the structured
// authentication errors that embed it.
func workosStatus(err error) (int, bool) {
	var v workos_errors.HTTPError
	if errors.As(err, &v) {
		return v.Code, true
	}
	var p *workos_errors.HTTPError
	if errors.As(err, &p) && p != nil {
		return p.Code, true
	}
	var (
		e1 *workos_errors.EmailVerificationRequiredError
		e2 *workos_errors.MFAEnrollmentError
		e3 *workos_errors.MFAChallengeError
		e4 *workos_errors.OrganizationSelectionRequiredError
		e5 *workos_errors.SSORequiredError
		e6 *workos_errors.OrganizationAuthenticationMethodsRequiredError
	)
	switch {
	case errors.As(err, &e1):
		return e1.HTTPError.Code, true
	case errors.As(err, &e2):
		return e2.HTTPError.Code, true
	case errors.As(err, &e3):
		return e3.HTTPError.Code, true
	case errors.As(err, &e4):
		return e4.HTTPError.Code, true
	case errors.As(err, &e5):
		return e5.HTTPError.Code, true
	case errors.As(err, &e6):
		return e6.HTTPError.Code, true
	}
	return 0, false
}

// User is the WorkOS user profile fields the API uses.
type User struct {
	ID, Email, FirstName, LastName string
	EmailVerified                  bool
}

// AuthResult is the outcome of exchanging an authorization code.
type AuthResult struct {
	User    User
	Session Session
}

// WorkOSConfig configures a WorkOSClient.
type WorkOSConfig struct {
	APIKey   string
	ClientID string
	Endpoint string // "" = https://api.workos.com
}

// WorkOSClient adapts the WorkOS user-management API (workos-go/v4) to the
// calls the API makes. It implements TokenRefresher and UserLookup, whose
// errors wrap ErrProviderRejected only when WorkOS refused the request.
type WorkOSClient struct {
	um       *usermanagement.Client
	clientID string
}

// NewWorkOSClient builds a client; APIKey and ClientID are required.
func NewWorkOSClient(cfg WorkOSConfig) (*WorkOSClient, error) {
	if cfg.APIKey == "" || cfg.ClientID == "" {
		return nil, errors.New("workos api key and client id are required")
	}
	um := usermanagement.NewClient(cfg.APIKey)
	if cfg.Endpoint != "" {
		um.Endpoint = strings.TrimRight(cfg.Endpoint, "/")
	}
	return &WorkOSClient{um: um, clientID: cfg.ClientID}, nil
}

// JWKSURL is the WorkOS JWKS endpoint for this client.
func (c *WorkOSClient) JWKSURL() (string, error) {
	u, err := c.um.GetJWKSURL(c.clientID)
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

// AuthorizationURL is the AuthKit sign-in URL for redirectURI and state.
func (c *WorkOSClient) AuthorizationURL(redirectURI, state string) (string, error) {
	u, err := c.um.GetAuthorizationURL(usermanagement.GetAuthorizationURLOpts{
		ClientID:    c.clientID,
		RedirectURI: redirectURI,
		Provider:    "authkit",
		State:       state,
	})
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

// AuthenticateWithCode exchanges an authorization code for the user and tokens.
func (c *WorkOSClient) AuthenticateWithCode(ctx context.Context, code string) (AuthResult, error) {
	res, err := c.um.AuthenticateWithCode(ctx, usermanagement.AuthenticateWithCodeOpts{
		ClientID: c.clientID,
		Code:     code,
	})
	if err != nil {
		return AuthResult{}, fmt.Errorf("workos authenticate with code: %w", err)
	}
	if res.AccessToken == "" || res.RefreshToken == "" {
		return AuthResult{}, errors.New("workos authenticate with code: response missing tokens")
	}
	return AuthResult{
		User:    toUser(res.User),
		Session: Session{AccessToken: res.AccessToken, RefreshToken: res.RefreshToken},
	}, nil
}

// Refresh exchanges a refresh token for a new (rotated) token pair. A
// malformed response is treated as transient.
func (c *WorkOSClient) Refresh(ctx context.Context, refreshToken string) (Session, error) {
	res, err := c.um.AuthenticateWithRefreshToken(ctx, usermanagement.AuthenticateWithRefreshTokenOpts{
		ClientID:     c.clientID,
		RefreshToken: refreshToken,
	})
	if err != nil {
		return Session{}, classify("workos refresh", err)
	}
	if res.AccessToken == "" || res.RefreshToken == "" {
		return Session{}, errors.New("workos refresh: response missing tokens")
	}
	return Session{AccessToken: res.AccessToken, RefreshToken: res.RefreshToken}, nil
}

// GetUser loads a user's profile.
func (c *WorkOSClient) GetUser(ctx context.Context, userID string) (User, error) {
	u, err := c.um.GetUser(ctx, usermanagement.GetUserOpts{User: userID})
	if err != nil {
		return User{}, classify("workos get user", err)
	}
	return toUser(u), nil
}

// LogoutURL ends the WorkOS session sessionID and then sends the browser to
// returnTo (which must be a sign-out redirect configured in WorkOS).
func (c *WorkOSClient) LogoutURL(sessionID, returnTo string) (string, error) {
	u, err := c.um.GetLogoutURL(usermanagement.GetLogoutURLOpts{SessionID: sessionID, ReturnTo: returnTo})
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

func toUser(u usermanagement.User) User {
	return User{
		ID:            u.ID,
		Email:         u.Email,
		FirstName:     u.FirstName,
		LastName:      u.LastName,
		EmailVerified: u.EmailVerified,
	}
}

// ParseSessionKey decodes the session sealing key: base64 (standard or URL,
// padded or not) of exactly 32 bytes, e.g. from `openssl rand -base64 32`.
func ParseSessionKey(s string) ([]byte, error) {
	s = strings.TrimSpace(s)
	for _, enc := range []*base64.Encoding{
		base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding,
	} {
		if key, err := enc.DecodeString(s); err == nil {
			if len(key) != 32 {
				return nil, fmt.Errorf("session key must decode to 32 bytes, got %d", len(key))
			}
			return key, nil
		}
	}
	return nil, errors.New("session key must be base64 of 32 random bytes")
}
