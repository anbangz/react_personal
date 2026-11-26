package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func readTF(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "infrastructure-terraform", name))
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	return string(b)
}

// tfBlock returns the body of `resource "<typ>" "<name>" {` up to its closing
// brace at column 0.
func tfBlock(t *testing.T, src, typ, name string) string {
	t.Helper()
	re := regexp.MustCompile(`(?ms)^resource "` + regexp.QuoteMeta(typ) + `" "` + regexp.QuoteMeta(name) + `" \{\n(.*?)^\}`)
	m := re.FindStringSubmatch(src)
	if m == nil {
		t.Fatalf("resource %s.%s not found", typ, name)
	}
	return m[1]
}

var spaces = regexp.MustCompile(`\s+`)

// squash collapses whitespace runs so terraform fmt alignment doesn't matter.
func squash(s string) string { return spaces.ReplaceAllString(s, " ") }

// R5: Terraform defines the WorkOS secrets, Lambda env, and IAM read access
// for dev and prod, using the env names loadAuth reads.
func TestTerraform_DefinesWorkOSSecretsEnvAndIAM(t *testing.T) {
	secrets := readTF(t, "mongodb-secrets.tf")
	lambda := readTF(t, "lambda.tf")

	for _, env := range []struct{ prefix, lower, fn, policy, apiHost, frontHost string }{
		{"Dev", "dev", "DevBackendAPIHandler", "DevBackendAPILambdaPolicy", "dev-api.", "dev."},
		{"Prod", "prod", "BackendAPIHandler", "BackendAPILambdaPolicy", "api.", ""},
	} {
		apiKeySecret := env.prefix + "BackendWorkOSAPIKey"
		cookieSecret := env.prefix + "BackendCookieSecret"
		adminSecret := env.prefix + "BackendAdminEmails"
		if !strings.Contains(tfBlock(t, secrets, "aws_secretsmanager_secret", adminSecret), `"`+env.lower+`/blog-api/admin-emails"`) {
			t.Errorf("%s: wrong name", adminSecret)
		}
		if !strings.Contains(tfBlock(t, secrets, "aws_secretsmanager_secret", apiKeySecret), `"`+env.lower+`/blog-api/workos-api-key"`) {
			t.Errorf("%s: wrong name", apiKeySecret)
		}
		if !strings.Contains(tfBlock(t, secrets, "aws_secretsmanager_secret", cookieSecret), `"`+env.lower+`/blog-api/cookie-secret"`) {
			t.Errorf("%s: wrong name", cookieSecret)
		}

		fn := squash(tfBlock(t, lambda, "aws_lambda_function", env.fn))
		for _, want := range []string{
			"WORKOS_CLIENT_ID",
			`ADMIN_EMAILS              = "PLACEHOLDER_SET_VIA_SECRETS"`,
			"ADMIN_EMAILS_SECRET_ARN   = aws_secretsmanager_secret." + adminSecret + ".arn",
			`WORKOS_REDIRECT_URI       = "https://` + env.apiHost + `${var.website_domain}/auth/callback"`,
			`FRONTEND_URL              = "https://` + env.frontHost + `${var.website_domain}"`,
			`WORKOS_API_KEY            = "PLACEHOLDER_SET_VIA_SECRETS"`,
			"WORKOS_API_KEY_SECRET_ARN = aws_secretsmanager_secret." + apiKeySecret + ".arn",
			`SESSION_KEY               = "PLACEHOLDER_SET_VIA_SECRETS"`,
			"SESSION_KEY_SECRET_ARN    = aws_secretsmanager_secret." + cookieSecret + ".arn",
		} {
			if !strings.Contains(fn, squash(want)) {
				t.Errorf("%s env missing %q", env.fn, want)
			}
		}

		policy := tfBlock(t, lambda, "aws_iam_role_policy", env.policy)
		for _, s := range []string{apiKeySecret, cookieSecret, adminSecret} {
			if !strings.Contains(policy, "aws_secretsmanager_secret."+s+".arn") {
				t.Errorf("%s does not grant GetSecretValue on %s", env.policy, s)
			}
		}
	}

	if strings.Contains(lambda, "var.admin_emails") {
		t.Error("admin emails must come from Secrets Manager, not a Terraform variable (the repo is public)")
	}
}
