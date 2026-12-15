# Budget: recurring payments and the categoriser

Status: approved 2026-12-15.

## Goal

Two additions to Budget (`packages/budget-advisor`):

1. **A categoriser.** As transactions arrive, Claude (Haiku) categorises the ones Plaid left
   uncategorised or was unsure about, and Budget suggests a rule when a merchant keeps landing in
   the same category.
2. **Recurring payments.** A Recurring section, on the web and in the phone app, lists
   subscriptions, bills and loans with merchant logos, a monthly total, upcoming charges and alerts
   (price changes, missed charges, new subscriptions). Plain code finds candidates; Claude (Sonnet)
   reviews the new or unclear ones. Alerts also arrive as push notifications.

Both run on the owner's Claude subscription through the advisor's existing Modal runner, never an
API key. The repository's Automations (which start coding sessions in a repository sandbox) are not
used: they are the wrong shape for ledger work.

## Decisions already made

- The categoriser fills gaps and learns (option C): it only looks at uncategorised and
  low-confidence rows, never overrides a rule or a manual category, and rule suggestions come from
  repeated agreement.
- Recurring detection is hybrid (option A): deterministic detection computes every date, amount and
  alert; Claude only judges (is it recurring, its name and kind, merges).
- Plaid's Recurring Transactions product is not used.
- Models: Haiku for the categoriser, Sonnet for the recurring review.
- Logos come from Plaid's transaction enrichment, which `/transactions/sync` already returns.
- All five Recurring features: list with monthly total, upcoming charges, change alerts, corrections
  that stick, and grouping by kind.
- Push notifications for alerts, one toggle per alert kind. No reminder before large charges.
- The Recurring screen is in the phone app as well as the web.

## Part 1: shared groundwork

### Plaid merchant details

`normalize.ts` keeps four more fields on `PlaidTransaction`, stored as new `transactions` columns:

| Column                      | From Plaid                                                         |
| --------------------------- | ------------------------------------------------------------------ |
| `logo_url`                  | `logo_url`, else the first `counterparties[].logo_url` that is set |
| `website`                   | `website`                                                          |
| `merchant_entity_id`        | `merchant_entity_id`                                               |
| `plaid_category_confidence` | `personal_finance_category.confidence_level`                       |

They are Plaid-owned columns: the upsert overwrites them like `plaid_category`. Only `https:` logo
URLs are stored.

Rows synced before this change have none of these. A new `institutions.refetch_requested` column
(the migration sets it to 1 for every institution) makes the next sync start from a null cursor,
which re-delivers the whole history as `added`; the upsert by `plaid_transaction_id` fills the new
columns without touching owner-set fields. The flag clears when that sync saves its cursor. A flag
rather than clearing the cursor in the migration, so a sync by the previous Worker version during
the deploy cannot use up the refetch.

Screens show the logo, or the merchant name's first letter on a neutral tile when there is none or
it does not load. The local preview's seed gives five merchants inline SVG logos so both cases show
without network access.

### One runner for every Budget agent

The Modal runner (`packages/modal-infra/src/budget_advisor/runner.py`) today calls
`/budget/advisor/turns/{id}/…` only. It is generalised to call a **run path** given in the start
request:

- `api_start_budget_advisor_turn` accepts `run_path` and checks it against an allowlist of two
  shapes: `/budget/advisor/turns/{id}` and `/budget/agent-runs/{id}`, where `{id}` matches the
  ledger's id format. It still accepts `turn_id` (meaning `/budget/advisor/turns/{turn_id}`),
  because Modal deploys through Terraform before the Worker and the previous Worker sends it.
- Everything else is unchanged: the context route supplies model, system prompt, prompt, tools and
  the Claude token; no built-in tools; only Budget's tools; the PreToolUse hook denies anything
  else; settings sources off.
- The finish payload for an agent run is a short summary (the runner's final message), stored for
  the log. Results are written through tools, not the final message.

A new table `agent_runs` (`id`, `kind` in `categorise` | `recurring_review`, `model`, `status` in
`pending` | `running` | `done` | `failed`, `token_hash`, `deadline_at`, `summary`, `error_code`,
`created_at`, `finished_at`) mirrors `advisor_turns`' token handling: the token is hashed, opens
only its run, and stops working at finish or the deadline (`AGENT_RUN_DEADLINE_MS`, below the
runner's own limit). Overdue runs are swept as failed like overdue turns. Routes:
`/budget/agent-runs/:id/context`, `/tools/:name`, `/finish`, left open by the host like the turn
routes because each checks the token.

`AdvisorAccess.startTurn` becomes `startRun({ runPath, token })`; the advisor's chat keeps its
current model. Each run kind names its model in Budget's constants
(`CATEGORISER_MODEL = "claude-haiku-5-5"`, `RECURRING_REVIEW_MODEL = "claude-sonnet-5-5"`).

### When the agents run

Budget's agents step (`runAgentsJob`) runs inline, with no queue of its own: starting a run is one
call to the runner, so a new job kind and its Cloudflare Queue would add infrastructure for nothing.
It runs:

1. at the end of any sync that added or modified transactions (inside the `budget.sync` job),
2. when a `categorise` run finishes and transactions still wait, and
3. daily, in `budget_daily_sync` after the syncs are queued, to pick up runs that failed.

Each agents step, in order:

1. Runs recurring detection (Part 3), which is plain code, and raises alerts.
2. Starts a `categorise` run when transactions need one and no `categorise` run is open.
3. Starts a `recurring_review` run when candidates need review and no such run is open.
4. Sends push notifications for the alerts raised (Part 5).

At most one run of each kind is open at a time (one insert checks it, so two steps at once cannot
both start one); work left over is picked up by the next step. Without the owner's Claude
subscription (`credential()` is null) or without a runner, steps 2 and 3 are skipped and logged;
detection, alerts and Plaid's categories still work. When the runner refuses a run, the run is
marked failed with `runner_unavailable` and the next step tries again.

## Part 2: the categoriser

### What it looks at

A transaction needs categorising when its `category_source` is `none` or `plaid`, and either its
category is Uncategorised or Other, or its Plaid confidence is `LOW` or `UNKNOWN`. Rows with source
`rule`, `manual` or `agent` are never sent. Each run takes at most `CATEGORISER_BATCH_SIZE` (100)
such rows, oldest first, excluding transfers.

### What Haiku gets

Read-only tools:

- `pending_transactions`: the run's batch, with id, date, amount, merchant, description, account
  name and type, Plaid's category and confidence, and website.
- `categories`: the owner's categories (id, name, income or not).
- `merchant_history`: for a merchant key, how its rows are categorised today, counted by category
  and source (manual and rule first).

One write tool:

- `set_categories`: a list of `{ transactionId, categoryId, reason }`. Only ids in the run's batch
  and existing category ids are accepted; `reason` is at most 200 characters. A row it cannot decide
  is simply left out.

The prompt orders the evidence: the owner's past choices for the merchant, then the merchant's name
and website, then Plaid's hint. It is told transfers and income are not its job unless the row is
clearly one.

### Storing its choices

- A new `category_source` value, `agent`. The `transactions` CHECK constraint cannot be altered in
  SQLite, so the migration rebuilds the table once (create, copy every row, drop, rename, recreate
  indexes), with foreign keys deferred.
- A new nullable column `category_reason` holds the agent's reason.
- `RECATEGORISE_SQL` treats `agent` like `manual` unless a rule exists: a rule still wins, Plaid
  updates do not overwrite it.
- Pending-to-posted carries an `agent` category and its reason across, as it already does for
  `manual`.
- `set_categories` re-checks at write time that each row is still not `manual` or `rule`.
- The transactions API returns `categorySource: "agent"` and `categoryReason`. Screens show a small
  "Claude" marker; tapping it shows the reason.

### Rule suggestions

After each categorise run and after any manual category change, plain code finds merchant keys with
no rule where at least `RULE_SUGGESTION_MIN_TRANSACTIONS` (3) rows have source `agent` or `manual`
and all such rows share one category. Each becomes a row in `rule_suggestions` (`merchant_key`,
`category_id`, `transaction_count`, `status` in `open` | `accepted` | `dismissed`, `created_at`).
Accepting saves an ordinary rule through `saveRule`. A dismissed suggestion is not offered again for
the same merchant and category; a different category makes a new suggestion. Routes:
`GET /budget/rule-suggestions`, `POST /budget/rule-suggestions/:id/accept`,
`POST /budget/rule-suggestions/:id/dismiss`.

A manual change to an agent-categorised row is an ordinary manual category and becomes evidence for
`merchant_history`.

## Part 3: recurring payments

### Detection (plain code)

Input: outflows over the last `RECURRING_LOOKBACK_DAYS` (400), excluding transfer pairs, income
categories and pending rows.

1. Group by `merchant_entity_id`, else `merchant_key`.
2. Within a group, cluster amounts: charges within 5% of a cluster's median join it. This splits a
   merchant that carries several subscriptions (Apple: $2.99 iCloud and $10.99 Music).
3. For each cluster, find a cadence from the gaps between consecutive charges:

   | Cadence   | Gap                   | Charges needed |
   | --------- | --------------------- | -------------- |
   | weekly    | 7 ± 2 days            | 3              |
   | biweekly  | 14 ± 3 days           | 3              |
   | monthly   | same day of month ± 4 | 3              |
   | quarterly | 91 ± 10 days          | 2              |
   | yearly    | 365 ± 15 days         | 2              |

   A group whose amounts do not cluster but whose charges keep a monthly or slower cadence (a
   utility bill) becomes one **variable** series.

4. For each series: typical amount (median of the last three), last charge date, next expected date
   (last date plus the cadence; for monthly, the same day of the next month, clamped to the month's
   end), monthly equivalent (yearly ÷ 12, quarterly ÷ 3, weekly × 52 ÷ 12, biweekly × 26 ÷ 12), and
   `amount_kind` `fixed` or `variable`.

Series are matched to existing rows by their match key (group key plus the cluster's amount band) so
detection updates, rather than duplicates, a series. All detection constants live in `constants.ts`.

### Tables

- `recurring_series`: `id`, `name`, `kind` (`subscription` | `bill` | `loan` | `other`), `status`
  (`candidate` | `unsure` | `active` | `not_recurring` | `cancelled`), `decided_by` (`detection` |
  `claude` | `owner`), `cadence`, `amount_kind`, `typical_amount_cents`, `monthly_amount_cents`,
  `last_charge_date`, `next_expected_date`, `missed_cycles`, `logo_url`, `website`, `account_id`,
  `review_reason`, `created_at`, `updated_at`.
- `recurring_series_keys`: (`series_id`, `match_key`). Several keys after a merge.
- `recurring_alerts`: `id`, `series_id`, `kind` (`price_change` | `missed_charge` |
  `new_subscription`), `detail` (JSON: old and new amounts, expected date), `charge_date`,
  `notified_at`, `dismissed_at`, `created_at`. Unique on (`series_id`, `kind`, `charge_date`) so an
  alert is raised once.

A series' transactions are the rows whose group key and amount band match one of its keys; no link
column is added to `transactions`.

### Review (Sonnet)

Series with status `candidate` go to a `recurring_review` run (at most
`RECURRING_REVIEW_BATCH_SIZE`, 30, per run), oldest first. Variable ones are flagged as such in the
prompt, since they are the likeliest false matches. Tools:

- `candidates`: the batch, each with its computed fields and its last 12 charges.
- `active_series`: existing active series (id, name, kind, cadence, amount), for merges.
- `review_series`: one decision per candidate: `recurring` | `not_recurring` | `unsure`, a clean
  `name` (at most 60 characters), a `kind`, an optional `mergeIntoSeriesId`, and a one-line
  `reason`.

`recurring` makes the series `active`; `not_recurring` makes it `not_recurring`; `unsure` makes it
`unsure`, which the owner sees under "Needs your review". A merge moves the candidate's keys to the
target and deletes the candidate. Claude never revisits a series with `decided_by = 'owner'`.

### Owner corrections

Routes under `/budget/recurring`: list (with totals and open alerts), one series with its charges,
`PATCH` (name, kind, status: confirm, not recurring, cancelled), and dismissing an alert. Every
owner change sets `decided_by = 'owner'`. A `cancelled` series that charges again becomes `active`
and raises a `new_subscription` alert.

### Alerts (plain code, during detection)

- **Price change**: a `fixed` active series whose newest charge differs from the typical amount of
  the charges before it by more than 5% and more than $1.
- **Missed charge**: an active series with no charge `RECURRING_GRACE_DAYS` after its expected date
  (weekly 2, biweekly 3, monthly 5, quarterly 10, yearly 15). `missed_cycles` counts consecutive
  misses; at 2 the series shows "May have ended" with a "Did you cancel this?" prompt.
- **New subscription**: a series that becomes active and whose first charge is within the last
  `NEW_SUBSCRIPTION_WINDOW_DAYS` (100). The window is wider than two months because a monthly series
  needs three charges before detection sees it.

## Part 4: screens

### Recurring

Web: a tab at `/budget/recurring` between Transactions and Accounts in `budget-page.tsx`, with a
relay route under `packages/web/src/app/api/budget/recurring`. Phone: a fourth segment in
`apps/mobile/src/app/budget/index.tsx` (Overview, Transactions, Recurring, Advisor), with a badge
for open alerts, and a series screen at `apps/mobile/src/app/budget/recurring/[id].tsx`.

Both show, top to bottom:

1. Monthly total of active series, and "next 30 days: $X across N charges".
2. Open alerts, each with Dismiss; a missed charge also offers "I cancelled it".
3. Needs your review: `unsure` series with Confirm and Not recurring.
4. Upcoming: active series expected in the next 30 days, by date (logo, name, amount, account).
5. All recurring, grouped Subscriptions, Bills, Loans, Other: logo, name, amount, cadence, next date
   or "May have ended".

The series detail (web side panel, phone screen) shows the charge history with a small amount chart,
the name and kind (editable), and Cancelled and Not recurring actions.

### Elsewhere

- Transactions (web and phone): the logo on each row, the "Claude" marker, and open rule suggestions
  at the top with Accept and Dismiss.
- Overview: a "Recurring this month" card linking to the Recurring tab.
- Advisor: a read-only `recurring` tool returning active series and open alerts.

The screens use the existing colour tokens and controls on each platform.

## Part 5: push notifications

Three notification kinds join the existing ones (`@open-inspect/shared` push-notification types and
the phone app's mirrored copy): `budget_price_change`, `budget_missed_charge`,
`budget_new_subscription`, each with a toggle in the phone's Settings → Notifications, on by
default.

- Budget does not send pushes itself. `BudgetDeps` gains `notify(alerts)`, supplied by the host; the
  control plane implements it with the existing Expo push client and the Owner's registered devices
  and preferences. Null `notify` means no pushes.
- An alert is pushed once, when raised (`notified_at` records it). Only alerts whose event date is
  within the last 7 days are pushed, so the first detection over old history sends nothing. The
  event date is the charge's date, or for a missed charge the day it became overdue (expected date
  plus grace), which `recurring_alerts.charge_date` stores.
- When one job raises more than 3 pushable alerts, one summary is sent ("4 recurring changes")
  instead.
- Data is `{ kind, budgetSeriesId }`; tapping opens the series screen, a summary opens the Recurring
  tab. Android uses a new `budget` channel.
- The phone already has `expo-notifications`, so this ships over the air.

## Error handling

- A failed or timed-out run is marked failed with its error code and logged; its rows stay as they
  were and the next step retries them.
- Tool input is validated like the advisor's: unknown ids or categories are reported back to the
  model as tool errors, never written.
- Detection is idempotent: re-running it over the same data changes nothing and raises no alert
  twice.
- A push that fails is logged and not retried; the alert is still on the Recurring screen.

## Testing

- Unit (`budget-advisor`): cadence detection for each cadence, amount clustering (the Apple case), a
  yearly series, a variable bill, next-date clamping, each alert kind and its threshold, the
  backfill push cut-off, the categoriser's row selection, rule-suggestion thresholds and dismissal,
  `normalize.ts` for the new Plaid fields.
- Integration (workerd, real D1): the migration's table rebuild keeps every row and index; an
  agent-run token opens only its run and expires; the agent cannot overwrite manual or rule
  categories; `agent` survives a Plaid update and pending-to-posted; the refetch flag; the recurring
  routes.
- Control plane: the runner start request with `run_path`; `notify` builds the right push messages
  and respects preferences.
- Python: the runner calls the given run path; the start endpoint refuses paths outside the
  allowlist.
- Screens: the authenticated preview with the seed extended by recurring patterns (monthly
  subscriptions, a yearly one, a price change, a missed charge, a variable utility bill); the phone
  screens and notification tap-through in the iOS simulator.

## Delivery

Three pull requests, each merged and published when ready:

1. Plaid merchant details, logos on Transactions (web and phone), the refetch flag.
2. The generalised runner, `agent_runs`, the categoriser, rule suggestions, the "Claude" marker.
3. Recurring detection, review, alerts, push notifications, the Recurring screens on web and phone,
   the Overview card and the advisor's tool.

PR 2 and PR 3 change modal-infra, which deploys through Terraform; app changes that call new
control-plane routes are published after "Deploy Production" succeeds.
