/**
 * Type definitions for Open-Inspect Control Plane.
 */

import type { CacheStore } from "@open-inspect/shared/cache-store";
import type { SqlDatabase } from "./db/sql-database";
import type { Jobs } from "./jobs";
import type { FetchClient, QueueMetricsSource } from "./platform-ports";
import type { SessionRuntimeDispatch } from "./session/runtime-client";
import type { ObjectStorage } from "./storage/object-storage";

/**
 * The deployment's configuration: variables and secrets, every one a string,
 * so any host can supply them.
 */
export interface EnvConfig {
  // Secrets
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  BROWSER_AUTH_SECRET?: string;
  TOKEN_ENCRYPTION_KEY: string;
  PROVIDER_ACCOUNTS_ENCRYPTION_KEY: string;
  REPO_SECRETS_ENCRYPTION_KEY?: string;
  MODAL_TOKEN_ID?: string;
  MODAL_TOKEN_SECRET?: string;
  MODAL_API_SECRET?: string; // Shared secret for authenticating with Modal endpoints
  // Pepper for image-build callback token hashes.
  IMAGE_CALLBACK_TOKEN_PEPPER?: string;
  // Per-service sig1 verification keys. Absent ⇒ that service cannot
  // authenticate.
  SERVICE_AUTH_SECRET_WEB?: string;
  SERVICE_AUTH_SECRET_SLACK_BOT?: string;
  SERVICE_AUTH_SECRET_GITHUB_BOT?: string;
  SERVICE_AUTH_SECRET_LINEAR_BOT?: string;
  SLACK_BOT_TOKEN?: string; // Slack bot token for agent-initiated chat.postMessage calls
  // Expo access token for push notifications; only needed when the Expo project enforces push security.
  EXPO_ACCESS_TOKEN?: string;

  // GitHub App secrets (for git operations)
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_APP_INSTALLATION_ID?: string;

  // Optional second GitHub App whose installation token submits code reviews,
  // brokered to review sandboxes by GET /sessions/:id/review-token. All three
  // unset means the deployment runs no reviewer App.
  GITHUB_REVIEWER_APP_ID?: string;
  GITHUB_REVIEWER_APP_PRIVATE_KEY?: string;
  GITHUB_REVIEWER_APP_INSTALLATION_ID?: string;

  // GitLab secrets (for git operations and API access when SCM_PROVIDER=gitlab)
  GITLAB_ACCESS_TOKEN?: string;
  GITLAB_NAMESPACE?: string; // Group namespace to scope repository listing

  // Variables
  DEPLOYMENT_NAME: string;
  APP_NAME?: string; // Display name for user-visible UI, PR footers, and HTTP User-Agent headers
  GITHUB_BOT_USERNAME: string; // GitHub App bot login used for self-origin checks
  ENABLE_NOOP_PROVIDER?: string; // "true" exposes the noop test model provider
  SCM_PROVIDER?: string; // Source control provider for this deployment (default: github)
  WORKER_URL?: string; // Base URL for the worker (for callbacks)
  WEB_APP_URL?: string; // Base URL for the web app (for PR links)
  ALLOWED_USERS?: string;
  ALLOWED_EMAIL_DOMAINS?: string;
  ALLOWED_EMAILS?: string;
  ALLOWED_GITHUB_ORGS?: string;
  UNSAFE_ALLOW_ALL_USERS?: string;
  CF_ACCOUNT_ID?: string; // Cloudflare account ID
  SANDBOX_PROVIDER?: string; // "modal" (default) or "modal-vm"
  MODAL_WORKSPACE?: string; // Modal workspace name
  MODAL_ENVIRONMENT?: string; // Modal environment name for dashboard URLs
  MODAL_ENVIRONMENT_WEB_SUFFIX?: string; // Modal environment web suffix for endpoint URLs
  // Origin serving the Modal functions by path, in place of their derived
  // `*.modal.run` hosts. Unset in every cloud deployment; a proxy or a
  // stand-in server sets it.
  MODAL_API_URL?: string;

  // Sandbox lifecycle configuration
  SANDBOX_INACTIVITY_TIMEOUT_MS?: string; // Inactivity timeout in ms; defaults to DEFAULT_INACTIVITY_CONFIG.timeoutMs
  SANDBOX_UNATTENDED_INACTIVITY_TIMEOUT_MS?: string; // Unattended inactivity timeout in ms; defaults to DEFAULT_INACTIVITY_CONFIG.unattendedTimeoutMs
  SANDBOX_BOOT_TIMEOUT_MS?: string; // Longest a connected sandbox may boot before it is failed, in ms; defaults to DEFAULT_BOOT_BUDGET_CONFIG
  EXECUTION_TIMEOUT_MS?: string; // Max processing time for one message before auto-fail, for sessions and for the automation runs watching them; overridden per session by sandboxTimeoutMs, and falls back to DEFAULT_SANDBOX_TIMEOUT_SECONDS
  SECRETS_CAP_ENFORCEMENT?: string; // "enforce" (default) fails spawn/build on oversized secret payloads; set "warn" to only log
  TEAMS_ENFORCEMENT?: string; // "off" | "shadow" (default) | "on"

  // Logging
  LOG_LEVEL?: string; // "debug" | "info" | "warn" | "error" (default: "info")

  // Budget (packages/budget-advisor). All unset: Budget's screens read the ledger, and
  // anything that talks to Plaid answers that Plaid is not set up. See budget/deps.ts.
  PLAID_ENV?: string; // "sandbox" (default) or "production"
  PLAID_CLIENT_ID?: string;
  PLAID_SECRET?: string;
  BUDGET_TOKEN_ENCRYPTION_KEY?: string; // Base64 of 32 bytes; encrypts Plaid access tokens at rest
}

/**
 * The deployment-wide ports the host supplies. Each field keeps the name of
 * the Worker binding it stands in for, so services read the same `env` on
 * every host; the host's composition root builds the record
 * (`cloudflare/platform.ts` on Workers).
 */
export interface Platform {
  /** The global store. Request paths take it injected and instrumented (`ctx.db`), never from here. */
  DB: SqlDatabase;
  /** Delivery to session runtimes, addressed by session id. */
  SESSION: SessionRuntimeDispatch;
  /** Short-lived cache for the /repos listing. */
  REPOS_CACHE: CacheStore;
  /** Media artifacts: screenshots, uploads, session media. */
  MEDIA_BUCKET: ObjectStorage;
  /** The slack-bot service, when deployed. */
  SLACK_BOT?: FetchClient;
  /** The linear-bot service, when deployed. */
  LINEAR_BOT?: FetchClient;
  /** GitHub Autofix queues, read for health metrics only. */
  AUTOFIX_QUEUE?: QueueMetricsSource;
  AUTOFIX_DLQ?: QueueMetricsSource;
  /** Durable background work supplied by every host. */
  JOBS: Jobs;
  /**
   * Budget's own database, apart from the global store. Absent on a host that does not run
   * Budget; its routes then answer that Budget is not set up.
   */
  BUDGET_DB?: SqlDatabase;
}

/** What the application runs against: its configuration and the platform ports. */
export interface Env extends EnvConfig, Platform {}

/** Authenticated client state stored in session-runtime memory. */
export interface ClientInfo {
  participantId: string;
  userId: string;
  name: string;
  avatar?: string;
  status: "active" | "idle" | "away";
  lastSeen: number;
  clientId: string;
  /** Wall-clock time when this connection's authorization lease expires. */
  authorizationExpiresAt: number;
  lastFetchHistoryAtMs?: number;
}
