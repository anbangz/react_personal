package handler

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/logger"
	"github.com/anbangz/react_personal/backend/internal/middleware"
)

// IdentityProvider is the slice of WorkOS the auth handler uses;
// *auth.WorkOSClient implements it.
type IdentityProvider interface {
	AuthorizationURL(redirectURI, state string) (string, error)
	AuthenticateWithCode(ctx context.Context, code string) (auth.AuthResult, error)
	GetUser(ctx context.Context, userID string) (auth.User, error)
	LogoutURL(sessionID, returnTo string) (string, error)
}

// AuthHandlerConfig configures an AuthHandler.
type AuthHandlerConfig struct {
	Provider IdentityProvider
	Sessions *auth.SessionManager
	// RedirectURI is the /auth/callback URL registered in WorkOS.
	RedirectURI string
	// FrontendURL is the SPA origin the callback redirects to; it is also the
	// WorkOS sign-out return URL.
	FrontendURL string
	// AllowedOrigin is the only Origin accepted on POST /auth/logout (the
	// same CSRF check AdminAuth applies to unsafe methods).
	AllowedOrigin string
	// Admins may sign in (verified, allowlisted email).
	Admins auth.Allowlist
	// SecureCookies sets Secure on the state cookie (false only for
	// http://localhost development).
	SecureCookies bool
}

const (
	stateCookieName   = "blog_auth_state"
	stateCookiePath   = "/auth"
	stateCookieMaxAge = 10 * time.Minute
	defaultReturnTo   = "/admin"
	maxReturnToLen    = 2048

	authFailedPath = "/admin?error=auth_failed"
	forbiddenPath  = "/admin?error=forbidden"
)

// AuthHandler serves the WorkOS AuthKit sign-in endpoints under /auth.
type AuthHandler struct {
	provider      IdentityProvider
	sessions      *auth.SessionManager
	redirectURI   string
	frontendURL   string
	allowedOrigin string
	admins        auth.Allowlist
	secure        bool
}

// NewAuthHandler builds the handler. Provider and Sessions are required.
func NewAuthHandler(cfg AuthHandlerConfig) *AuthHandler {
	return &AuthHandler{
		provider:      cfg.Provider,
		sessions:      cfg.Sessions,
		redirectURI:   cfg.RedirectURI,
		frontendURL:   strings.TrimRight(cfg.FrontendURL, "/"),
		allowedOrigin: cfg.AllowedOrigin,
		admins:        cfg.Admins,
		secure:        cfg.SecureCookies,
	}
}

// loginState is what the state cookie carries between login and callback.
type loginState struct {
	State    string `json:"s"`
	ReturnTo string `json:"r"`
}

// Login starts AuthKit sign-in: it sets the state cookie and redirects to WorkOS.
func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) {
	returnTo := r.URL.Query().Get("returnTo")
	if !isSafeReturnTo(returnTo) {
		returnTo = defaultReturnTo
	}
	state, err := randomState()
	if err != nil {
		logger.Error(r.Context(), "generate auth state", err)
		respondError(w, http.StatusInternalServerError, "could not start sign-in")
		return
	}
	target, err := h.provider.AuthorizationURL(h.redirectURI, state)
	if err != nil {
		logger.Error(r.Context(), "build authorization url", err)
		respondError(w, http.StatusInternalServerError, "could not start sign-in")
		return
	}
	raw, _ := json.Marshal(loginState{State: state, ReturnTo: returnTo})
	http.SetCookie(w, h.stateCookie(base64.RawURLEncoding.EncodeToString(raw), int(stateCookieMaxAge/time.Second)))
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, target, http.StatusFound)
}

// Callback finishes sign-in: it checks state, exchanges the code, and sets the
// session cookie only for a verified, allowlisted email.
func (h *AuthHandler) Callback(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	http.SetCookie(w, h.stateCookie("", -1))
	w.Header().Set("Cache-Control", "no-store")

	q := r.URL.Query()
	saved, ok := readLoginState(r)
	if !ok || q.Get("state") == "" ||
		subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(saved.State)) != 1 {
		logger.Warn(ctx, "auth callback state missing or mismatched", "has_cookie", ok)
		h.redirectFrontend(w, r, authFailedPath)
		return
	}
	if e := q.Get("error"); e != "" {
		logger.Warn(ctx, "auth callback returned an error", "error", e)
		h.redirectFrontend(w, r, authFailedPath)
		return
	}
	code := q.Get("code")
	if code == "" {
		logger.Warn(ctx, "auth callback without code")
		h.redirectFrontend(w, r, authFailedPath)
		return
	}

	res, err := h.provider.AuthenticateWithCode(ctx, code)
	if err != nil {
		logger.Warn(ctx, "auth code exchange failed", "error", err.Error())
		h.redirectFrontend(w, r, authFailedPath)
		return
	}
	if !h.admins.Allows(res.User) {
		// The user id (not the email) is logged; look it up in the WorkOS dashboard.
		logger.Warn(ctx, "sign-in refused", "user_id", res.User.ID, "email_verified", res.User.EmailVerified)
		h.redirectFrontend(w, r, forbiddenPath)
		return
	}
	if err := h.sessions.SetCookie(w, res.Session); err != nil {
		logger.Error(ctx, "seal session", err)
		h.redirectFrontend(w, r, authFailedPath)
		return
	}

	returnTo := saved.ReturnTo
	if !isSafeReturnTo(returnTo) {
		returnTo = defaultReturnTo
	}
	logger.Info(ctx, "admin signed in", "user_id", res.User.ID)
	h.redirectFrontend(w, r, returnTo)
}

// meResponse is the GET /auth/me body.
type meResponse struct {
	ID        string `json:"id"`
	Email     string `json:"email"`
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
}

// Me returns the signed-in admin, refreshing the session if needed.
func (h *AuthHandler) Me(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims, err := h.sessions.Authenticate(w, r)
	if errors.Is(err, auth.ErrSessionUnavailable) {
		logger.Warn(r.Context(), "session check unavailable", "reason", err.Error())
		respondError(w, http.StatusServiceUnavailable, middleware.SessionUnavailableMessage)
		return
	}
	if err != nil {
		respondError(w, http.StatusUnauthorized, "not signed in")
		return
	}
	user, err := h.provider.GetUser(r.Context(), claims.Sub)
	if err != nil {
		logger.Error(r.Context(), "load signed-in user", err, "sub", claims.Sub)
		respondError(w, http.StatusBadGateway, "could not load the signed-in user")
		return
	}
	respondJSON(w, http.StatusOK, meResponse{
		ID: user.ID, Email: user.Email, FirstName: user.FirstName, LastName: user.LastName,
	})
}

// logoutResponse is the POST /auth/logout body.
type logoutResponse struct {
	LogoutURL string `json:"logoutUrl"`
}

// Logout clears the session cookie and returns the WorkOS logout URL that ends
// the WorkOS session ("" when the request had no genuine session). It needs
// Origin == AllowedOrigin (403 otherwise) and never refreshes: the sid comes
// from the cookie's access token even when it has expired.
func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if origin := r.Header.Get("Origin"); h.allowedOrigin == "" || origin != h.allowedOrigin {
		logger.Warn(r.Context(), "logout from disallowed origin", "origin", origin)
		respondError(w, http.StatusForbidden, "origin not allowed")
		return
	}
	logoutURL := ""
	if sid := h.sessions.SessionID(r); sid != "" {
		u, err := h.provider.LogoutURL(sid, h.frontendURL)
		if err != nil {
			logger.Warn(r.Context(), "build logout url", "error", err.Error())
		} else {
			logoutURL = u
		}
	}
	h.sessions.ClearCookie(w)
	respondJSON(w, http.StatusOK, logoutResponse{LogoutURL: logoutURL})
}

// authDisabled answers every /auth route when WorkOS is not configured.
func authDisabled(w http.ResponseWriter, r *http.Request) {
	respondError(w, http.StatusServiceUnavailable, "sign-in is not configured on this server")
}

func (h *AuthHandler) redirectFrontend(w http.ResponseWriter, r *http.Request, path string) {
	http.Redirect(w, r, h.frontendURL+path, http.StatusFound)
}

func (h *AuthHandler) stateCookie(value string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name:     stateCookieName,
		Value:    value,
		Path:     stateCookiePath,
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   h.secure,
		SameSite: http.SameSiteLaxMode,
	}
}

func readLoginState(r *http.Request) (loginState, bool) {
	c, err := r.Cookie(stateCookieName)
	if err != nil || c.Value == "" {
		return loginState{}, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		return loginState{}, false
	}
	var s loginState
	if err := json.Unmarshal(raw, &s); err != nil || s.State == "" {
		return loginState{}, false
	}
	return s, true
}

func randomState() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// isSafeReturnTo accepts only same-origin paths: it must start with "/", not
// "//", and contain no backslash or control characters (open-redirect guard).
func isSafeReturnTo(p string) bool {
	if p == "" || len(p) > maxReturnToLen || p[0] != '/' || strings.HasPrefix(p, "//") {
		return false
	}
	for i := 0; i < len(p); i++ {
		if c := p[i]; c == '\\' || c < 0x20 || c == 0x7f {
			return false
		}
	}
	return true
}
