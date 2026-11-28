################################################################################
# Secrets Manager — Backend API secrets
################################################################################

resource "aws_secretsmanager_secret" "DevBackendMongoDBURI" {
  name        = "dev/blog-api/mongodb-uri"
  description = "MongoDB Atlas connection URI for the dev blog API"
}

resource "aws_secretsmanager_secret" "ProdBackendMongoDBURI" {
  name        = "prod/blog-api/mongodb-uri"
  description = "MongoDB Atlas connection URI for the prod blog API"
}

resource "aws_secretsmanager_secret" "DevBackendAPIKey" {
  name        = "dev/blog-api/api-key"
  description = "Admin API key for the dev blog API"
}

resource "aws_secretsmanager_secret" "ProdBackendAPIKey" {
  name        = "prod/blog-api/api-key"
  description = "Admin API key for the prod blog API"
}

# WorkOS AuthKit sign-in for the admin UI. Values are set manually (see
# LOCAL_DEV.md). Until a value exists the Lambda serves with cookie sign-in
# disabled and keeps accepting X-API-Key.

resource "aws_secretsmanager_secret" "DevBackendWorkOSAPIKey" {
  name        = "dev/blog-api/workos-api-key"
  description = "WorkOS API key (sk_...) for the dev blog API admin sign-in"
}

resource "aws_secretsmanager_secret" "ProdBackendWorkOSAPIKey" {
  name        = "prod/blog-api/workos-api-key"
  description = "WorkOS API key (sk_...) for the prod blog API admin sign-in"
}

resource "aws_secretsmanager_secret" "DevBackendCookieSecret" {
  name        = "dev/blog-api/cookie-secret"
  description = "Base64 of 32 random bytes that seals the dev blog API session cookie"
}

resource "aws_secretsmanager_secret" "ProdBackendCookieSecret" {
  name        = "prod/blog-api/cookie-secret"
  description = "Base64 of 32 random bytes that seals the prod blog API session cookie"
}

# The admin allowlist is personal data and this repo is public, so it lives in
# Secrets Manager rather than in Terraform variables.

resource "aws_secretsmanager_secret" "DevBackendAdminEmails" {
  name        = "dev/blog-api/admin-emails"
  description = "Comma-separated verified emails allowed to sign in to the dev blog admin"
}

resource "aws_secretsmanager_secret" "ProdBackendAdminEmails" {
  name        = "prod/blog-api/admin-emails"
  description = "Comma-separated verified emails allowed to sign in to the prod blog admin"
}
