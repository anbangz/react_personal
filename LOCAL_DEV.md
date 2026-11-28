# Local Development Guide

This guide walks you through running the frontend and backend locally for development.

## Prerequisites

- **Node.js** (for frontend)
- **Go 1.24+** (for backend)
- **mongosh** or **MongoDB Compass** (optional, for browsing the Atlas-backed development databases)
- **AWS credentials and region configuration** on your machine if you want to test local photo uploads, with permission to access the local photo bucket/CDN setup

## Quick Start

### 1. Start the backend

Run from the `backend/` directory:

```bash
MONGODB_URI="mongodb+srv://dbUser:YOUR_PASSWORD@websitecluster.8sqgquq.mongodb.net/anbangz_blog_local" \
API_KEY="your-dev-api-key" \
S3_BUCKET="local-photos.anbangz.me" \
PHOTOS_CDN_URL="https://local-photos.anbangz.me" \
MONGODB_DATABASE="anbangz_blog_local" \
ALLOWED_ORIGIN="http://localhost:8080" \
make run
```

The backend runs at **http://localhost:8081**

> Local photo uploads use the dedicated AWS-backed local photo environment at `local-photos.anbangz.me`, which is separate from both `dev-photos.anbangz.me` and `photos.anbangz.me`.

### 2. Start the frontend (in a new terminal)

Run from the `frontend/` directory:

```bash
npm start
```

The frontend runs at **http://localhost:8080** and makes API requests directly to **http://localhost:8081** in local development.

## Connecting to the Right Database

| Database | Use For | Connection String |
|----------|---------|------------------|
| `anbangz_blog_local` | Local app workflow / local backend dev | Use your MongoDB Atlas URI with `/anbangz_blog_local` |
| `anbangz_blog_dev` | Testing dev environment | Use `/anbangz_blog_dev` |
| `anbangz_blog_prod` | Never locally! | — |

## Local vs Dev vs Prod Photo Infrastructure

| Environment | MongoDB Database | S3 / CDN Target |
|-------------|------------------|-----------------|
| Local | `anbangz_blog_local` | `local-photos.anbangz.me` |
| Dev | `anbangz_blog_dev` | `dev-photos.anbangz.me` |
| Prod | `anbangz_blog_prod` | `photos.anbangz.me` |

For local backend runs, always use the `local-photos.anbangz.me` values so local uploads do not pollute the shared dev photo environment.

## Creating Blog Posts

Use the admin API to create posts:

```bash
curl -X POST http://localhost:8081/admin/posts \
  -H "Content-Type: application/json" \
  -H "X-API-Key: your-dev-api-key" \
  -d '{
    "slug": "my-first-post",
    "title": "My First Post",
    "content": "Hello world! This is my first blog post.",
    "published": true
  }'
```

## Admin Sign-In (WorkOS AuthKit)

The `/admin` UI signs in through WorkOS AuthKit. The Go API runs the whole
login and keeps the WorkOS tokens in a sealed, HttpOnly, SameSite=Lax session
cookie (`__Host-blog_session`, or `blog_session` with `COOKIE_SECURE=false`);
the frontend never sees a token. Without WorkOS config the API
still starts: every `/auth/*` route returns `503 {"error": "sign-in is not
configured on this server"}` and `/admin/*` accepts only `X-API-Key`.

### Endpoints

| Endpoint | What it does |
|----------|--------------|
| `GET /auth/login?returnTo=/admin/...` | Sets a 10-minute state cookie and redirects to AuthKit. `returnTo` must be a path (`/...`, not `//...`), else `/admin`. |
| `GET /auth/callback?code&state` | WorkOS redirects here. A verified email listed in `ADMIN_EMAILS` gets the session cookie and lands on `FRONTEND_URL + returnTo`; anyone else lands on `/admin?error=forbidden`; a bad state or failed exchange lands on `/admin?error=auth_failed`. |
| `GET /auth/me` | `200 {"id","email","firstName","lastName"}` with a valid session, else `401`. |
| `POST /auth/logout` | Clears the cookie; `200 {"logoutUrl": "..."}` (open it to end the WorkOS session), or `""` when there was no session. |

### WorkOS dashboard setup

Use the WorkOS **Staging** environment for local and dev, and **Production** for prod.

1. **Authentication → AuthKit:** enable AuthKit and the sign-in methods you want (for example email + Google).
2. **Redirects → Redirect URIs:** add the callback for each backend that uses that environment:
   - prod: `https://api.anbangz.me/auth/callback`
   - dev: `https://dev-api.anbangz.me/auth/callback`
   - local: `http://localhost:8081/auth/callback`
3. **Redirects → Sign-out redirect:** add the frontend home the API sends after logout (it passes `FRONTEND_URL` as `return_to`, exactly as written):
   - prod: `https://anbangz.me`
   - dev: `https://dev.anbangz.me`
   - local: `http://localhost:8080`
4. **API Keys:** copy the client ID (`client_...`) and an API key (`sk_...`) for each environment.

### Local environment

Add these to the `make run` command from Quick Start:

```bash
WORKOS_CLIENT_ID="client_..." \
WORKOS_API_KEY="sk_test_..." \
WORKOS_REDIRECT_URI="http://localhost:8081/auth/callback" \
SESSION_KEY="$(openssl rand -base64 32)" \
ADMIN_EMAILS="you@example.com" \
FRONTEND_URL="http://localhost:8080" \
COOKIE_SECURE=false \
make run
```

- `ADMIN_EMAILS` is comma-separated and case-insensitive (ASCII only; an invalid entry turns sign-in off). The WorkOS user's email must also be verified. The allowlist is re-checked each time the session refreshes, so removing an email locks that user out within one access-token lifetime.
- `WORKOS_ISSUER` is optional (default `https://api.workos.com/user_management/<client_id>`). Before going live, decode one real staging access token and confirm its `iss` matches.
- `SESSION_KEY` is base64 of 32 random bytes. A fresh key on every start signs you out on restart; export a fixed one to stay signed in.
- `COOKIE_SECURE=false` is only for `http://localhost` (browsers drop `Secure` cookies over plain HTTP). Leave it unset everywhere else.
- `FRONTEND_URL` defaults to `ALLOWED_ORIGIN`.

### Dev and prod (Terraform + Secrets Manager)

Terraform defines the secrets and Lambda env vars; the values are set by hand.

1. Put the values in Secrets Manager (plain-text secrets):
   - `dev/blog-api/workos-api-key`, `prod/blog-api/workos-api-key`: the WorkOS API key (`sk_...`) for that environment.
   - `dev/blog-api/cookie-secret`, `prod/blog-api/cookie-secret`: output of `openssl rand -base64 32` (a different value per environment; rotating it signs everyone out).
   - `dev/blog-api/admin-emails`, `prod/blog-api/admin-emails`: comma-separated admin emails. These live in Secrets Manager, not Terraform, because the repo is public.

   ```bash
   aws secretsmanager put-secret-value --secret-id dev/blog-api/cookie-secret --secret-string "$(openssl rand -base64 32)"
   aws secretsmanager put-secret-value --secret-id dev/blog-api/workos-api-key --secret-string "sk_test_..."
   aws secretsmanager put-secret-value --secret-id dev/blog-api/admin-emails --secret-string "you@example.com"
   ```

2. Set the Terraform variables in `infrastructure-terraform/lambda.tf` (non-secret): `workos_client_id_dev` and `workos_client_id_prod`. While a client ID is empty, or the admin-emails secret has no value, that Lambda serves with sign-in disabled. Never put admin emails in Terraform: the repo is public.
3. The Lambdas already get `WORKOS_REDIRECT_URI` (`https://{dev-,}api.anbangz.me/auth/callback`), `FRONTEND_URL`, and the `*_SECRET_ARN` variables from Terraform, and their IAM roles can read the new secrets.
4. The Lambda reads secrets at cold start; after setting them, redeploy or update the function config so new instances start.

## Verifying Local Photo Configuration

Once the Terraform infrastructure is applied, this should resolve successfully:

```bash
curl -I https://local-photos.anbangz.me
```

If DNS and CloudFront are set up correctly, you should receive an HTTP response from CloudFront rather than a DNS failure.

## Common Issues

- **CORS errors:** Make sure `ALLOWED_ORIGIN=http://localhost:8080` is set when running the backend.
- **Empty posts:** Check you're pointing to the right database (`MONGODB_DATABASE`).
- **Sign-in shows "not configured" (503):** one of the WorkOS variables above is missing; the backend log line `WorkOS sign-in disabled` names it.
- **Sign-in lands on `/admin?error=forbidden`:** the WorkOS user's email isn't in `ADMIN_EMAILS` or isn't verified.
- **Signed in but `/auth/me` is 401 locally:** you are running over `http://` without `COOKIE_SECURE=false`, or the frontend isn't calling with `credentials: "include"`.
- **Auth failures:** First verify the `X-API-Key` header matches the `API_KEY` value you used to start the backend locally. If you are intentionally relying on secret-backed config instead of a directly exported env var, then verify the configured value matches what's in Secrets Manager.

## Testing Production Build Locally

```bash
# Run from backend/ directory
make build  # Outputs to backend/bin/

# Run from frontend/ directory
npm run build && npx serve dist
```

## Other Useful Commands

Run from the respective `frontend/` or `backend/` directory.

| Action | Frontend | Backend |
|--------|----------|---------|
| Dev server | `npm start` | `make run` |
| Production build | `npm run build` | `make build` |
| Tests | `npm test` | `make test` |
| Clean | `npm run clean` | `make clean` |
