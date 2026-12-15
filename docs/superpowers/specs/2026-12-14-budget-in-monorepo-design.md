# Budget: moving the ledger into this repo

Status: draft for review. Date: 2026-12-14.

## Goal

Budget Advisor is a personal budgeting app: it reads bank, card, loan and investment accounts
through Plaid and shows spending, accounts and net worth. Its first piece, the ledger, exists as a
standalone Cloudflare Worker with a React single-page app, in its own repository, never deployed.

This design moves that ledger into this repository as the first **internal app**: a package with its
own database that the control plane serves and the web app shows. The app is called "Budget" in the
interface.

Later pieces (each with its own design) add an advisor chat that runs on the Claude subscription
through the existing agent sessions, a weekly brief, and Amazon order detail. They are out of scope
here, and so are the mobile app, the Node host and ledgers for more than one person.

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

- `createBudgetApi(deps)`: a Hono app with the ledger's routes, moved from `/api/*` to `/budget/*`.
- `runDailySync(deps)`: what the daily cron does (queue a sync for every institution).
- `handleSync(message, deps)`: what one queued sync does.
- The API's request and response types, for the web app.

`deps` is everything the package needs from its host: its D1 database, the Plaid settings, the key
that encrypts Plaid access tokens, a function that queues a sync, the public URL Plaid should call
back, and the web origin Plaid should return a bank sign-in to.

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
service actors denied:

```ts
admit({
  ...SCM_AGNOSTIC_HUMAN_USER_ROUTE,
  cacheControl: NO_STORE,
  authorization: requirePermission("budget.access", { service: "deny" }),
});
```

When the deployment has no Budget database bound, every Budget route answers 404. The app is
therefore optional: a deployment without it, the Node host and existing tests are unaffected.

### Permission

`budget.access` is added to `PERMISSION_IDS` in `packages/shared/src/rbac.ts`.

- The owner holds every permission, so the owner holds this one.
- Administrators are excluded from it, the way they are excluded from
  `workspace.transfer_ownership`.
- It cannot be granted to a custom role (`isCustomRolePermission` excludes it).

There is one ledger for the deployment, not one per person. Only the owner can reach it.

### Database

A second D1 database, `open-inspect-<deployment>-budget`, bound to the control-plane Worker as
`BUDGET_DB`.

- Its migrations live in `packages/budget-advisor/migrations/` (today's `0001_init.sql` and
  `0002_seed_categories.sql`).
- `scripts/d1-migrate.sh` already takes a database name and a migrations directory; the deploy
  (`scripts/cloudflare-deploy/deploy.mjs`) calls it a second time for this database.
- Terraform creates the database in `terraform/modules/cloudflare-environment/d1.tf`.
- The control plane never reads this database itself. It hands the binding to the package.

Financial records are therefore held apart from the session index, session events and analytics, and
can be exported or deleted on their own.

### Sync job and daily cron

- A new job kind, `budget.sync`, in `JOB_KINDS` (`src/jobs.ts`), with payload
  `{ institutionId, trigger }` and the retry policy the standalone Worker's queue has today. Its
  handler calls `handleSync`.
- On Cloudflare each job kind is a queue: Terraform adds the queue and its dead-letter queue, and
  `scripts/cloudflare-deploy/config.mjs` binds them (`BUDGET_SYNC_QUEUE`).
- A new entry in `SCHEDULED_JOBS` (`src/scheduled-jobs.ts`) runs `runDailySync` once a day, and its
  cron expression is added to `CONTROL_PLANE_CRONS`. Existing unit tests hold those two lists, and
  the queue retry settings, equal.

### Plaid webhook

`POST /budget/webhooks/plaid` is the one Budget route with no sign-in. It is admitted the way the
Sentry webhook is (`SCM_AGNOSTIC_HANDLER_AUTHENTICATED_ROUTE` with `NO_AUTHORIZATION`) and verified
by the package's existing check of Plaid's signed header. A request that fails the check is rejected
before anything is read or queued.

### Settings and secrets

| Name                          | Kind   | Purpose                              |
| ----------------------------- | ------ | ------------------------------------ |
| `PLAID_ENV`                   | var    | `sandbox` or `production`            |
| `PLAID_CLIENT_ID`             | secret | Plaid API identity                   |
| `PLAID_SECRET`                | secret | Plaid API secret for `PLAID_ENV`     |
| `BUDGET_TOKEN_ENCRYPTION_KEY` | secret | Encrypts Plaid access tokens at rest |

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
  everyone else.
- Data loads the way other pages load it: client components using SWR on `/api/budget/*`, served by
  one catch-all Next route handler that relays to the control plane's `/budget/*` with the signed-in
  person's session.
- Controls come from `components/ui` (button, input, select, checkbox, switch, badge, segmented
  control, popover). Stat rows reuse the analytics stat strip. Charts use Recharts, already a
  dependency, with the `--chart-1` and `--chart-2` tokens.
- `react-plaid-link` is added to the web app for connecting and repairing accounts.

The Advisor tab and the "Ask the advisor" box on Overview are on the boards but are not built in
this piece; a tab that leads nowhere is not shown.

## What moves, what is rewritten, what is dropped

| From the standalone repository                                  | Here                                                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `src/worker/ledger`, `plaid`, `crypto`, `jobs`, `constants.ts`  | Moved into the package as they are                                                                |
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
- `scripts/cloudflare-deploy/config.mjs`: the `BUDGET_DB` binding, the queue producer and consumer,
  the cron expression, the Budget secrets.
- `scripts/cloudflare-deploy/deploy.mjs`: the second migration run.
- `scripts/cloudflare-deploy/changes.mjs`: a change under `packages/budget-advisor/` deploys the
  control plane.
- CI: the package joins the lint, typecheck and test jobs and their path filters; `knip.json` and
  the coverage config learn about it.
- Build order: the package is built after `shared` and before the control plane and the web app.
- `AGENTS.md`: the package table, the dependency graph and a short section on internal apps.

## Tests

- **Package**: its unit tests, and its integration tests in `workerd` against its own migrations,
  with the fake Plaid they use today.
- **Control plane** (integration): for Budget routes, signed out gets 401; a member and an
  administrator get 403; the owner gets 200; a service actor is denied; with no `BUDGET_DB` bound
  the answer is 404. For the webhook, a bad signature is rejected and a good one queues a sync.
  Every package route is registered behind `admit()`.
- **Shared**: owner holds `budget.access`; administrator does not; it cannot be put in a custom
  role.
- **Web**: page tests in the style of the existing pages, including that "Budget" appears in the
  navigation only with the permission.
- **In a browser**: the authenticated local preview (`npm run preview`) with the seed data, checked
  against the boards at desktop and phone widths, in light and dark.

## Before real bank data

Plaid stays on `sandbox` until all of these are true. This replaces the earlier rule that tied
production keys to the tailnet gate.

1. The repository is private.
2. On the deployed instance, a signed-out request to a Budget route gets 401 and a signed-in
   non-owner gets 403.
3. Connecting, syncing, repairing and disconnecting an account work end to end against Plaid's
   sandbox on the deployed instance.
4. Request logs and audit events for Budget routes carry no request or response bodies.

## For the plan to check

- Cloudflare's limit on cron expressions per Worker. This adds a fourth. If the limit is three, the
  daily sync is instead started by the every-minute tick when the day changes.
- That `SCM_AGNOSTIC_HUMAN_USER_ROUTE` admits the web app's relayed session as a person, as the
  analytics routes do with their policy.
- Which control-plane setting holds the public URL to give Plaid for the webhook, and which holds
  the web origin for the bank sign-in return.
- The test that lists the web app's API routes (`delegated-auth-paths.test.ts`) and what it needs
  from a catch-all route.
- Whether the web app imports the package's types from built output, as it does for `shared`.
