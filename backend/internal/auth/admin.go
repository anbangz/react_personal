package auth

import (
	"context"
	"errors"
	"fmt"
)

// UserLookup loads a user's profile by WorkOS user id (*WorkOSClient
// implements it). Errors wrap ErrProviderRejected when WorkOS refuses the
// request (e.g. the user no longer exists); any other error is transient.
type UserLookup interface {
	GetUser(ctx context.Context, userID string) (User, error)
}

// Allowlist is the set of admin emails (ADMIN_EMAILS). The zero value allows
// nobody.
type Allowlist struct {
	emails map[string]struct{}
}

// NewAllowlist builds an allowlist. Every entry must pass NormalizeEmail and
// at least one is required, so a typo fails loudly instead of locking out or
// letting in the wrong account.
func NewAllowlist(emails []string) (Allowlist, error) {
	if len(emails) == 0 {
		return Allowlist{}, errors.New("admin allowlist is empty")
	}
	set := make(map[string]struct{}, len(emails))
	for i, e := range emails {
		n, ok := NormalizeEmail(e)
		if !ok {
			return Allowlist{}, fmt.Errorf("admin email #%d is not a plain ASCII email without whitespace", i+1)
		}
		set[n] = struct{}{}
	}
	return Allowlist{emails: set}, nil
}

// Allows reports whether u has a verified email on the allowlist.
func (a Allowlist) Allows(u User) bool {
	if !u.EmailVerified {
		return false
	}
	e, ok := NormalizeEmail(u.Email)
	if !ok {
		return false
	}
	_, ok = a.emails[e]
	return ok
}

func (a Allowlist) empty() bool { return len(a.emails) == 0 }

// NormalizeEmail lower-cases an email using ASCII rules only. It rejects
// (ok=false) an empty email or one with any byte outside printable ASCII,
// which covers whitespace anywhere (including Unicode spaces) and non-ASCII
// letters whose Unicode case folding could make two different emails match.
func NormalizeEmail(e string) (normalized string, ok bool) {
	if e == "" {
		return "", false
	}
	b := make([]byte, len(e))
	for i := 0; i < len(e); i++ {
		c := e[i]
		if c <= ' ' || c >= 0x7f {
			return "", false
		}
		if 'A' <= c && c <= 'Z' {
			c += 'a' - 'A'
		}
		b[i] = c
	}
	return string(b), true
}
