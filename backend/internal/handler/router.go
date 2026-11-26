package handler

import (
	"github.com/anbangz/react_personal/backend/internal/auth"
	"github.com/anbangz/react_personal/backend/internal/middleware"
	"github.com/go-chi/chi/v5"
	"go.mongodb.org/mongo-driver/mongo"
)

// RouterConfig holds dependencies needed to build the router.
type RouterConfig struct {
	MongoClient   *mongo.Client
	PostHandler   *PostHandler
	PhotoHandler  *PhotoHandler
	StatusHandler *StatusHandler
	APIKey        string
	AllowedOrigin string
	// Sessions enables WorkOS session-cookie auth on /admin; nil disables it.
	Sessions *auth.SessionManager
	// AuthHandler serves /auth/*; nil means sign-in is not configured and
	// every /auth route answers 503.
	AuthHandler *AuthHandler
}

// NewRouter builds the chi router with all routes and middleware.
func NewRouter(cfg RouterConfig) *chi.Mux {
	r := chi.NewRouter()

	// Global middleware
	r.Use(middleware.TraceID)
	r.Use(middleware.StructuredLogger)
	r.Use(middleware.RecoveryLogger)
	r.Use(middleware.CORS(cfg.AllowedOrigin))

	// Health
	r.Get("/health", NewHealthHandler(cfg.MongoClient).ServeHTTP)

	// Public post endpoints
	r.Get("/posts", cfg.PostHandler.ListPublished)
	r.Get("/posts/{slug}", cfg.PostHandler.GetBySlug)

	// Public status endpoint
	r.Get("/status", cfg.StatusHandler.ServeHTTP)

	// Sign-in endpoints (WorkOS AuthKit)
	r.Route("/auth", func(r chi.Router) {
		if cfg.AuthHandler == nil {
			r.HandleFunc("/*", authDisabled)
			return
		}
		r.Get("/login", cfg.AuthHandler.Login)
		r.Get("/callback", cfg.AuthHandler.Callback)
		r.Get("/me", cfg.AuthHandler.Me)
		r.Post("/logout", cfg.AuthHandler.Logout)
	})

	// Admin endpoints (API key or WorkOS session cookie required)
	r.Route("/admin", func(r chi.Router) {
		r.Use(middleware.AdminAuth(middleware.AdminAuthConfig{
			APIKey:        cfg.APIKey,
			Sessions:      cfg.Sessions,
			AllowedOrigin: cfg.AllowedOrigin,
		}))

		r.Get("/posts", cfg.PostHandler.ListAll)
		r.Get("/posts/{slug}", cfg.PostHandler.GetAdminBySlug)
		r.Post("/posts", cfg.PostHandler.Create)
		r.Put("/posts/{slug}", cfg.PostHandler.Update)
		r.Delete("/posts/{slug}", cfg.PostHandler.Delete)

		r.Post("/photos", cfg.PhotoHandler.Upload)
		r.Get("/photos", cfg.PhotoHandler.List)
		r.Delete("/photos/*", cfg.PhotoHandler.Delete)
	})

	return r
}
