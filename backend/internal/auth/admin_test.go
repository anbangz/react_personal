package auth_test

import (
	"testing"

	"github.com/anbangz/react_personal/backend/internal/auth"
)

func TestNormalizeEmail(t *testing.T) {
	ok := map[string]string{
		"admin@example.com": "admin@example.com",
		"Admin@Example.COM": "admin@example.com",
	}
	for in, want := range ok {
		if got, valid := auth.NormalizeEmail(in); !valid || got != want {
			t.Errorf("NormalizeEmail(%q) = %q, %v; want %q", in, got, valid, want)
		}
	}
	bad := []string{
		"",
		" admin@example.com",
		"admin@example.com ",
		"admin@example.com\n",
		"ad min@example.com",
		"admin@exa\tmple.com",
		"admin@example.com\u00a0", // no-break space
		"admin\u2003@example.com", // em space
		"admin@example.com\u3000", // ideographic space
		"admın@example.com",       // dotless i: would ToLower/ToUpper-fold to ASCII elsewhere
		"ADMİN@example.com",       // dotted capital I
		"admin@exam\u0000ple.com",
		"admin@exam\x7fple.com",
	}
	for _, in := range bad {
		if got, valid := auth.NormalizeEmail(in); valid {
			t.Errorf("NormalizeEmail(%q) = %q, valid; want rejected", in, got)
		}
	}
}

func TestNewAllowlist_RejectsInvalidAndEmptyEntries(t *testing.T) {
	for name, emails := range map[string][]string{
		"empty":           nil,
		"inner space":     {"admin@example.com", "bad email@example.com"},
		"surrounding":     {" admin@example.com"},
		"non-ascii":       {"admın@example.com"},
		"unicode space":   {"admin@example.com\u00a0"},
		"blank entry":     {""},
		"only whitespace": {"   "},
	} {
		if _, err := auth.NewAllowlist(emails); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
}

func TestAllowlist_Allows(t *testing.T) {
	a, err := auth.NewAllowlist([]string{"Admin@Example.com", "second@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	allowed := []auth.User{
		{Email: "admin@example.com", EmailVerified: true},
		{Email: "ADMIN@EXAMPLE.COM", EmailVerified: true},
		{Email: "second@example.com", EmailVerified: true},
	}
	for _, u := range allowed {
		if !a.Allows(u) {
			t.Errorf("expected %+v to be allowed", u)
		}
	}
	refused := []auth.User{
		{Email: "admin@example.com", EmailVerified: false},
		{Email: "stranger@example.com", EmailVerified: true},
		{Email: "", EmailVerified: true},
		{Email: " admin@example.com", EmailVerified: true},
		{Email: "admin@example.com\u00a0", EmailVerified: true},
		{Email: "admın@example.com", EmailVerified: true},
	}
	for _, u := range refused {
		if a.Allows(u) {
			t.Errorf("expected %+v to be refused", u)
		}
	}
	if (auth.Allowlist{}).Allows(auth.User{Email: "admin@example.com", EmailVerified: true}) {
		t.Error("the zero allowlist must allow nobody")
	}
}
