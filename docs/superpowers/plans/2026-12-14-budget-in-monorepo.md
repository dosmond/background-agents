# Budget in the monorepo: implementation plan

Spec: `docs/superpowers/specs/2026-12-14-budget-in-monorepo-design.md`. The spec is the source of
truth for behaviour; this plan is the order of work and the checks that prove each step.

Source being moved: the standalone repository at `~/Projects/budget-advisor` (called "the old repo"
below). It is copied from, never changed.

## How the work is organised

Four stages. Each of the first three is one pull request, merged only when the one before it is
deployed, because a push to `main` deploys.

| Stage | Pull request                       | Deploys                       | Owner needed      |
| ----- | ---------------------------------- | ----------------------------- | ----------------- |
| 0     | Web ignores unknown permission ids | Web                           | No                |
| 1     | Package, control plane, deploy     | Terraform, control plane, web | Secrets, after it |
| 2     | Screens                            | Web, control plane            | Review of screens |
| 3     | Go live                            | Settings only                 | Throughout        |

**Hard rule:** `PLAID_ENV` stays `sandbox` until the spec's "Before real bank data" list passes
(task G3).

Working method for every code task: write the listed tests first and watch them fail, implement, run
the suites named in the task, commit with a conventional commit message. One commit per task. Push
once per stage, not per task. Never push an empty commit to re-run CI.

## What the owner needs to provide

| Item                                               | Needed for | Notes                                                                                                                                                           |
| -------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plaid account, Trial plan, sandbox keys            | G2         | Client id and sandbox secret                                                                                                                                    |
| A token encryption key                             | G2         | `openssl rand -base64 32`. Keep a copy in a password manager: losing it means reconnecting every institution, and the Trial plan allows 10 connections for life |
| Three GitHub secrets on the production environment | G2         | `PLAID_CLIENT_ID`, `PLAID_SECRET`, `BUDGET_TOKEN_ENCRYPTION_KEY`                                                                                                |
| Plaid dashboard: allowed redirect URI              | G2         | `https://<web app host>/budget/oauth-return`                                                                                                                    |
| The word "go" to make the repository private       | G1         | Before any production key                                                                                                                                       |
| Plaid production secret                            | G4         | Replaces the sandbox secret; `PLAID_ENV` becomes `production`                                                                                                   |

## Facts confirmed while planning

Read from the code on 2026-12-14. A task that finds one of these no longer true stops and says so.

**Control plane**

- Handlers are `(request, env, params, ctx) => Promise<Response>`, registered as
  `routes.<method>(path, admit(policy), (c) => dispatch(c, handler))` (`src/routing/admit.ts`).
- A path may hold only literal and `:param` segments; a module may not use `app.use`
  (`src/routing/hono-app.ts:34-71`).
- A request relayed by the web app arrives as a person on a `kind: "user"` route
  (`src/routing/route-admission.ts:678`, `src/auth/authenticate.ts:48-98`). Signed out is 401;
  lacking the permission is 403 with `code: "permission_required"`; a bot on a `user` route is 403
  "Human user authentication required".
- The closest existing route to copy is `src/routes/audit-events.ts:65-73`.
- `Env` is `EnvConfig` (strings) plus `Platform` (ports) (`src/types.ts`). Every `EnvConfig` field
  must also be listed in `ENV_CONFIG_KEYS` (`src/node/config.ts:24-76`). Every `WorkerBindings` key
  must appear in `Platform`, `JobQueueBindings` or `EnvConfig` (`src/cloudflare/platform.ts:77-81`).
- Lint bans the type names `D1Database`, `Queue` and friends in `src/**` outside `src/cloudflare/**`
  and `src/index.ts`, and bans reading a property named `DB` (`oxlint.config.ts:323-350`).
  `BUDGET_DB` is a different name, so reading it is allowed.
- `WORKER_URL` is the control plane's public URL and `WEB_APP_URL` the web app's origin
  (`src/types.ts:63-64`).
- A job kind is `{ payload, retry: { maxAttempts, retryDelayMs }, handle(payload, delivery, deps) }`
  and returns `"ack"` or `{ retry: true, delayMs? }` (`src/jobs.ts`). Producers call
  `env.JOBS.send({ kind, payload })`. The Node host runs every kind with no extra wiring.
- Request logs and audit rows record method, pathname, status and principal only
  (`src/routing/request-lifecycle.ts:76-94`, `src/authorization/request-audit.ts:67-185`).
- Tests that count or snapshot every route: `src/router.policy.test.ts:65-70` (309 routes, 238
  paths), `test/integration/hono-route-catalog-conformance.test.ts:49`, and
  `test/integration/route-admission-matrix.test.ts`, which also fails any registered route that
  answers the owner with the body `{"error":"Not found"}`.
- Integration tests bind D1 from the test-only `wrangler.jsonc` and apply migrations in
  `test/integration/apply-migrations.ts`. `serviceFetch(url, { as: { userId, role } })`,
  `SELF.fetch(url)` and `serviceFetchWithBindings(partial, url)` cover the callers needed
  (`test/integration/helpers.ts`).

**Shared**

- `PERMISSION_IDS` is sorted and `rbac.test.ts:65-69` pins its length at 49.
- `PERSONAL_ACCESS_TOKEN_GRANTABILITY` must list every permission or it does not compile
  (`src/types/personal-access-tokens.ts:55-106`).
- Built-in role grants are computed in code, so a new permission needs no migration.

**Deploy**

- The D1 database id is looked up by name through the Cloudflare API (`deploy.mjs:58-80`,
  `cloudflare-api.mjs:65-74`), not read from Terraform.
- Queue consumers and their retry settings are declared in `config.mjs:581-604`; Terraform declares
  the queues only. `max_retries` is `maxAttempts - 1`.
- A setting needs four places: `readSettings` and the vars or secrets list in `config.mjs`,
  `deploy.env.example`, and the Deploy Workers step of `.github/workflows/deploy-cloudflare.yml`.
  Tests enforce the last two (`config.test.mjs:488-501`,
  `scripts/terraform-workflow-contract.test.mjs:134-149`).
- `deploy-production.yml`'s push paths must equal `DEPLOY_PATHS` exactly, in order
  (`terraform-workflow-contract.test.mjs:103-120`).
- `scripts/d1-migrate.sh` keeps its ledger inside each database and takes the directory as its
  second argument. The Node migration runner needs `NNNN_name.sql` and no transaction statements
  (`src/node/migrate.ts:34-36`); the old repo's two migrations comply.
- Only the control plane has cron triggers (three). Cloudflare's limit is per account: 5 on the free
  plan, 250 on the paid plan.

**Web**

- Relay routes follow `src/app/api/automations/[id]/route.ts`: `rejectMissingBrowserSessionCookie`,
  parse JSON (400 on failure), `controlPlaneUserFetch`, `relayJsonResponse`.
  `src/app/api/delegated-auth-paths.test.ts` and `delegated-auth-routes.test.ts` keep hand-written
  lists of every relay route.
- Browser code may not call `fetch` directly; it uses `browserApiFetch` or SWR's global fetcher
  (`src/app/providers.tsx:11-29`). A native `<select>` is a lint error.
- No page other than Sessions checks its own permission; the pattern to copy is
  `sessions/page.tsx:116-117, 304-305`.
- No link-based tabs exist yet. Analytics' header markup is the model
  (`src/components/analytics/analytics-header.tsx:58-101`).
- Page tests mock the data hook and replace charts with a stub (`analytics/page.test.tsx:42-48`);
  tests opt into jsdom with a first-line comment.
- The local preview runs the control plane on the Node host from source
  (`packages/preview/src/backend.ts:88-108`) and has an `owner` and a `member` persona.

**The old repo's API, against the boards**

The API was written for first-pass screens. The boards need more. Missing today:

| Board element                                             | Missing                                           |
| --------------------------------------------------------- | ------------------------------------------------- |
| Overview: spending by day, this month against last        | Daily running totals for two months               |
| Overview: each category against the same days last month  | Category totals for a date range                  |
| Overview: "2 transactions have no category"               | A count of uncategorised transactions             |
| Transactions: "38 in December so far. $2,941.00 spent…"   | Totals for the filtered list                      |
| Transactions: statement text, card ending, merchant stats | One transaction in full, with its merchant's year |

Already there: monthly income and spending, net worth over time, institutions with status and the
connections used, accounts with an in-totals flag, categories, rules, transaction search and edits.

---

## Stage 0: the web app ignores unknown permission ids

### P0. Tolerant permission list

Files: `packages/web/src/hooks/use-current-user-authorization.ts` and its test.

1. Test: a response whose `permissions` holds a known id and `"future.permission"` yields an
   authorization with the known id only, and `hasPermission` is true for it.
2. Parse with a web-side schema that keeps the shared schema's other checks and filters
   `permissions` through `isRegisteredPermission`.

Run: `npm test -w @open-inspect/web`. Merge, and confirm the web deploy finished before merging
stage 1.

As built: the filter went into the shared schemas instead (`grantedPermissionsSchema` in
`packages/shared/src/rbac.ts`, used by both the role summary and the effective authorization), so
the roles pages tolerate unknown ids too. Tests in `rbac.test.ts` and the web hook's test.

---

## Stage 1: package, control plane, deploy

### B1. The permission

Files: `packages/shared/src/rbac.ts`, `src/types/personal-access-tokens.ts`, their tests.

1. Tests first: `PERMISSION_IDS` has 50 entries and stays sorted; the owner holds `budget.access`;
   the administrator, member and viewer do not; `isCustomRolePermission("budget.access")` is false;
   its token grantability is `withheld`.
2. Add `"budget.access"` between `automations.trigger.own` and `commit_signing.manage`. Name the
   owner-only set once (`budget.access`, `workspace.transfer_ownership`) and use it in both
   `permissionsForBuiltInRole` and `isCustomRolePermission`.
3. Do not add it to `AUDITED_ALLOWED_PERMISSIONS`: denials are always audited, and allowed reads of
   one's own ledger would only add noise.
4. Build shared, then fix whatever enumerates permissions in the control plane
   (`test/integration/rbac-foundation.test.ts:34`, `src/mcp-tools/tools.test.ts:1141`).

Run: `npm run build -w @open-inspect/shared && npm test -w @open-inspect/shared`.

### B2. Move the code

Create `packages/budget-advisor`:

- `package.json`: `@open-inspect/budget-advisor`, private, `"type": "module"`, exports `"."` →
  `./src/index.ts` and `"./api-types"` → `./src/api-types.ts`. Scripts: `typecheck`, `test`,
  `test:integration`. Dependencies `hono` and `jose` at the control plane's versions.
- `tsconfig.json`, `vitest.config.ts`, `vitest.integration.config.ts` and a test-only
  `wrangler.jsonc` with one D1 binding, adapted from the old repo.
- Copy from the old repo:

  | From                                               | To                                         |
  | -------------------------------------------------- | ------------------------------------------ |
  | `src/worker/{ledger,plaid,crypto,jobs,api}`        | `src/` (same folder names)                 |
  | `src/worker/constants.ts`, `auth/plaid-webhook.ts` | `src/constants.ts`, `src/plaid-webhook.ts` |
  | `src/worker/app.ts`                                | `src/app.ts`                               |
  | `src/shared/api-types.ts`                          | `src/api-types.ts`                         |
  | `migrations/*`, `scripts/seed-dev.mjs`             | same names                                 |
  | `test/fixtures/plaid/*`, `test/integration/*`      | same names, without `api/auth.test.ts`     |

- Not copied: `src/worker/index.ts`, `env.ts`, `auth/access.ts`, `wrangler.jsonc`, `src/web/*`.
- `knip.json`: a workspace entry like the control plane's.

Nothing passes yet; B3 makes it compile. Commit B2 and B3 together if the pre-commit hook refuses a
tree that does not lint.

### B3. Cut the package loose from the Worker

1. `src/ledger/db.ts`: declare `LedgerStatement` and `LedgerDatabase` with the same members as the
   control plane's `SqlStatement` and `SqlDatabase` (method syntax, as that file explains). Replace
   every `D1Database` and `D1PreparedStatement` in the package.
2. `src/deps.ts`: one `BudgetDeps` interface:

   ```ts
   export interface BudgetDeps {
     db: LedgerDatabase;
     /** Null when the host has no Plaid settings. */
     plaid: PlaidClient | null;
     tokenEncryptionKey: string | null;
     enqueueSync(message: SyncMessage): Promise<void>;
     verifyWebhook: WebhookVerifier;
     /** Where Plaid sends webhooks; null when the host has no public URL. */
     webhookUrl: string | null;
     /** Where Plaid returns a bank sign-in. */
     oauthRedirectUri: string | null;
     now(): Date;
   }
   ```

3. `src/app.ts`: `createBudgetApi()` returns `Hono<{ Bindings: BudgetDeps }>`; handlers read
   `c.env`. Paths move from `/api/...` to `/budget/...`; the webhook becomes
   `POST /budget/webhooks/plaid`. Remove `requireAccess` and the health route. Use no `app.use`.
   Keep the error mapping in `onError`.
4. Routes that need Plaid answer 503
   `{ error: "Plaid is not set up", code: "plaid_not_configured" }` when `plaid` or
   `tokenEncryptionKey` is null. Reads never need Plaid.
5. `src/jobs`: `enqueueAllInstitutions(deps, trigger)` and `syncInstitution(deps, message)`. Replace
   the Cloudflare batch handler with `syncJobOutcome(result, attempts)`, which returns `"ack"`,
   `{ retryAfterSeconds }` or `"give-up"` using today's rule (retry a retryable error with a
   doubling delay until the retries are used up, then mark the institution as in error).
6. `src/index.ts` exports `createBudgetApi`, `BudgetDeps`, `LedgerDatabase`, the two job functions,
   `syncJobOutcome`, `createPlaidClient`, `createWebhookVerifier`, the sync message schema and the
   retry constants.
7. Tests: point the integration harness at `createBudgetApi().request(path, init, deps)` with the
   workerd D1 binding as `db`. Add: Plaid-less deps answer 503 on `link-token`, `exchange` and
   `sync` and 200 on reads; every registered path matches `/^(\/([A-Za-z0-9_-]+|:\w+))+$/` and no
   route has method `ALL`.

Run: `npm run typecheck -w @open-inspect/budget-advisor`, `npm test -w …`,
`npm run test:integration -w …`. Done when all pass and `grep -r "D1Database\|Queue<" src` in the
package finds nothing.

### B4. Control plane: settings and the database port

Files: `src/types.ts`, `src/node/config.ts`, `src/node/host.ts`, `src/cloudflare/platform.ts`,
`src/cloudflare/job-queue.ts`, `package.json`, `test/integration/env.d.ts`, their tests.

1. `EnvConfig`: `PLAID_ENV?`, `PLAID_CLIENT_ID?`, `PLAID_SECRET?`, `BUDGET_TOKEN_ENCRYPTION_KEY?`,
   all in `ENV_CONFIG_KEYS` too.
2. `Platform`: `BUDGET_DB?: SqlDatabase`.
3. Cloudflare: `WorkerBindings` gains `BUDGET_DB?: D1Database`; `createCloudflareEnv` passes it
   through. `JobQueueBindings` gains `BUDGET_SYNC_QUEUE?: Queue<unknown>`, with entries in
   `JOB_QUEUE_PREFIXES` (`open-inspect-budget-sync`) and `JOB_QUEUE_BINDINGS`.
4. Node: `NodeHostSettings` gains an optional `budgetMigrationsDir` (`BUDGET_MIGRATIONS_DIR`). When
   set, `boot()` opens `budget.sqlite` in the data directory with `openNodeSqlDatabase`, puts it on
   `Platform`, and closes it on shutdown. When unset, Budget is off.
5. Depend on the package: `"@open-inspect/budget-advisor": "file:../budget-advisor"`.

Tests: Node config reads the new variable; the host opens, migrates and closes the second file; with
it unset `BUDGET_DB` is undefined.

### B5. Control plane: routes

Files: `src/budget/deps.ts`, `src/routes/budget.ts`, `src/routes/catalog.ts`, `wrangler.jsonc`,
`vitest.integration.config.ts`, `test/integration/apply-migrations.ts`, new
`test/integration/budget-routes.test.ts`, the three route-enumerating tests.

1. `budgetDeps(env): BudgetDeps | null`: null without `env.BUDGET_DB`. Otherwise:
   - `plaid` from `createPlaidClient` when both Plaid settings are present (`PLAID_ENV` defaults to
     `sandbox`; any value other than `sandbox` or `production` throws);
   - `enqueueSync` sends `{ kind: "budget.sync", payload }` through `env.JOBS`;
   - `webhookUrl` is `new URL("/budget/webhooks/plaid", env.WORKER_URL)` when `WORKER_URL` is set;
   - `oauthRedirectUri` is `new URL("/budget/oauth-return", env.WEB_APP_URL)` when it is set.
2. `routes/budget.ts`: build `createBudgetApi()` once. For each of its routes register the same
   method and path with `admit(...)` then a handler that returns the "not set up" 404 when
   `budgetDeps(env)` is null and otherwise `api.fetch(request, deps)`. Throw at load on a route with
   method `ALL`.
   - Webhook: `SCM_AGNOSTIC_HANDLER_AUTHENTICATED_ROUTE` with `NO_AUTHORIZATION`.
   - Everything else: `SCM_AGNOSTIC_HUMAN_USER_ROUTE`, `cacheControl: "private, no-store"`,
     `requirePermission("budget.access", { service: "deny" })`.
   - Not set up: 404
     `{ error: "Budget is not set up on this deployment", code: "budget_not_configured" }`.
3. Add `budgetRoutes` to the catalog.
4. Test setup: a second D1 entry (`BUDGET_DB`) in the test `wrangler.jsonc`; read the package's
   migrations into a `TEST_BUDGET_MIGRATIONS` binding and apply them; add `BUDGET_SYNC_QUEUE` to
   `queueProducers`.
5. `budget-routes.test.ts`:
   - signed out → 401; member → 403; administrator → 403; owner → 200 on `GET /budget/institutions`;
   - `slack-bot` → 403;
   - with `BUDGET_DB` removed → 404 with `code: "budget_not_configured"`;
   - `POST /budget/webhooks/plaid` with no or a bad signature → rejected, and no job is sent;
   - every route of `createBudgetApi()` is present in the catalog app and carries a policy.
6. Update the route counts (309 and 238 grow by the package's route count) and regenerate the two
   snapshots; read the snapshot diff and confirm it adds Budget routes only.

Run: `npm test -w @open-inspect/control-plane`, `npm run test:integration -w …`.

### B6. Sync job and daily cron

Files: `src/jobs.ts`, `src/budget/sync-job.ts`, `src/scheduled-jobs.ts`, their tests,
`scripts/cloudflare-deploy/config.mjs` (the cron list only; the rest is B7).

1. Job kind `budget.sync`: payload schema from the package;
   `retry: { maxAttempts: SYNC_MAX_RETRIES + 1, retryDelayMs: … }` from the package's constants.
   Handler: no deps → log and `"ack"`; else run `syncInstitution` and map `syncJobOutcome` to
   `"ack"` or `{ retry: true, delayMs }`, marking the institution as in error on `"give-up"`.
2. Scheduled job `budget_daily_sync` on `BUDGET_DAILY_SYNC_CRON = "0 10 * * *"`: with deps, call
   `enqueueAllInstitutions(deps, "cron")`.
3. Add the expression to `CONTROL_PLANE_CRONS` and to the list hard-coded in
   `src/scheduled-jobs.test.ts:92-102`.
4. While here, correct the three comments that describe a retry test that does not exist
   (`src/jobs.ts:8-9`, `src/cloudflare/job-queue.ts:13-15`, `src/node/job-queue.ts:9-11`) to name
   `config.test.mjs`.

Tests: handler outcomes for ok, retryable error, last attempt and missing deps, with a fake package
function; the scheduled job sends one job per syncable institution (integration).

### B7. Terraform and the deploy

1. Terraform (`terraform/modules/cloudflare-environment`): `cloudflare_d1_database.budget` named
   `open-inspect-${local.name_suffix}-budget` in `d1.tf`; `cloudflare_queue.budget_sync` and
   `budget_sync_dlq` in `workers.tf`. `terraform fmt -check` and `terraform validate`.
2. `config.mjs`:
   - `resourceNames`: `budgetD1Database`, `queues.budgetSync`, `queues.budgetSyncDlq`;
   - control plane: second `d1_databases` entry with `resources.budgetD1DatabaseId`; producer
     `BUDGET_SYNC_QUEUE`; consumer with `max_batch_size: 1`, `max_concurrency: 1`,
     `max_retries: SYNC_MAX_RETRIES`, `retry_delay` equal to the job kind's;
   - settings: `PLAID_ENV` (var, default `sandbox`, validated), `PLAID_CLIENT_ID`, `PLAID_SECRET`,
     `BUDGET_TOKEN_ENCRYPTION_KEY` (secrets, kind `config`). `validate()`: the three secrets are set
     together or not at all, and the key is Base64 of 32 bytes.
3. `deploy.env.example` and the Deploy Workers step of `deploy-cloudflare.yml`: the four names.
4. `deploy.mjs`: look up the second database id (with a dry-run placeholder) and run
   `scripts/d1-migrate.sh <budget database> packages/budget-advisor/migrations` after the first.
5. `changes.mjs` `DEPLOY_PATHS` and `deploy-production.yml`: `packages/budget-advisor/**`, same
   position in both. Add a case to `changes.test.mjs`.
6. `ci.yml`: the path filter; a `budget` flag in the suite chooser that also turns on the control
   plane's suites; steps for the package's unit and integration tests.
7. `scripts/coverage-baseline.json`: an entry with the numbers from one local coverage run of the
   package. `coverage.yml`: add it to the loop.
8. Update `config.test.mjs` (database list, consumer tuples, crons) and run every script test:
   `node --test scripts/**/*.test.mjs`. Run the deploy with `--dry-run` and read the generated
   control-plane config.

### B8. Budget in the local preview

Files: `packages/preview/src/backend.ts`, `src/config.ts`, the package's `scripts/seed-dev.mjs`,
preview tests.

1. Turn the seed script into a module that exports its statements for a given "today", keeping its
   command-line use.
2. Preview backend: pass `BUDGET_MIGRATIONS_DIR`, open the Budget file once before the host starts
   and run the seed statements. No Plaid settings.
3. Preview contract test: as the owner persona `GET /budget/institutions` returns the seeded
   institutions; as the member persona it is 403.

Run: `npm run test:preview`.

### B9. Documents

`AGENTS.md` (package table, dependency graph, test commands, a short "Internal apps" section:
package with its own database and migrations, routes registered one by one behind a permission,
works on both hosts, no build step), `README.md` and `CONTRIBUTING.md` package tables, the D1 line
in `packages/control-plane/README.md`, the settings tables in `docs/GETTING_STARTED.md` and
`terraform/README.md`, and `FORK.md` (it no longer tracks an upstream).

### Stage 1 exit

`npm run lint && npm run format:check && npm run typecheck`, then the shared, package and
control-plane suites and the script tests. One push, one pull request. After merge: Terraform
creates the database and queues, the deploy migrates and uploads. Check on the deployed control
plane that `GET /budget/institutions` without credentials answers 401.

---

## Stage 2: screens

The boards are the visual spec: Overview, Transactions (list and one open) and Accounts, each at
desktop and phone size, on the session's design canvas. Advisor boards are not built here. Each
screen task ends by comparing the page in the preview with its boards.

### W1. API additions in the package

For each row of the "missing" table above: a ledger query with integration tests, a route, and its
types in `api-types.ts`.

- `GET /budget/overview/month?month=YYYY-MM`: running spending total per day for that month and the
  one before; per category, spending to date and the previous month's through the same day; income
  to date; the count and total of uncategorised transactions. Transfers excluded, as elsewhere.
- `GET /budget/transactions`: add a `summary` (count, spent, received) for the filtered range.
- `GET /budget/transactions/:id`: the transaction, its statement text and account ending, and its
  merchant's visits, total and monthly average for the current year.

Then update the control plane's route counts and snapshots again (B5 step 6).

### W2. Relay routes and data hooks

1. `packages/web/package.json`: depend on the package; import its types with `import type` from
   `@open-inspect/budget-advisor/api-types`. Confirm `tsc` and `next build` resolve it.
2. `src/lib/budget-relay.ts`: one helper that builds a handler the way the existing relays are
   written (cookie check before the body, JSON parsed with 400 on failure, allowed query keys only,
   `private, no-store`).
3. One `route.ts` per resource under `src/app/api/budget/`, mirroring the control plane's paths.
4. Add every one to `delegated-auth-paths.test.ts` (the ones with a parameter) and
   `delegated-auth-routes.test.ts`.
5. `src/hooks/use-budget.ts`: SWR hooks keyed on the `/api/budget/...` paths, waiting for the
   session as `use-analytics.ts` does; writes through `browserApiJson`, then revalidate the keys the
   write affects.
6. `src/lib/budget-format.ts` with tests: cents to dollars with and without cents, signed amounts,
   the true minus sign, day headings. Port the old repo's `overview-data.ts` and its tests.

### W3. Navigation and the page frame

1. `BudgetIcon` in `components/ui/icons.tsx` (the wallet drawn on the boards) and a "Budget" entry
   after Analytics in `PRIMARY_APP_DESTINATIONS` with `requiredPermission: "budget.access"`.
2. `components/budget/budget-page.tsx`: the scroll container, the sticky header (title, optional
   note, optional actions, link tabs with `aria-current`), `CollapsedSidebarControls` on phones, and
   the "You do not have permission to view Budget." notice in place of the content.
3. Tests: the rail shows Budget only with the permission; the active tab; the notice; no data hook
   runs without the permission.

### W4. Overview

`budget/page.tsx` and components under `components/budget/`. From the boards: the month's total and
the sentence comparing it with last month; spending by day against last month (Recharts lines,
`--chart-1` and a muted line); the stat strip (`AnalyticsKpiStrip`); needs attention; latest
transactions; categories against the same days last month; income and spending by month and net
worth with the period control and "Show as a table". No "Ask the advisor" box.

Tests: the comparison sentence for more, less and equal; empty ledger; an institution needing repair
appears under needs attention; the table view of the chart.

### W5. Transactions

`budget/transactions/page.tsx`. Filters in the address (search, account, category, dates, only
uncategorised); days grouped with their totals; "Show earlier" paging; one transaction open beside
the list on wide screens and as its own view on phones; category `Select` with "use this for
everything from …"; note; transfer `Switch`; the merchant's year.

Tests: filters build the right request; saving a category with the rule ticked sends `saveRule`;
marking as a transfer; the open transaction survives a reload through the address.

### W6. Accounts and connecting

`budget/accounts/page.tsx`, `budget/oauth-return/page.tsx`, and the old repo's `PlaidLinkLauncher`
and `pending-link.ts` ported. Add `react-plaid-link` to the web app.

Totals strip; each institution with status, last sync, Repair sign-in, Sync now and Disconnect (with
`ConfirmationDialog`, saying the connection slot is not returned); the in-totals `Switch`; the
connections meter; Add account with its two kinds. A 503 `plaid_not_configured` shows "Plaid is not
set up on this deployment" instead of opening Link.

Tests: repair shown only when needed; disconnect asks first; the switch sends the patch; the
not-set-up message; the return page resumes a pending link.

### W7. In a browser

`npm run preview -- --browser agent-browser`. As the owner: each page against its boards at 1440 and
390 wide, in light and dark, and one edit on each page that writes. As the member: no Budget in the
rail, and the notice at `/budget`. Screenshots go in the pull request. Stop the preview.

### Stage 2 exit

Lint, format, typecheck, the web, package and control-plane suites. One push, one pull request.

---

## Stage 3: go live

### G1. Private repository

On the owner's "go": `gh repo edit dosmond/background-agents --visibility private`. Then check that
Actions still run and note that secret scanning and push protection may have switched off.

### G2. Sandbox, end to end

Owner adds the three secrets and the redirect URI. Re-run the deploy. On the deployed instance:
connect a sandbox bank and a sandbox investment account, watch the first sync finish, edit a
category with a rule, force a repair (`/sandbox/item/reset_login`) and repair it, fire a sandbox
webhook and see a sync run, disconnect.

### G3. Gate

The spec's "Before real bank data" list, each item checked on the deployed instance and written into
the pull request or an issue with the evidence.

### G4. First real institution

Owner swaps the sandbox secret for the production one and sets `PLAID_ENV=production`. Connect one
institution. The sandbox rows are removed from the Budget database first, since sandbox and
production items cannot mix. Remaining institutions follow one at a time; each uses one of ten
lifetime connections.

## Out of this plan

Advisor chat, the weekly brief, Amazon order detail, mobile app screens, and more than one ledger.
