# AGENTS.md

Guidelines for AI agents (Claude, Copilot, etc.) working on this codebase.

---

## Project Overview

Personal website for Anbang Zhang with a Go backend API for blog content management. The frontend is a static React SPA deployed to AWS S3 + CloudFront. The backend is a Go Lambda behind API Gateway, using MongoDB Atlas for data and S3 for photo storage.

- **URL:** https://anbangz.me (frontend), https://api.anbangz.me (backend API)
- **Frontend stack:** React 18, TypeScript, Webpack 5, custom CSS (`base.css` + component styles), FontAwesome, react-markdown
- **Backend stack:** Go 1.24, chi router, MongoDB Go driver, AWS Lambda, API Gateway HTTP API
- **Infrastructure:** Terraform-managed AWS (S3, CloudFront, Route53, ACM, CodePipeline, CodeBuild, Lambda, API Gateway, Secrets Manager)
- **Deployment branch:** `master` (CodePipeline triggers via CodeStar Connections GitHub App)

---

## Repository Layout

```
/
├── frontend/
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   ├── webpack.config.js           # Webpack 5 config, output → ./dist/bundle.js
│   ├── index.html                  # HTML template (loads FontAwesome CDN script)
│   └── src/
│       ├── index.tsx               # React entry point
│       ├── App.tsx                 # Router (React Router v6)
│       ├── declarations.d.ts       # TypeScript module declarations
│       ├── api/client.ts           # API client for backend
│       ├── static/images/          # Static assets
│       ├── blog/types.ts           # Blog data types
│       ├── context/
│       │   ├── AuthContext.tsx     # Shared sign-in state (/auth/me) for Navbar + admin
│       │   └── ThemeContext.tsx    # React theme context provider
│       ├── components/
│       │   ├── blog-post/          # BlogPost card component
│       │   ├── lightbox/           # Photo lightbox component
│       │   ├── resume-item/        # Resume item component
│       │   └── secret-bear-run/    # Hidden navbar minigame modal + engine
│       └── views/                  # Page sections (each has its own folder)
│           ├── navbar/
│           ├── home/               # Homepage.tsx aggregates all sections
│           ├── title-banner/
│           ├── this-site/
│           ├── resume/
│           ├── contact-me/
│           ├── footer/
│           ├── blog/               # Blog feed page (/blog route)
│           └── blog-post/          # Individual blog post page (/blog/:slug)
├── backend/
│   ├── go.mod
│   ├── go.sum
│   ├── Makefile
│   ├── cmd/api/main.go             # Lambda + local HTTP entry point
│   ├── cmd/api/authconfig.go       # WorkOS sign-in config loading (optional; disabled when absent)
│   └── internal/
│       ├── auth/                   # WorkOS session core: sealed cookie, JWKS verifier, SessionManager, WorkOS adapter
│       │   └── authtest/           # Test helpers: fake JWKS, token minting, fake refresher
│       ├── model/post.go           # Post, Photo structs
│       ├── repository/
│       │   ├── post.go             # PostRepository interface + MongoDB impl
│       │   └── post_test.go        # Repository tests
│       ├── service/
│       │   ├── post.go             # Post CRUD business logic
│       │   ├── post_test.go        # Post service tests
│       │   ├── photo.go            # S3 photo operations
│       │   └── photo_test.go       # Photo service tests
│       ├── handler/
│       │   ├── router.go           # Chi router wiring
│       │   ├── auth.go             # /auth/login, /auth/callback, /auth/me, /auth/logout (WorkOS AuthKit)
│       │   ├── health.go           # GET /health
│       │   ├── post.go             # Post endpoints
│       │   └── photo.go            # Photo endpoints
│       ├── middleware/
│       │   ├── auth.go             # AdminAuth: X-API-Key or WorkOS session cookie (+ Origin check)
│       │   └── cors.go             # CORS middleware
└── infrastructure-terraform/       # All AWS infrastructure as Terraform HCL
    ├── main.tf                     # S3, CloudFront, Route53, ACM, remote state backend
    ├── versions.tf                 # Terraform/provider versions, S3 backend config
    ├── codepipeline.tf             # Frontend CI/CD pipeline (Source → Build → Deploy)
    ├── codepipeline-backend.tf     # Backend CI/CD pipeline (Source → Build → Deploy)
    ├── codebuild.tf                # Frontend build project
    ├── codebuild-backend.tf        # Backend build + deploy projects
    ├── codebuild-terraform.tf      # Terraform apply build project + IAM role
    ├── lambda.tf                   # Lambda functions + IAM roles
    ├── api-gateway.tf              # API Gateway HTTP APIs + custom domains
    ├── s3-photos.tf                # Photo S3 buckets + CloudFront distributions
    ├── mongodb-secrets.tf          # Secrets Manager secrets
    ├── buildspec.yml               # Frontend build steps
    ├── buildspec-backend-build.yml # Backend Go compile steps
    ├── buildspec-backend-deploy.yml # Backend Lambda deploy steps
    ├── buildspec-terraform-plan.yml   # Terraform plan steps
    ├── buildspec-terraform-apply.yml  # Terraform apply steps
    └── buildspec-invalidate-cache.yml # CloudFront cache invalidation
```

---

## Development Commands

### Frontend

```bash
cd frontend && npm start          # Dev server on http://localhost:8080 (hot reload)
cd frontend && npm run start:agent # Agent/worktree dev server on an automatically selected free port; use the printed Loopback URL
cd frontend && npm run build      # Production webpack build → ./dist/
cd frontend && npm run clean      # Remove node_modules and dist
cd frontend && npm run clean-build  # Full clean install + production build
cd frontend && npm test           # Run frontend Jest tests
```

### Backend

```bash
cd backend && make build    # Compile Go binary for Lambda (linux/amd64)
cd backend && make run      # Run local dev server on :8081
cd backend && make test     # Run Go tests
```

### CLI Tools

- **GitHub CLI (`gh`)** may not be on the default shell `$PATH`. Run `which gh` first; if not found, try `/opt/homebrew/bin/gh` (Apple Silicon macOS) or `/usr/local/bin/gh` (Intel macOS).

> The frontend is a static site with no `.env` file. The backend requires environment variables (`MONGODB_URI`, `API_KEY`, `S3_BUCKET`, `PHOTOS_CDN_URL`) — set these locally for `make run`. Admin sign-in via WorkOS is optional and needs `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_REDIRECT_URI`, `SESSION_KEY`, `ADMIN_EMAILS` (plus `COOKIE_SECURE=false` on http://localhost); see `LOCAL_DEV.md` → "Admin Sign-In". Missing WorkOS config never stops startup: `/auth/*` returns 503 and `/admin/*` accepts only `X-API-Key`.
>
> Backend repository integration tests (`backend/internal/repository/post_test.go`) use the fixed MongoDB database `anbangz_blog_test` and a unique per-run collection named `posts_test_<timestamp>`. The Mongo user behind `MONGODB_URI` therefore needs access to `anbangz_blog_test`, but does not need permission to create brand-new databases.

---

## Key Constraints & Conventions

### Language & Tooling
- **TypeScript** is required for all source files in `frontend/src/`. No plain `.js` files.
- `noImplicitAny: true` — all types must be explicit.
- React 18 patterns are in use. Hooks are supported; class components should be avoided for new code.
- **React Router v6** — use `<Routes>` and `<Route>`, not the v5 `<Switch>` pattern.
- The frontend uses custom CSS primitives in `frontend/src/base.css` (`.section`, `.container`, `.button`) plus co-located component styles. There is no Bulma runtime dependency.
- FontAwesome icons are available via `@fortawesome/react-fontawesome`.
- See `frontend/DESIGN_SYSTEM.md` for the full frontend design system, color tokens, component patterns, and theming conventions.
- Indentation: 2 spaces (set in `.vscode/settings.json`).

### Backend (Go)
- The backend builds with **Go 1.24** in CodeBuild (`infrastructure-terraform/buildspec-backend-build.yml`), and PR checks read the version from `backend/go.mod`. `go get <module>@latest` can silently raise the `go` directive in `go.mod` (for example `keyfunc/v3` after v3.8.0 requires Go 1.25). Pin versions explicitly and confirm with `GOTOOLCHAIN=go1.24.0 go test ./...` before committing dependency changes.
- `golang-jwt/jwt/v5` joins claim-validation errors, so a token with a wrong issuer *and* an expired `exp` still matches `errors.Is(err, jwt.ErrTokenExpired)`. Validate `iss`/`client_id` yourself before treating an error as "expired, refresh it" (see `backend/internal/auth/verifier.go`).
- API Gateway (HTTP API) → Lambda rejects request bodies of about 5 MB or more with `413` before the handler runs. Anything that uploads files through the API must stay under that, or upload straight to S3 with a presigned URL.

### Component Structure
- Views (page sections) live in `frontend/src/views/<section-name>/`.
- Reusable UI components live in `frontend/src/components/`.
- `Homepage.tsx` imports and renders all sections — add new sections there.
- Each section that needs its own styles gets a co-located `.css` file.
- **Static images** in `frontend/src/static/images/` are imported by multiple components (TitleBanner, Resume, Navbar, SecretBearRun). Do not delete images without checking all import references first (`portrait.jpg` is used by TitleBanner; `amazon-scout.jpg` is used by Resume; `bear.png` is used by Navbar and SecretBearRun). Other images present: `amazon-logo.jpg`, `berkeley-seal.jpg`, `riptide-logo.jpg`.

### Styling
- Prefer existing shared primitives in `frontend/src/base.css` and scoped component CSS.
- Do not introduce CSS-in-JS or additional CSS frameworks.
- Custom CSS files are co-located with their component.

### Infrastructure
- All AWS infrastructure is managed by **Terraform** in `infrastructure-terraform/`.
- Do not create or modify AWS resources manually or via CDK/CloudFormation.
- Terraform state is stored remotely in S3 (`terraform-state-anbangzme`) with DynamoDB locking (`terraform-state-lock`). Do not modify state manually.
- GitHub access is managed via **AWS CodeStar Connections** (GitHub App), not OAuth tokens.
- Never hardcode credentials or ARNs that belong to external accounts.
- For `aws_codebuild_project` resources that use `source { type = "CODEPIPELINE" }`, set `buildspec` to a repository path string (for example `infrastructure-terraform/buildspec-terraform-plan.yml`) instead of `file(...)`; inline `file(...)` content can become stale in the CodeBuild project and diverge from YAML committed in Git.
- In CodeBuild buildspec commands, avoid plain `cd /tmp && ...` because it mutates the working directory for later commands; use a subshell `(cd /tmp && ...)` and prefer absolute paths like `$CODEBUILD_SRC_DIR/...` in later Terraform commands.
- Terraform plans that reference local files via functions like `filebase64sha256(...)` (for example Lambda zip placeholders) will fail in CodeBuild if those files are gitignored. Generate required placeholder artifacts inside `buildspec-terraform-plan.yml` and `buildspec-terraform-apply.yml` before running `terraform init/plan/apply`.
- If Terraform apply updates `TerraformCodeBuildPolicy` and also needs newly-added permissions in the same run, CodeBuild may still run with stale permissions. As a bootstrap safety valve, grant a minimal temporary inline policy in Terraform plan/apply buildspecs before running Terraform (for example `lambda:GetFunctionCodeSigningConfig`, API Gateway service-linked role creation, and CloudFront OAC actions).
- In `CodePipeline` deploy stages that consume a built artifact, if the `CodeBuild` project `source { type = "CODEPIPELINE"; buildspec = "..." }` points to a repository file, include both `source_output` and `build_output` as `input_artifacts`; otherwise CodeBuild can fail with `YAML_FILE_ERROR ... buildspec ... no such file`.
- When a CodePipeline CodeBuild action has multiple `input_artifacts`, set `PrimarySource` to the artifact that contains the buildspec path (for example `source_output`) to avoid `ConfigurationError: No primary source specified in job configuration`.
- In deploy buildspecs that consume a build artifact from a secondary CodePipeline input, reference files with `$CODEBUILD_SRC_DIR_<artifactName>/...` (for example `$CODEBUILD_SRC_DIR_build_output/function.zip`) rather than relative paths from the primary source directory.
- To restrict CodePipeline runs by changed file paths for `CodeStarSourceConnection`, use `pipeline_type = "V2"` with a `trigger { git_configuration { push { file_paths { ... }}}}` block and set the source action `DetectChanges = "false"` so unfiltered default change detection does not trigger extra runs.
- If Terraform creates or manages `aws_cloudfront_cache_policy`, the Terraform apply role (`TerraformCodeBuildRole`) must include cache-policy permissions (`cloudfront:CreateCachePolicy`, `GetCachePolicy`, `GetCachePolicyConfig`, `UpdateCachePolicy`, `DeleteCachePolicy`, `ListCachePolicies`) in addition to distribution permissions.
- If Terraform updates an `aws_codepipeline` source action that uses CodeStar Connections, the Terraform apply role (`TerraformCodeBuildRole`) must allow both `codestar-connections:UseConnection` and `codestar-connections:PassConnection` on the connection ARN.
- When adding new IAM permissions to `TerraformCodeBuildRole`, resources that need those permissions in the same apply can fail if Terraform runs them in parallel; add `depends_on = [aws_iam_role_policy.TerraformCodeBuildPolicy]` to affected resources (for example `aws_cloudfront_cache_policy` and `aws_codepipeline`) to force policy update ordering.
- IAM propagation can still lag even with `depends_on` ordering. If a single apply both updates `TerraformCodeBuildPolicy` and uses the new permissions (for example `codepipeline:UpdatePipeline` requiring `codestar-connections:PassConnection`), gate those resources behind a short propagation wait (for example a `terraform_data` resource with `local-exec` `sleep`) and depend on that gate.
- This account's CloudFront distribution is on a pricing plan subscription that requires a WAF web ACL attachment. Do not remove or replace `web_acl_id`; keep it unchanged (for example with `lifecycle { ignore_changes = [web_acl_id] }`) unless you explicitly manage the required ACL.
- This account's CloudFront pricing plan also rejects attaching **custom cache policies** to a distribution (`InvalidArgument: Distributions with the Free pricing plan can't have ... Custom cache policy`). Keep `default_cache_behavior` on an AWS-managed cache policy ID (for example `Managed-CachingOptimized`, `658327ea-f89d-4fab-a63d-7e88639e58f6`) or use legacy forwarding settings.

### Deployment
- Merging to the `master` branch triggers the app pipeline automatically; the Terraform pipeline triggers only when files under `infrastructure-terraform/**` change.
- GitHub Actions PR checks run on all pull requests via `.github/workflows/pr-checks.yml`; they validate the `frontend` build, `frontend` unit tests, `backend` `make test`, and `backend` `make build`.
- The PR `backend-test` job explicitly clears `MONGODB_URI` so the Mongo-backed repository integration test skips and the check stays limited to the repo's unit-test-safe coverage.
- **App pipeline** (`PersonalWebsitePipeline`): **Source → Build → Deploy** — builds the React app and deploys to S3.
- **Backend pipeline** (`BackendAPIPipeline`): **Source → Build → DeployDev → DeployProd** — compiles the Go binary and deploys to Lambda. Triggers only when files under `backend/**` change.
- **Terraform pipeline** (`TerraformInfrastructurePipeline`): **Source → Plan → Apply** — runs `terraform plan` and then `terraform apply`.
- CloudFront serves the site. After infrastructure changes that affect cached assets, a CloudFront invalidation may be needed (`aws cloudfront create-invalidation --distribution-id <ID> --paths "/*"`).

---

## What Doesn't Exist Yet (Do Not Assume)

- No frontend browser automation/E2E suite in CI yet. Frontend unit/component tests exist and can be run locally with `cd frontend && npm test`.
- No form submission handler (the contact section links to email only).
- No full-resolution blog photos. The admin editor resizes every upload in the browser to a 2048px long edge as JPEG (`frontend/src/admin/resizeImage.ts`) because API Gateway → Lambda rejects bodies of about 5 MB or more with 413, and originals are never stored. The planned fix is presigned S3 PUT uploads (a new admin endpoint plus bucket CORS in `s3-photos.tf`) with display-size derivatives.
- The navbar shows auth status from `AuthProvider` (`frontend/src/context/AuthContext.tsx`): a user-icon **Sign in** for visitors, and an **Admin** link plus **Sign out** once signed in (only `ADMIN_EMAILS` can get a session, so signed in means admin). To keep anonymous visitors from calling `/auth/me`, the session is checked only on `/admin` or when the `localStorage` hint `auth:signedInHint` is set (set when sign-in starts or succeeds, cleared on 401 or sign-out). Tests that render `AppContent` see two Sign in buttons (navbar + admin page); scope queries to `.app-layout__body` or the `navigation` role. The admin itself lives at the `/admin` route (lazy `admin` chunk under `frontend/src/admin/`): post list, editor with live preview and photo upload, and draft preview at `/admin/preview/:slug`. Auth: `GET /auth/login` → WorkOS AuthKit → `GET /auth/callback` sets a sealed HttpOnly, SameSite=Lax `__Host-blog_session` cookie (`blog_session` when `COOKIE_SECURE=false`) for verified emails in `ADMIN_EMAILS`; `GET /auth/me` and `POST /auth/logout` complete the flow. `/admin/*` accepts that cookie (cookie-authenticated POST/PUT/DELETE need `Origin == ALLOWED_ORIGIN`) or the `X-API-Key` header for curl/scripts.
- No Storybook or component documentation.
- WorkOS secrets (`{dev,prod}/blog-api/workos-api-key`, `{dev,prod}/blog-api/cookie-secret`, `{dev,prod}/blog-api/admin-emails`) are defined in Terraform but their values are set by hand (the admin allowlist is a secret because the repo is public). `workos_client_id_dev` points at the WorkOS "react_web Staging" environment, which also serves local dev; `workos_client_id_prod` points at the WorkOS "Production" environment. A Lambda with an empty client ID or unset secrets runs with sign-in disabled.
- MongoDB Atlas and Secrets Manager values are not yet populated — the infrastructure is defined in Terraform but requires manual setup (see Post-Implementation Manual Steps in the plan).

---

## Adding New Features

1. Create a new view folder under `frontend/src/views/<feature>/` with a `.tsx` and optional `.css` file.
2. Add the component to `frontend/src/views/home/Homepage.tsx`.
3. Add a route in `frontend/src/App.tsx` if it needs its own URL path.
4. Update `Navbar.tsx` if it should appear in navigation.
5. Run `cd frontend && npm run start:agent` when working as an agent in a worktree, or `cd frontend && npm start` otherwise, to verify locally before pushing.

---

## Infrastructure Changes

1. Edit the relevant `.tf` file in `infrastructure-terraform/`.
2. Run `terraform plan` locally to review changes before pushing.
3. Merge to `master` — the CodePipeline Terraform stage will run `terraform apply` automatically.
4. Do not run `terraform destroy` without explicit user confirmation.

---

## Branching Workflow

- Whenever starting a new piece of work, create a git worktree that builds off the latest version of `origin/master`:

  ```bash
  git fetch origin
  git worktree add -b <branch-name> .worktrees/<branch-name> origin/master
  ```

  Work inside that worktree for the duration of the task. This keeps the main working directory clean and ensures every branch starts from the current state of `origin/master`.

  **Worktree discipline:**
  - After creating a worktree, ALL project file edits, reads, and shell commands that touch project files must use the worktree path (`.worktrees/<branch-name>/`).
  - Do not read from or write to files in the main working directory (`frontend/`, `backend/`, `AGENTS.md`, etc.) once a worktree is in use for the current task.
  - Non-project configuration (e.g., `~/.config/opencode/opencode.json`) can be edited from the main directory, but explicitly confirm the context switch.
  - Use absolute paths in tool calls when operating on worktree files, or run bash commands with `workdir="/Users/anbang/react_personal/.worktrees/<branch-name>"`.
  - A new worktree has no `frontend/node_modules`. Run `npm ci` in its `frontend/` before testing; running Jest against another checkout's stale modules fails with errors like `Preset ts-jest not found`.

- `docs/*` is gitignored. Plans, specs, and notes written under `docs/` stay local and never get committed. Put anything that must ship in a tracked file such as `AGENTS.md`, `LOCAL_DEV.md`, or `frontend/DESIGN_SYSTEM.md`.

- When working on a long-lived branch, periodically rebase onto `origin/master` to stay up to date and reduce merge conflicts.

---

## Out of Scope for Agents

- Do not modify Terraform remote state directly (S3 bucket or DynamoDB lock table).
- Do not change the deployment branch from `master` without confirming with the user.
- Do not add dependencies that require a backend server (e.g., Express, databases) to the frontend.
- Do not introduce additional CSS frameworks (Bulma, Tailwind, etc.) unless explicitly requested.
- Do not attempt to run `terraform` commands unless the user explicitly asks.

---

## Code Review Workflow

After generating or modifying code, agents must verify correctness before committing:

1. **Build** — run `cd frontend && npm run build` (or start the dev server) and confirm zero errors.
2. **Visual check** — start the dev server (`cd frontend && npm run start:agent` when working as an agent in a worktree; otherwise `cd frontend && npm start`) and verify the affected UI renders as expected in a browser.
3. **Self-review** — read every file that was created or changed and audit for:
   - Correctness (logic errors, off-by-one, missing guards)
   - React patterns (stable references for `useEffect` deps via `useCallback`/`useMemo`, correct hook dependency arrays)
   - Accessibility (`aria-*` attributes, `role`, `dateTime` on `<time>`, `alt` on images, `rel="noopener noreferrer"` on `target="_blank"` links)
   - TypeScript hygiene (no `any`, explicit types, `as const` for literal unions)
   - Dead/redundant code (unused imports, unnecessary `/index` suffixes, stale comments)
4. **Report findings** to the user, grouped by severity (breaking → medium → minor → cosmetic).
5. **Fix** any issues found before asking the user to merge or deploy.

---

## Maintaining This File

This file is a living document. When you discover something during a session that would have saved you time if you'd known it upfront — a CLI quirk, a non-obvious project convention, a gotcha with the infrastructure — **update this file** as part of your work. Examples:

- A tool or binary that lives at an unexpected path
- An AWS resource naming convention or IAM permission nuance
- A build step that behaves differently than expected
- A new file or directory that future agents should know about

Keeping `AGENTS.md` current prevents the same lessons from being relearned across sessions.
