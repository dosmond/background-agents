/** Every default lives here once. Durations carry their unit in the name. */

/** Days of transaction history requested when an institution is first connected. Plaid's maximum. */
export const TRANSACTION_HISTORY_DAYS = 730;

/** Two entries can pair as a transfer when their dates are at most this many days apart. */
export const TRANSFER_MATCH_WINDOW_DAYS = 5;

/** An account whose last successful sync is older than this is shown as stale. */
export const STALE_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

/** Investment transactions have no sync cursor, so each run refetches this far back. */
export const INVESTMENT_RESYNC_OVERLAP_DAYS = 30;

/** Statements sent per `db.batch()` call. */
export const D1_BATCH_STATEMENTS = 100;

/** Rows requested per page from Plaid's sync and investment endpoints. Plaid's maximum. */
export const PLAID_PAGE_SIZE = 500;

/** A Plaid webhook signed longer ago than this is rejected. */
export const WEBHOOK_MAX_AGE_SECONDS = 300;

/** First retry delay for a failed sync; doubles on each further attempt. */
export const SYNC_RETRY_BASE_DELAY_MS = 60_000;

/** Times a sync restarts its page loop when Plaid reports data changed mid-pagination. */
export const MAX_PAGINATION_RESTARTS = 3;

/** Default and maximum rows per page from the transactions API. */
export const TRANSACTIONS_API_PAGE_SIZE = 100;

/** Plaid allows this many connected institutions on the Trial plan, for the life of the account. */
export const PLAID_TRIAL_ITEM_LIMIT = 10;

export const UNCATEGORISED_CATEGORY_ID = "uncategorised";

/** Upper bound on pages fetched in one transactions sync, as a guard against a runaway loop. */
export const MAX_SYNC_PAGES = 400;

/**
 * Retries after a sync's first failure. A host's queue must allow at least this many
 * redeliveries (on Cloudflare, the consumer's `max_retries`).
 */
export const SYNC_MAX_RETRIES = 5;

/** How long a fetched Plaid webhook verification key is reused before it is fetched again. */
export const WEBHOOK_KEY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * How long the runner has to answer one advisor question. After this its token stops working and
 * the turn shows as failed.
 */
export const ADVISOR_TURN_DEADLINE_MS = 10 * 60 * 1000;

/** Follow-up questions kept from one advisor answer. */
export const MAX_ADVISOR_FOLLOW_UPS = 3;

/** Longest question the advisor accepts, in characters. */
export const MAX_ADVISOR_QUESTION_LENGTH = 2000;

/** Longest answer the runner may store, in characters. */
export const MAX_ADVISOR_ANSWER_LENGTH = 40_000;

/** Most transactions one advisor tool call returns or shows. */
export const MAX_ADVISOR_TRANSACTIONS = 50;

/** Most rows one grouped advisor query returns. */
export const MAX_ADVISOR_GROUPS = 40;

/** Longest date range one advisor query covers, in days. */
export const MAX_ADVISOR_RANGE_DAYS = 1100;

/** How long an agent run's token works. Above the runner's own limit, so the runner reports a timeout. */
export const AGENT_RUN_DEADLINE_MS = 10 * 60 * 1000;

/** The Claude model the categoriser asks for: cheap and quick, for a simple, frequent job. */
export const CATEGORISER_MODEL = "claude-haiku-5-5";

/** Most transactions one categorise run is given. */
export const CATEGORISER_BATCH_SIZE = 100;

/** Longest reason the categoriser may store for one transaction, in characters. */
export const MAX_CATEGORY_REASON_LENGTH = 200;

/** Longest closing summary an agent run may store, in characters. */
export const MAX_AGENT_RUN_SUMMARY_LENGTH = 2000;

/** Plaid confidence levels low enough for the categoriser to take a second look. */
export const LOW_PLAID_CONFIDENCE = ["LOW", "UNKNOWN"] as const;

/** Transactions that must agree on a merchant's category before a rule is suggested. */
export const RULE_SUGGESTION_MIN_TRANSACTIONS = 3;

/** How far back recurring detection looks for charges, in days. */
export const RECURRING_LOOKBACK_DAYS = 400;

/** A charge joins an amount cluster when it is within this fraction of the cluster's median. */
export const RECURRING_AMOUNT_TOLERANCE = 0.05;

/** The Claude model that reviews what detection found: better judgement than the categoriser's. */
export const RECURRING_REVIEW_MODEL = "claude-sonnet-5-5";

/** Most candidate series one recurring_review run is given. */
export const RECURRING_REVIEW_BATCH_SIZE = 30;

/** Charges of a series the review sees, newest first. */
export const RECURRING_REVIEW_CHARGES = 12;

/** Longest name Claude may give a series, in characters. */
export const MAX_RECURRING_NAME_LENGTH = 60;

/** A price change must exceed this fraction of the typical amount, and `RECURRING_PRICE_CHANGE_MIN_CENTS`. */
export const RECURRING_PRICE_CHANGE_FRACTION = 0.05;

/** A price change must exceed this many cents, and `RECURRING_PRICE_CHANGE_FRACTION`. */
export const RECURRING_PRICE_CHANGE_MIN_CENTS = 100;

/** Missed expected charges in a row after which a series "may have ended". */
export const RECURRING_ENDED_AFTER_MISSES = 2;

/** A series that turns active is new when its first charge is this recent, in days. */
export const NEW_SUBSCRIPTION_WINDOW_DAYS = 100;

/** Alerts whose event is older than this, in days, are shown but never pushed. */
export const RECURRING_PUSH_WINDOW_DAYS = 7;

/** "Upcoming" on the Recurring screen covers this many days. */
export const RECURRING_UPCOMING_DAYS = 30;

/**
 * Detection raises an alert only for an event this recent, in days, so the first detection over a
 * year of history does not fill the screen with old price changes and misses.
 */
export const RECURRING_ALERT_WINDOW_DAYS = 45;
