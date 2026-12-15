# Budget: moving the ledger into this repo

Status: approved 2026-12-14, then revised the same day with what planning found (see "Revisions").

## Goal

Budget Advisor is a personal budgeting app: it reads bank, card, loan and investment accounts
through Plaid and shows spending, accounts and net worth. Its first piece, the ledger, exists as a
standalone Cloudflare Worker with a React single-page app, in its own repository, never deployed.

This design moves that ledger into this repository as the first **internal app**: a package with its
own database that the control plane serves and the web app shows. The app is called "Budget" in the
interface.

Later pieces (each with its own design) add an advisor chat that runs on the Claude subscription
through the existing agent sessions, a weekly brief, and Amazon order detail. They are out of scope
here, and so are the mobile app and ledgers for more than one person.

## Decisions already made

- The whole app is merged into this repository, which becomes a monorepo for internal apps.
- Each internal app is its own package with its own database, served by the control plane. Its
  screens live in the existing web app.
- The screens use this repository's colour tokens and controls.
- Sign-in comes from the existing web app. The Cloudflare Access check, the tailnet-only gate and
  the plan to host on a NAS are dropped.
- This repository no longer follows an upstream, so changes need not be kept small for merging.

## How an internal app plugs in

### The package

`packages/budget-advisor` (`@open-inspect/budget-advisor`) holds what the standalone Worker holds
today: the ledger (the only code that touches its database), the Plaid client (the only code that
calls Plaid), the HTTP API, the sync job, the Plaid webhook check, token encryption, and the
migrations. Money stays in integer cents.

The package does not import the control plane. It exports:

- `createBudgetApi()`: a Hono app with the ledger's routes, moved from `/api/*` to `/budget/*`. The
  host passes `deps` with each request.
- `enqueueAllInstitutions(deps)`: what the daily cron does (queue a sync for every institution).
- `syncInstitution(deps, message)`: what one queued sync does.
- The API's request and response types, for the web app.

`deps` is everything the package needs from its host: its database, the Plaid settings, the key that
encrypts Plaid access tokens, a function that queues a sync, the public URL Plaid should call back,
and the web origin Plaid should return a bank sign-in to.

Two choices keep the package cheap to host:

- **No build step.** Its `exports` point at TypeScript source. The control plane bundles it with
  esbuild, tests run it through Vitest, and the web app imports only its types. Nothing that builds
  `shared` first needs to learn about it. (`packages/preview` already imports control-plane source
  this way.)
- **No Cloudflare types.** The ledger uses only `prepare`, `bind`, `first`, `all`, `run` and
  `batch`, which is exactly the control plane's engine-neutral `SqlDatabase` port
  (`src/db/sql-database.ts`). The package declares that same shape as its own `LedgerDatabase`
  interface. A D1 binding satisfies it, and so does the Node host's SQLite adapter.

### The control plane

A new route module, `packages/control-plane/src/routes/budget.ts`, serves the package:

- The control plane refuses a route module unless every route begins with `admit()`, and refuses
  module-wide middleware and wildcard paths (`assertModuleAdmits` in `routing/hono-app.ts`). So the
  module cannot mount the package's app under one prefix with one check. Instead it walks the
  package app's route list and registers each method and path itself, with `admit()` first and a
  handler that passes the request to the package's app.
- A test asserts that every route the package declares is registered, so a new package route cannot
  be forgotten or served without admission.
- The module is added to `routes/catalog.ts`.

Every route except the webhook is admitted as a signed-in person holding `budget.access`, with
service actors denied, the way the audit log route is:

```ts
admit({
  ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  cacheControl: "private, no-store",
  authorization: requirePermission("budget.access", { service: "deny" }),
});
```

When the host has no Budget database, every Budget route answers 404 with a body that says Budget is
not set up (not the generic not-found body, which the route tests reserve for unregistered paths).
The app is therefore optional per deployment.

### Both hosts

The control plane runs on Cloudflare in production and on the Node host in the authenticated local
preview (`npm run preview`), which is how frontend work is verified in a browser. Budget must work
on both, or its screens could not be checked.

- `Platform` (`src/types.ts`) gains `BUDGET_DB?: SqlDatabase`.
- Cloudflare: `WorkerBindings` gains the D1 binding and `createCloudflareEnv` passes it through.
- Node: the host opens a second SQLite file with the package's migrations, the way it opens the
  global store. The package's migration files already meet the Node runner's rules (four-digit
  prefix, no transaction statements).
- Jobs and crons need nothing extra on Node: it runs every `JOB_KINDS` entry and every
  `SCHEDULED_JOBS` entry already.

### Permission

`budget.access` is added to `PERMISSION_IDS` in `packages/shared/src/rbac.ts`.

- The owner holds every permission, so the owner holds this one.
- Administrators are excluded from it, the way they are excluded from
  `workspace.transfer_ownership`.
- It cannot be granted to a custom role (`isCustomRolePermission` excludes it).
- It cannot be carried by a personal access token (`withheld` in
  `PERSONAL_ACCESS_TOKEN_GRANTABILITY`).

There is one ledger for the deployment, not one per person. Only the owner can reach it.

### Database

A second D1 database, `open-inspect-<deployment>-budget`, bound to the control-plane Worker as
`BUDGET_DB`.

- Its migrations live in `packages/budget-advisor/migrations/` (today's `0001_init.sql` and
  `0002_seed_categories.sql`).
- `scripts/d1-migrate.sh` already takes a database name and a migrations directory, and keeps its
  ledger of applied migrations inside each database. The deploy
  (`scripts/cloudflare-deploy/deploy.mjs`) calls it a second time for this database, and looks the
  database's id up by name as it does for the first.
- Terraform creates the database in `terraform/modules/cloudflare-environment/d1.tf`.
- The control plane never queries this database itself. It hands it to the package.

Financial records are therefore held apart from the session index, session events and analytics, and
can be exported or deleted on their own.

### Sync job and daily cron

- A new job kind, `budget.sync`, in `JOB_KINDS` (`src/jobs.ts`), with payload
  `{ institutionId, trigger }` and the retry policy the standalone Worker's queue has today (five
  retries). Its handler calls `syncInstitution`.
- On Cloudflare each job kind is a queue. Terraform adds the queue and its dead-letter queue;
  `scripts/cloudflare-deploy/config.mjs` adds the producer binding (`BUDGET_SYNC_QUEUE`) and the
  consumer with its retry settings.
- A new entry in `SCHEDULED_JOBS` (`src/scheduled-jobs.ts`) runs `enqueueAllInstitutions` once a
  day, and its cron expression is added to `CONTROL_PLANE_CRONS`. An existing unit test holds those
  two lists equal.

### Plaid webhook

`POST /budget/webhooks/plaid` is the one Budget route with no sign-in. It is admitted the way the
Sentry webhook is (`SCM_AGNOSTIC_HANDLER_AUTHENTICATED_ROUTE` with `NO_AUTHORIZATION`) and verified
by the package's existing check of Plaid's signed header. A request that fails the check is rejected
before anything is read or queued. Plaid is given `WORKER_URL` plus that path as the webhook
address.

### Settings and secrets

| Name                          | Kind   | Purpose                              |
| ----------------------------- | ------ | ------------------------------------ |
| `PLAID_ENV`                   | var    | `sandbox` or `production`            |
| `PLAID_CLIENT_ID`             | secret | Plaid API identity                   |
| `PLAID_SECRET`                | secret | Plaid API secret for `PLAID_ENV`     |
| `BUDGET_TOKEN_ENCRYPTION_KEY` | secret | Encrypts Plaid access tokens at rest |

All four are optional. Without the Plaid settings the screens still load, and connecting an account
answers with a clear "Plaid is not set up" error; the local preview runs this way, on seed data.

The key is separate from the control plane's other encryption keys, so rotating or leaking one does
not touch the other. `ACCESS_TEAM`, `ACCESS_AUD`, `OWNER_EMAIL` and `DEV_AUTH_BYPASS` are not
carried over.

## Screens

The screens are rewritten for the web app (`packages/web`) from the boards on the design canvas,
which were drawn with this repository's tokens, controls and app shell.

- Pages, under `src/app/(app)/(sidebar)/budget/`: Overview (`/budget`), Transactions
  (`/budget/transactions`), Accounts (`/budget/accounts`), and the page Plaid returns a bank sign-in
  to (`/budget/oauth-return`).
- A shared layout draws the page header the way `AnalyticsHeader` does: the title "Budget", the
  page's controls on the right, and the tabs underneath. The tabs are links, since each is its own
  address.
- "Budget" is added to `PRIMARY_APP_DESTINATIONS` with `requiredPermission: "budget.access"`, which
  puts it in the rail, the phone drawer and the command menu for the owner and hides it from
  everyone else. Someone who opens the address without the permission sees a "you do not have
  permission" notice, as the sessions page does.
- Data loads the way other pages load it: client components using SWR on `/api/budget/*`. Each
  resource has its own Next route handler that relays to the control plane, written like the
  existing ones (session cookie check before the body is read, JSON parsed before relaying), so the
  two tests that cover every relay route cover these too.
- Controls come from `components/ui` (button, input, select, checkbox, switch, badge, segmented
  control, popover). Stat rows reuse the analytics stat strip. Charts use Recharts, already a
  dependency, with the `--chart-1` and `--chart-2` tokens.
- `react-plaid-link` is added to the web app for connecting and repairing accounts. The web app sets
  no content security policy that would block Plaid's script or frame.

The Advisor tab and the "Ask the advisor" box on Overview are on the boards but are not built in
this piece; a tab that leads nowhere is not shown.

## What moves, what is rewritten, what is dropped

| From the standalone repository                                  | Here                                                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `src/worker/ledger`, `plaid`, `crypto`, `jobs`, `constants.ts`  | Moved into the package; `D1Database` types become the package's `LedgerDatabase`                  |
| `src/worker/api/*`, `app.ts`                                    | Moved; paths change from `/api` to `/budget`, the sign-in middleware and health route are removed |
| `src/worker/auth/plaid-webhook.ts`                              | Moved                                                                                             |
| `src/worker/auth/access.ts`, its tests                          | Dropped                                                                                           |
| `src/worker/index.ts`, `env.ts`, `wrangler.jsonc`               | Dropped; the control plane is the Worker                                                          |
| `src/shared/api-types.ts`                                       | Moved into the package, exported to the web app                                                   |
| `migrations/*`, `scripts/seed-dev.mjs`, `test/fixtures/plaid/*` | Moved                                                                                             |
| Unit and integration tests for the worker                       | Moved with the code they test                                                                     |
| `src/web/*` (Vite app, router, first-pass screens, their tests) | Rewritten as the pages above                                                                      |

Files are copied without their git history. The standalone repository stays as it is, as an archive.

## Deploy and repository plumbing

- Terraform: one D1 database, one queue and its dead-letter queue.
- `scripts/cloudflare-deploy/config.mjs`: the database and queue names, the `BUDGET_DB` binding, the
  queue producer and consumer, the cron expression, the four settings. Each setting also goes in
  `deploy.env.example` and the deploy workflow's environment, which contract tests require.
- `scripts/cloudflare-deploy/deploy.mjs`: the second database lookup and the second migration run.
- `scripts/cloudflare-deploy/changes.mjs` and `deploy-production.yml`: a change under
  `packages/budget-advisor/` deploys the control plane.
- CI: the package's tests join the test job and its path filters; `knip.json` and the coverage
  baseline learn about it. Lint, format and typecheck pick a new workspace up on their own.
- `AGENTS.md`: the package table, the dependency graph and a short section on internal apps.
  `FORK.md` still says this repository follows an upstream and is corrected.

## Tests

- **Package**: its unit tests, and its integration tests in `workerd` against its own migrations,
  with the fake Plaid they use today.
- **Control plane** (integration): for Budget routes, signed out gets 401; a member and an
  administrator get 403; the owner gets 200; a bot is refused; with no Budget database the answer is
  the "not set up" 404. For the webhook, a bad signature is rejected and nothing is queued (the
  good-signature case is covered in the package, where the signing key can be faked). Every package
  route is registered behind `admit()`. The tests that count or snapshot every route are updated.
- **Shared**: owner holds `budget.access`; administrator does not; it cannot be put in a custom role
  or a personal access token.
- **Web**: page tests in the style of the existing pages, the relay routes added to the two tests
  that cover every relay, and a check that "Budget" appears in the navigation only with the
  permission.
- **In a browser**: the authenticated local preview with seed data, checked against the boards at
  desktop and phone widths, in light and dark.

## Rolling out

The web app rejects a permission list containing an id it does not know. So if the control plane
deployed a new permission before the web app, the owner (the only person who gets this one) would
see "Authorization is temporarily unavailable" until the web deploy finished.

To avoid that, the first change to ship is a small one to the web app alone: it ignores permission
ids it does not know instead of failing. Once that is deployed, the permission and everything else
can ship in any order, and so can any permission added later.

## Before real bank data

Plaid stays on `sandbox` until all of these are true. This replaces the earlier rule that tied
production keys to the tailnet gate.

1. The repository is private.
2. On the deployed instance, a signed-out request to a Budget route gets 401 and a signed-in
   non-owner gets 403.
3. Connecting, syncing, repairing and disconnecting an account work end to end against Plaid's
   sandbox on the deployed instance.
4. Request logs and audit events for Budget routes carry no request or response bodies. (Checked in
   code while planning: they record the method, path, status and principal only. This item is the
   check on the deployed instance.)

## Revisions

Changes made after approval, from reading the code while planning. None changes what the owner sees.

- **Both hosts, not Cloudflare only.** The local preview runs the control plane on the Node host, so
  Budget is served there too. The database is handed over as the `SqlDatabase` port instead of a D1
  type, which the control plane's lint rules required anyway.
- **No build step for the package**, so the eight places that build `shared` first are untouched.
- **One relay route per resource** in the web app instead of a single catch-all, because the tests
  that cover every relay route cannot exercise a catch-all.
- **The "not set up" 404 has its own body**, because the route tests treat the generic not-found
  body as a missing route.
- **Cron limit.** Cloudflare removed the three-per-Worker limit in 2023. The account limit is 5 on
  the free plan and 250 on the paid plan; this deployment uses three today and Budget adds a fourth.
- **Queue retry settings** are pinned by literals in `scripts/cloudflare-deploy/config.test.mjs`.
  The comments in `src/jobs.ts` that describe a test comparing them with `JobRetryPolicy` are wrong;
  no such test exists.
