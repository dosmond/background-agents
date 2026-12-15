/**
 * The Node host's configuration.
 *
 * `EnvConfig` (types.ts) is the deployment's configuration on every host;
 * on Workers each field is a binding Terraform declares. The key table below
 * is checked against the type at compile time, so a field added to
 * `EnvConfig` must be added here too.
 *
 * An empty variable counts as unset, as `FOO=` in an env file means "no
 * value" rather than "the empty string".
 *
 * The host's own settings (`PORT`, `HOST`, `DATA_DIR`, `MIGRATIONS_DIR`,
 * `BUDGET_MIGRATIONS_DIR`, `SHUTDOWN_TIMEOUT_MS`) have no Workers counterpart
 * and are read apart.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { EnvConfig } from "../types";

/** A source of configuration values, such as `process.env`. */
export type ConfigSource = Record<string, string | undefined>;

/** Every `EnvConfig` field. `satisfies` fails if the table and the type ever disagree. */
const ENV_CONFIG_KEYS = {
  GITHUB_CLIENT_ID: true,
  GITHUB_CLIENT_SECRET: true,
  GOOGLE_CLIENT_ID: true,
  GOOGLE_CLIENT_SECRET: true,
  BROWSER_AUTH_SECRET: true,
  TOKEN_ENCRYPTION_KEY: true,
  PROVIDER_ACCOUNTS_ENCRYPTION_KEY: true,
  REPO_SECRETS_ENCRYPTION_KEY: true,
  MODAL_TOKEN_ID: true,
  MODAL_TOKEN_SECRET: true,
  MODAL_API_SECRET: true,
  IMAGE_CALLBACK_TOKEN_PEPPER: true,
  SERVICE_AUTH_SECRET_WEB: true,
  SERVICE_AUTH_SECRET_SLACK_BOT: true,
  SERVICE_AUTH_SECRET_GITHUB_BOT: true,
  SERVICE_AUTH_SECRET_LINEAR_BOT: true,
  SLACK_BOT_TOKEN: true,
  EXPO_ACCESS_TOKEN: true,
  GITHUB_APP_ID: true,
  GITHUB_APP_PRIVATE_KEY: true,
  GITHUB_APP_INSTALLATION_ID: true,
  GITHUB_REVIEWER_APP_ID: true,
  GITHUB_REVIEWER_APP_PRIVATE_KEY: true,
  GITHUB_REVIEWER_APP_INSTALLATION_ID: true,
  GITLAB_ACCESS_TOKEN: true,
  GITLAB_NAMESPACE: true,
  DEPLOYMENT_NAME: true,
  APP_NAME: true,
  GITHUB_BOT_USERNAME: true,
  ENABLE_NOOP_PROVIDER: true,
  SCM_PROVIDER: true,
  WORKER_URL: true,
  WEB_APP_URL: true,
  ALLOWED_USERS: true,
  ALLOWED_EMAIL_DOMAINS: true,
  ALLOWED_EMAILS: true,
  ALLOWED_GITHUB_ORGS: true,
  UNSAFE_ALLOW_ALL_USERS: true,
  CF_ACCOUNT_ID: true,
  SANDBOX_PROVIDER: true,
  MODAL_WORKSPACE: true,
  MODAL_ENVIRONMENT: true,
  MODAL_ENVIRONMENT_WEB_SUFFIX: true,
  MODAL_API_URL: true,
  SANDBOX_INACTIVITY_TIMEOUT_MS: true,
  SANDBOX_UNATTENDED_INACTIVITY_TIMEOUT_MS: true,
  SANDBOX_BOOT_TIMEOUT_MS: true,
  EXECUTION_TIMEOUT_MS: true,
  SECRETS_CAP_ENFORCEMENT: true,
  TEAMS_ENFORCEMENT: true,
  LOG_LEVEL: true,
  PLAID_ENV: true,
  PLAID_CLIENT_ID: true,
  PLAID_SECRET: true,
  BUDGET_TOKEN_ENCRYPTION_KEY: true,
} as const satisfies Record<keyof EnvConfig, true>;

/** The `EnvConfig` field names. */
export const ENV_CONFIG_KEY_NAMES: readonly (keyof EnvConfig)[] = Object.keys(
  ENV_CONFIG_KEYS
) as (keyof EnvConfig)[];

/**
 * The variables in `source` named by `names`, and no other: a reader that
 * takes its input through here cannot read a variable its table omits, so
 * the table stays the one list of what the reader depends on.
 */
function pickVariables<Name extends string>(
  source: ConfigSource,
  names: readonly Name[]
): Record<Name, string | undefined> {
  const picked = {} as Record<Name, string | undefined>;
  for (const name of names) picked[name] = source[name];
  return picked;
}

/** The host's own variables; `readNodeHostSettings` reads through this table only. */
const NODE_HOST_VARIABLE_NAMES = [
  "HOST",
  "PORT",
  "DATA_DIR",
  "MIGRATIONS_DIR",
  "BUDGET_MIGRATIONS_DIR",
  "SHUTDOWN_TIMEOUT_MS",
] as const;

/** What the process itself needs: where to listen and where its files live. */
export interface NodeHostSettings {
  /** Interface to listen on; `HOST`, else DEFAULT_HOST. */
  host: string;
  /** `PORT`, else DEFAULT_PORT, the port the Worker's local dev server uses. */
  port: number;
  /** `DATA_DIR`: the global store, the session files, and the host alarm index live here. */
  dataDir: string;
  /** `MIGRATIONS_DIR`: the D1 migration files, applied to the global store at boot. */
  migrationsDir: string;
  /**
   * `BUDGET_MIGRATIONS_DIR`: Budget's migration files. Set, the host keeps Budget's ledger in
   * its own database file in `dataDir` and applies them to it at boot; unset, it runs without
   * Budget.
   */
  budgetMigrationsDir?: string;
  /** `SHUTDOWN_TIMEOUT_MS`: how long a drain waits for work before the host is forced down. */
  shutdownTimeoutMs: number;
}

const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_PORT = 8787;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

/**
 * The migrations as the repository lays them out, relative to this module:
 * `src/node` and the bundle's `dist/node` sit at the same depth below the
 * repository root.
 */
export const DEFAULT_MIGRATIONS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../terraform/d1/migrations"
);

/** The host's settings from `source`; `DATA_DIR` is the one with no default. */
export function readNodeHostSettings(source: ConfigSource): NodeHostSettings {
  const variables = pickVariables(source, NODE_HOST_VARIABLE_NAMES);
  const dataDir = present(variables.DATA_DIR);
  if (dataDir === undefined) {
    throw new Error("DATA_DIR is required: the directory that holds the host's databases");
  }
  return {
    host: present(variables.HOST) ?? DEFAULT_HOST,
    port: integer("PORT", variables.PORT, DEFAULT_PORT),
    dataDir: resolve(dataDir),
    migrationsDir: resolve(present(variables.MIGRATIONS_DIR) ?? DEFAULT_MIGRATIONS_DIR),
    ...optionalPath("budgetMigrationsDir", variables.BUDGET_MIGRATIONS_DIR),
    shutdownTimeoutMs: integer(
      "SHUTDOWN_TIMEOUT_MS",
      variables.SHUTDOWN_TIMEOUT_MS,
      DEFAULT_SHUTDOWN_TIMEOUT_MS
    ),
  };
}

function optionalPath<Key extends string>(
  key: Key,
  value: string | undefined
): Partial<Record<Key, string>> {
  const raw = present(value);
  return raw === undefined ? {} : ({ [key]: resolve(raw) } as Record<Key, string>);
}

function present(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

function integer(name: string, value: string | undefined, fallback: number): number {
  const raw = present(value);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a non-negative integer, got ${raw}`);
  return Number(raw);
}
