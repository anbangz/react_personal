package middleware

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/logger"
)

// AdminAuthConfig configures AdminAuth.
type AdminAuthConfig struct {
	APIKey string
	// Sessions enables WorkOS session-cookie auth; nil disables it (cookies
	// are ignored and only the API key is accepted).
	Sessions *auth.SessionManager
	// AllowedOrigin is the only Origin accepted on cookie-authenticated
	// unsafe requests (the CSRF defence; the cookie is SameSite=Lax).
	AllowedOrigin string
}

// AdminAuth authorizes a request by X-API-Key or by session cookie.
//
//   - X-API-Key present: it alone decides, exactly as before (no Origin
//     check, cookie ignored).
//   - Otherwise, with Sessions configured and a session cookie present: unsafe
//     methods need Origin == AllowedOrigin (403), checked before the session
//     is verified so a cross-site request can never trigger a refresh; then
//     the session must authenticate (401), possibly refreshing and re-setting
//     the cookie; if WorkOS or its JWKS is temporarily unreachable it is 503
//     so the browser does not treat it as a sign-out.
//   - Otherwise: 401, with the same body as before.
func AdminAuth(cfg AdminAuthConfig) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if provided := r.Header.Get("X-API-Key"); provided != "" {
				if subtle.ConstantTimeCompare([]byte(provided), []byte(cfg.APIKey)) != 1 {
					logger.Warn(r.Context(), "invalid API key")
					writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid API key"})
					return
				}
				next.ServeHTTP(w, r)
				return
			}

			if cfg.Sessions == nil || !cfg.Sessions.HasCookie(r) {
				logger.Warn(r.Context(), "missing API key")
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "missing X-API-Key header"})
				return
			}

			if isUnsafeMethod(r.Method) {
				origin := r.Header.Get("Origin")
				if cfg.AllowedOrigin == "" || origin != cfg.AllowedOrigin {
					logger.Warn(r.Context(), "cookie-authenticated request from disallowed origin", "origin", origin, "method", r.Method)
					writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin not allowed"})
					return
				}
			}

			claims, err := cfg.Sessions.Authenticate(w, r)
			if errors.Is(err, auth.ErrSessionUnavailable) {
				logger.Warn(r.Context(), "session check unavailable", "reason", err.Error())
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": SessionUnavailableMessage})
				return
			}
			if err != nil {
				logger.Warn(r.Context(), "session authentication failed", "reason", err.Error())
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid or expired session"})
				return
			}
			next.ServeHTTP(w, r.WithContext(auth.WithClaims(r.Context(), claims)))
		})
	}
}

// SessionUnavailableMessage is the 503 error body when a session cannot be
// checked because WorkOS is temporarily unreachable.
const SessionUnavailableMessage = "sign-in service temporarily unavailable"

func isUnsafeMethod(method string) bool {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
