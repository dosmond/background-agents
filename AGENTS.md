# AGENTS.md

Open-Inspect is a background coding agent system that spawns sandboxed dev environments to work on
GitHub repositories. Single-tenant design. Stack: Cloudflare Workers (TypeScript), Modal (Python),
Next.js (React), Terraform.

## Architecture

Three tiers connected by WebSockets:

1. **Web Client** (Next.js on Vercel) — UI with GitHub OAuth, session dashboard, real-time streaming
2. **Control Plane** (Cloudflare Workers + Durable Objects) — session lifecycle, WebSocket hub,
   GitHub/auth integration. Each session is a Durable Object with SQLite storage. Uses D1 for the
   session index, repo metadata, environments, and encrypted secrets.
3. **Data Plane** (Modal, Python) — sandboxed environments running coding agents. Manages sandbox
   creation, snapshots, and repository/environment image builds.

**Bot integrations** — all Cloudflare Workers using Hono:

- `slack-bot` — Slack messages → coding sessions
- `github-bot` — PR review assignments and @mention commands
- `linear-bot` — Linear agent webhooks → coding sessions

**Data flow**: User prompt → web client → control plane DO (WebSocket) → Modal sandbox → streaming
events back through the same WebSocket chain.

### Package Dependency Graph

```
@open-inspect/shared  ←  control-plane, web, slack-bot, github-bot, linear-bot
@open-inspect/control-plane  ←  preview
@open-inspect/budget-advisor  ←  control-plane, preview
```

**Build `@open-inspect/shared` first** whenever you change shared types. Other packages import from
it at build time.

## Package Overview

| Package          | Lang / Framework                   | Purpose                                                     |
| ---------------- | ---------------------------------- | ----------------------------------------------------------- |
| `shared`         | TypeScript                         | Shared types, auth utilities, model definitions             |
| `control-plane`  | TypeScript / CF Workers + DO       | Session management, WebSocket streaming, GitHub integration |
| `web`            | TypeScript / Next.js 16 + React 19 | User-facing dashboard, OAuth, real-time UI                  |
| `slack-bot`      | TypeScript / CF Workers + Hono     | Slack event handler, session creation                       |
| `github-bot`     | TypeScript / CF Workers + Hono     | PR review and @mention webhook handler                      |
| `linear-bot`     | TypeScript / CF Workers + Hono     | Linear agent webhook handler                                |
| `budget-advisor` | TypeScript / Hono                  | Budget, an internal app: Plaid-fed ledger and its API       |
| `preview`        | TypeScript / Node + Playwright     | Authenticated local preview of web + control plane (dev)    |
| `modal-infra`    | Python 3.12 / Modal + FastAPI      | Sandbox lifecycle, WebSocket bridge to control plane        |

## Common Commands

```bash
# Install & build
npm install
npm run build                                    # all packages
npm run build -w @open-inspect/shared            # shared only (build first!)

# Lint & format
npm run lint:fix                                 # oxlint + Prettier fix
npm run format                                   # Prettier only
npm run typecheck                                # tsc across all TS packages

# Tests — TypeScript (Vitest)
npm test -w @open-inspect/control-plane          # unit tests (node env)
npm run test:integration -w @open-inspect/control-plane  # integration (workerd/Miniflare + real D1)
npm test -w @open-inspect/web
npm test -w @open-inspect/github-bot
npm test -w @open-inspect/slack-bot
npm test -w @open-inspect/linear-bot
npm test -w @open-inspect/budget-advisor                 # unit
npm run test:integration -w @open-inspect/budget-advisor # integration (workerd + real D1)

# Tests — Python (pytest)
cd packages/modal-infra && pytest tests/ -v

# Python linting
cd packages/modal-infra && ruff check --fix && ruff format
```

## Testing

For frontend verification without OAuth or production credentials, use the
[authenticated local preview](docs/verification/authenticated-preview.md):
`npm run preview -- --browser agent-browser`. Keep its foreground process alive through your
terminal's persistent session handle, use its named browser context, and stop that owned process
when finished. Any browser, including a person's own or another agent-browser session, signs in with
the per-persona sign-in links it prints. `npm run test:preview` runs the preview's contract tests
and its real-stack browser regressions. Do not invent a login bypass, copy production cookies, or
mock first-party APIs.

Mobile app changes (`apps/mobile`) must be checked in an iOS simulator or Android emulator when one
is available, not only with unit tests. See
[apps/mobile/AGENTS.md](apps/mobile/AGENTS.md#test-changes-in-a-simulator).

All TypeScript packages use **Vitest**; Python uses **pytest** + pytest-asyncio.

### Test file locations

- **control-plane unit**: co-located as `src/**/*.test.ts` — run in Node environment
- **control-plane integration**: separate `test/integration/*.test.ts` — run in workerd via
  `@cloudflare/vitest-plugin` with real D1 bindings
- **web, slack-bot, linear-bot**: co-located `src/**/*.test.ts`
- **github-bot**: separate `test/*.test.ts`
- **budget-advisor**: co-located unit tests; integration tests in `test/integration/` run in workerd
  against its own migrations, with Plaid faked
- **modal-infra**: `tests/test_*.py`

### Control-plane integration tests

These run inside a real `workerd` runtime with Miniflare, using the `cloudflareTest()` plugin from
`@cloudflare/vitest-plugin`. Important:

- Integration tests share one D1 instance — use `cleanD1Tables()` or equivalent cleanup in
  `beforeEach`/`afterEach` to avoid cross-test pollution
- D1 migrations from `terraform/d1/migrations/` are applied automatically via
  `test/integration/apply-migrations.ts`
- Helpers in `test/integration/helpers.ts`: `initSession()`, `queryDO()`, `seedEvents()`

## Internal apps

This repository is also a monorepo for the owner's internal apps. Budget (`packages/budget-advisor`)
is the first. Each internal app:

- Is its own package with no build step: `exports` point at its TypeScript sources, and the control
  plane's bundle compiles it. It exports a Hono app (`createBudgetApi()`) that takes its
  dependencies (database, queue, clock, external clients) from the host, so it runs on both the
  Cloudflare and the Node host.
- Has its own database and migrations (`packages/budget-advisor/migrations/`, bound as `BUDGET_DB`;
  `BUDGET_MIGRATIONS_DIR` on the Node host). Terraform creates the database; the Cloudflare deploy
  migrates it. It never touches the control plane's D1.
- Is mounted by the control plane in `src/routes/budget-advisor.ts`, which registers each of the
  app's routes one by one behind the usual `admit()` policy (an owner-only `budget.access`
  permission). A personal access token reaches them only when its grant names `budget.access`, which
  no preset includes and the consent page never ticks for an app: the Owner ticks it by hand. Routes
  without a host database answer 404.
- Gets its screens in the existing web app, using its colour tokens and controls, and in the phone
  app (`apps/mobile/src/app/budget/`), which signs in with such a token.
- Has background work as an ordinary job kind (`budget.sync`) and its cron in `SCHEDULED_JOBS`.
- Budget's advisor answers questions about the ledger with Claude on the owner's subscription (the
  account under Settings → Model providers, never an API key). Each turn runs in a Modal function
  (`packages/modal-infra/src/budget_advisor/`) with no built-in tools: only Budget's read-only
  ledger tools, served back through the control plane with a per-turn token. A weekly brief starts
  each Monday from `SCHEDULED_JOBS`.
- Budget's own agents use the same runner as agent runs (`/budget/agent-runs/:id`), each kind naming
  its model: the categoriser (Haiku) fills in categories Plaid left empty or was unsure of after
  each sync, never overriding a rule or the owner's choice. Budget then suggests a rule when a
  merchant keeps landing in one category.
- Budget finds recurring payments itself (`src/recurring/detect.ts`, after each sync and daily),
  then the recurring reviewer (Sonnet) decides whether each new one really recurs, names it and
  gives it a kind; the owner's corrections always win. Price changes, missed charges and new
  subscriptions become alerts, pushed to the Owner's phone by the host's `notify` as their
  notification settings allow.

The local preview runs Budget on made-up data (`packages/budget-advisor/scripts/seed.mjs`) without
Plaid.

## Coding Conventions

### Durations and timeouts

- **Use seconds for Python, milliseconds for TypeScript.** These match each ecosystem's conventions
  (Modal `timeout=` takes seconds; control-plane uses `_MS` suffixes throughout).
- **Encode the unit in the name.** Python: `timeout_seconds`. TypeScript: `timeoutMs`,
  `INACTIVITY_TIMEOUT_MS`. Never use a bare `timeout`.
- **Define each default value exactly once.** Extract to a named constant and import everywhere.
- **Don't restate literal values in comments.** Write `Defaults to DEFAULT_SANDBOX_TIMEOUT_SECONDS`,
  not `Default: 7200`.

### Extending existing patterns

- When threading an existing field through new code paths, evaluate whether the existing design
  (naming, types, units) is correct — don't blindly propagate it. Fix bad names or units in the same
  change rather than spreading the problem.

### Commit messages

Use conventional commits: `feat:`, `fix:`, `docs:`, `refactor:`, `chore:`, `test:`. Keep the subject
under 72 characters. Use the PR body for details, not the commit message.

## Key Gotchas

- **Build order**: always build `@open-inspect/shared` before packages that depend on it.
- **PKCS#8 keys**: Cloudflare Workers require PKCS#8 format for GitHub App private keys — convert
  with `openssl pkcs8 -topk8 -inform PEM -outform PEM -nocrypt`.
- **Durable Object bindings**: `wrangler deploy` applies a Durable Object migration and its bindings
  in one upload (`scripts/cloudflare-deploy`), so there is no two-phase deploy. Only the service
  bindings between the control plane and the bots need `ENABLE_SERVICE_BINDINGS=false` on an
  environment's first deploy.
- **No production `wrangler.toml`**: Terraform provisions the Worker scripts; the Cloudflare deploy
  (`scripts/cloudflare-deploy/deploy.mjs`) generates each Worker's Wrangler config
  (`wrangler.deploy.json`, gitignored) from the deploy settings.
- **Modal deployment**: from `packages/modal-infra`, run
  `uv run python deploy.py --build-sandbox-image` before `uv run modal deploy deploy.py` (or
  `uv run modal deploy -m src`). Never deploy `src/app.py` directly; it doesn't import function
  modules.
- **Modal image rebuild**: update `CACHE_BUSTER` in `src/images/base.py` to force a rebuild.
- **Modal image builder version**: `IMAGE_BUILDER_VERSION` in `src/images/base.py` pins it for every
  build, because Modal can change the environment default and the `modal` client rejects versions it
  does not know. Raise it together with the client (Dependabot opens `modal` upgrades on their own);
  a test checks that the client knows it.
- **Web build-time variables**: `NEXT_PUBLIC_WS_URL` must be available at build time since Next.js
  inlines `NEXT_PUBLIC_*` vars into the client bundle. Terraform sets them on the Vercel project.
- **Repo owners can be nested namespaces**: a `repo_owner` is not always a single segment. GitHub
  owners are (`octocat`), but GitLab subgroups nest (`group/subgroup`), so an owner may contain `/`.
  Only `repo_name` is a single path segment (it's the checkout directory under `/workspace`); the
  owner remains part of the repository identity in clone URLs, API routes, manifests, and storage
  keys. Don't validate or split owners as single segments. Use the shared repository identity
  helpers in TypeScript; where a full `owner/name` string is unavoidable, split on the **last** `/`
  and encode the owner as one API route segment. `repo_config.parse_repositories` accepts `/`-joined
  owners (see `is_safe_repo_owner`).

## CI/CD

Pushing to `main` auto-deploys changed services:

- **Terraform** → provisions D1, KV, R2, Queues, Worker scripts, Vercel projects and sandbox
  artifacts (`terraform-production.yml`; triggers: `terraform/`, sandbox packages)
- **Cloudflare deploy** → Worker code and configuration and D1 migrations (`deploy-production.yml`;
  triggers: Worker, web and shared packages, D1 migrations, `scripts/cloudflare-deploy/`). It runs
  after Terraform when Terraform will apply.
- **Vercel** → web app (`deploy-web.yml`; triggers: `packages/web/`, `packages/shared/`)
- **Modal** → data plane (triggers: `packages/modal-infra/`, deployed via Terraform apply)

CI is kept small on purpose; GitHub restricted Actions on this account after a day of ~400 jobs.

- **Pull requests** run `CI (TypeScript)`: one lint/format/typecheck job and one test job that runs
  only the suites the change can affect (everything when shared code, dependencies or `ci.yml`
  change). `CI (Python)` runs only when Python changes. A new push cancels the previous run.
- **Main** is not re-tested after a merge; its pushes run only the deploys.
- **Manual only** (Actions › workflow › Run workflow): coverage, authenticated preview, sandbox
  images and the actions lockfile check. Run them when a change calls for it.
- **Agents**: run the affected suites locally before pushing, batch commits into one push, and never
  push an empty commit to retrigger CI (use `gh workflow run` or re-run the failed job).

## Further Reading

- [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) — deploy your own instance
- [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) — detailed architecture and session lifecycle
- [CONTRIBUTING.md](CONTRIBUTING.md) — contribution guidelines
- [docs/OPENCODE_LOCAL.md](docs/OPENCODE_LOCAL.md) — running OpenCode locally on this repo
- [packages/control-plane/README.md](packages/control-plane/README.md) — API reference, WebSocket
  protocol, D1 schema, security model
- [packages/modal-infra/README.md](packages/modal-infra/README.md) — sandbox internals, Modal
  deployment, endpoint URLs
