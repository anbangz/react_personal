package auth

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/MicahParks/keyfunc/v3"
	"github.com/golang-jwt/jwt/v5"
)

var (
	// ErrTokenExpired means the access token is genuinely signed and otherwise
	// valid but past its expiry; the caller may refresh the session.
	ErrTokenExpired = errors.New("access token expired")
	// ErrInvalidToken means the access token must not be trusted or refreshed.
	ErrInvalidToken = errors.New("invalid access token")
)

// Claims are the access-token claims the API relies on.
type Claims struct {
	Sub, SID string
	Expiry   time.Time
}

// TokenVerifier verifies a WorkOS access token.
type TokenVerifier interface {
	Verify(ctx context.Context, accessToken string) (Claims, error)
}

// TokenRefresher exchanges a refresh token for a new session (WorkOS
// AuthenticateWithRefreshToken). WorkOS rotates refresh tokens, so the
// returned Session replaces the old one entirely.
type TokenRefresher interface {
	Refresh(ctx context.Context, refreshToken string) (Session, error)
}

// DefaultIssuer is the WorkOS AuthKit access-token issuer for a client.
func DefaultIssuer(clientID string) string {
	return "https://api.workos.com/user_management/" + clientID
}

// DefaultJWKSURL is the WorkOS JWKS endpoint for a client.
func DefaultJWKSURL(clientID string) string {
	return "https://api.workos.com/sso/jwks/" + clientID
}

// rsaFamily is the set of algorithms accepted; the key itself comes from the JWKS.
var rsaFamily = []string{"RS256", "RS384", "RS512"}

type workosClaims struct {
	jwt.RegisteredClaims
	SID      string `json:"sid"`
	ClientID string `json:"client_id"`
}

// JWKSVerifier verifies AuthKit access tokens against the WorkOS JWKS.
type JWKSVerifier struct {
	clientID string
	issuer   string
	keys     keyfunc.Keyfunc
	parser   *jwt.Parser
}

// NewJWKSVerifier builds a verifier. Empty issuer or jwksURL fall back to the
// WorkOS defaults for clientID. The JWKS is fetched in the background and
// refreshed hourly and on unknown key IDs; a failed first fetch is not fatal.
func NewJWKSVerifier(clientID, issuer, jwksURL string) (*JWKSVerifier, error) {
	if clientID == "" {
		return nil, errors.New("workos client id is required")
	}
	if issuer == "" {
		issuer = DefaultIssuer(clientID)
	}
	if jwksURL == "" {
		jwksURL = DefaultJWKSURL(clientID)
	}
	keys, err := keyfunc.NewDefaultOverrideCtx(context.Background(), []string{jwksURL}, keyfunc.Override{
		HTTPTimeout:      5 * time.Second,
		RateLimitWaitMax: 5 * time.Second,
	})
	if err != nil {
		return nil, fmt.Errorf("jwks: %w", err)
	}
	return &JWKSVerifier{
		clientID: clientID,
		issuer:   issuer,
		keys:     keys,
		parser: jwt.NewParser(
			jwt.WithValidMethods(rsaFamily),
			jwt.WithIssuer(issuer),
			jwt.WithExpirationRequired(),
		),
	}, nil
}

// Verify checks signature, issuer, expiry, client_id, and subject. The jwt
// library checks the signature before the claims, so ErrTokenExpired is only
// returned for genuinely signed tokens.
func (v *JWKSVerifier) Verify(ctx context.Context, accessToken string) (Claims, error) {
	var c workosClaims
	_, err := v.parser.ParseWithClaims(accessToken, &c, v.keys.KeyfuncCtx(ctx))
	if err != nil {
		// Claim errors are joined, so "expired" may come with others; only a
		// token whose sole problem is expiry may be refreshed.
		if errors.Is(err, jwt.ErrTokenExpired) &&
			!errors.Is(err, jwt.ErrTokenSignatureInvalid) &&
			!errors.Is(err, jwt.ErrTokenNotValidYet) &&
			!errors.Is(err, jwt.ErrTokenUsedBeforeIssued) {
			if verr := v.checkClaims(c); verr != nil {
				return Claims{}, verr
			}
			return Claims{}, ErrTokenExpired
		}
		return Claims{}, fmt.Errorf("%w: %v", ErrInvalidToken, err)
	}
	if err := v.checkClaims(c); err != nil {
		return Claims{}, err
	}
	return Claims{Sub: c.Subject, SID: c.SID, Expiry: c.ExpiresAt.Time}, nil
}

// checkClaims validates issuer, client_id, and subject. It also runs on
// expired tokens so a token from another issuer or client is never refreshed.
func (v *JWKSVerifier) checkClaims(c workosClaims) error {
	if c.Issuer != v.issuer {
		return fmt.Errorf("%w: issuer mismatch", ErrInvalidToken)
	}
	if c.ClientID != v.clientID {
		return fmt.Errorf("%w: client_id mismatch", ErrInvalidToken)
	}
	if c.Subject == "" {
		return fmt.Errorf("%w: missing sub", ErrInvalidToken)
	}
	return nil
}
