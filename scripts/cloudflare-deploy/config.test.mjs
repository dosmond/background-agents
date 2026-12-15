import assert from "node:assert/strict";
import test from "node:test";

import {
  ConfigError,
  CONTROL_PLANE_CRONS,
  TRACE_SAMPLING_RATE,
  controlPlaneMigrations,
  planWorkers,
  readSettings,
  requiredKvTitles,
  secretActions,
} from "./config.mjs";

const BASE = Object.freeze({
  DEPLOYMENT_NAME: "acme",
  CLOUDFLARE_ACCOUNT_ID: "account",
  CLOUDFLARE_WORKER_SUBDOMAIN: "acct",
  GH_APP_ID: "1",
  GH_APP_PRIVATE_KEY: "private-key",
  GH_APP_INSTALLATION_ID: "2",
  GH_OAUTH_CLIENT_ID: "github-id",
  GH_OAUTH_CLIENT_SECRET: "github-secret",
  ALLOWED_USERS: "octocat",
  TOKEN_ENCRYPTION_KEY: "token-key",
  REPO_SECRETS_ENCRYPTION_KEY: "repo-key",
  NEXTAUTH_SECRET: "test-browser-auth-secret-with-32-characters",
  MODAL_WORKSPACE: "workspace",
  MODAL_API_SECRET: "modal-secret",
  SLACK_BOT_TOKEN: "xoxb-token",
  SLACK_SIGNING_SECRET: "signing",
});

function settings(overrides = {}) {
  return readSettings({ ...BASE, ...overrides });
}

function resources(s, extra = {}) {
  return {
    kvIds: Object.fromEntries(requiredKvTitles(s).map((title) => [title, `id-${title}`])),
    d1DatabaseId: "d1-id",
    budgetD1DatabaseId: "budget-d1-id",
    controlPlaneMigrationTag: null,
    ...extra,
  };
}

function plan(overrides = {}, extra = {}) {
  const s = settings(overrides);
  return planWorkers(s, resources(s, extra));
}

function worker(p, key) {
  return p.workers.find((w) => w.key === key);
}

function rejects(overrides, pattern) {
  assert.throws(
    () => settings(overrides),
    (error) => error instanceof ConfigError && error.messages.some((m) => pattern.test(m)),
    `expected a configuration error matching ${pattern}`
  );
}

// ---------------------------------------------------------------------------
// Names shared with Terraform
// ---------------------------------------------------------------------------

test("Worker and resource names match the Terraform module", () => {
  const p = plan({
    ENABLE_GITHUB_BOT: "true",
    GH_WEBHOOK_SECRET: "w",
    GH_BOT_USERNAME: "bot[bot]",
  });
  const cp = worker(p, "control-plane").wrangler;
  assert.equal(cp.name, "open-inspect-control-plane-acme");
  assert.deepEqual(cp.d1_databases, [
    { binding: "DB", database_id: "d1-id", database_name: "open-inspect-acme" },
    {
      binding: "BUDGET_DB",
      database_id: "budget-d1-id",
      database_name: "open-inspect-acme-budget",
    },
  ]);
  assert.deepEqual(cp.kv_namespaces, [
    { binding: "REPOS_CACHE", id: "id-open-inspect-session-index-acme" },
  ]);
  assert.deepEqual(cp.r2_buckets, [
    { binding: "MEDIA_BUCKET", bucket_name: "open-inspect-media-acme" },
  ]);
  assert.deepEqual(
    cp.queues.consumers.map((c) => [c.queue, c.dead_letter_queue, c.max_retries, c.retry_delay]),
    [
      [
        "open-inspect-image-build-finalization-acme",
        "open-inspect-image-build-finalization-dlq-acme",
        12,
        15,
      ],
      ["open-inspect-budget-sync-acme", "open-inspect-budget-sync-dlq-acme", 5, 60],
      ["open-inspect-github-autofix-acme", "open-inspect-github-autofix-dlq-acme", 4, 30],
    ]
  );
  assert.deepEqual(
    cp.queues.producers.find((producer) => producer.binding === "BUDGET_SYNC_QUEUE"),
    { binding: "BUDGET_SYNC_QUEUE", queue: "open-inspect-budget-sync-acme" }
  );
  assert.equal(worker(p, "github-bot").wrangler.name, "open-inspect-github-bot-acme");
});

test("Budget syncs one institution at a time", () => {
  const consumer = worker(plan(), "control-plane").wrangler.queues.consumers.find(
    (c) => c.queue === "open-inspect-budget-sync-acme"
  );
  assert.equal(consumer.max_batch_size, 1);
  assert.equal(consumer.max_concurrency, 1);
});

test("Budget's Plaid settings are optional, set together, and sandbox by default", () => {
  const cp = worker(plan(), "control-plane");
  assert.equal(cp.wrangler.vars.PLAID_ENV, "sandbox");
  for (const name of ["PLAID_CLIENT_ID", "PLAID_SECRET", "BUDGET_TOKEN_ENCRYPTION_KEY"]) {
    assert.deepEqual(cp.secrets[name], { value: "", kind: "config" }, name);
  }

  const key = Buffer.alloc(32, 7).toString("base64");
  const configured = worker(
    plan({
      PLAID_ENV: "production",
      PLAID_CLIENT_ID: "client",
      PLAID_SECRET: "secret",
      BUDGET_TOKEN_ENCRYPTION_KEY: key,
    }),
    "control-plane"
  );
  assert.equal(configured.wrangler.vars.PLAID_ENV, "production");
  assert.equal(configured.secrets.PLAID_CLIENT_ID.value, "client");
  assert.equal(configured.secrets.PLAID_SECRET.value, "secret");
  assert.equal(configured.secrets.BUDGET_TOKEN_ENCRYPTION_KEY.value, key);

  rejects({ PLAID_ENV: "development" }, /PLAID_ENV must be/);
  rejects({ PLAID_CLIENT_ID: "client" }, /set together/);
  rejects(
    { PLAID_CLIENT_ID: "client", PLAID_SECRET: "secret", BUDGET_TOKEN_ENCRYPTION_KEY: "short" },
    /BUDGET_TOKEN_ENCRYPTION_KEY must be/
  );
});

test("an imported media bucket name is honoured", () => {
  const cp = worker(plan({ R2_MEDIA_BUCKET_NAME: "legacy-media" }), "control-plane").wrangler;
  assert.equal(cp.r2_buckets[0].bucket_name, "legacy-media");
});

test("a missing KV namespace points at the Terraform apply", () => {
  const s = settings();
  assert.throws(() => planWorkers(s, resources(s, { kvIds: {} })), /Run the Terraform apply/);
});

test("Workers keep the settings Terraform gives the script", () => {
  const cp = worker(plan(), "control-plane").wrangler;
  assert.equal(cp.workers_dev, true);
  assert.equal(cp.no_bundle, true);
  assert.equal(cp.main, "dist/index.js");
  assert.deepEqual(cp.observability.logs, {
    enabled: true,
    head_sampling_rate: 1,
    invocation_logs: true,
  });
  assert.deepEqual(cp.observability.traces, {
    enabled: true,
    head_sampling_rate: TRACE_SAMPLING_RATE,
  });
  assert.deepEqual(cp.triggers.crons, [...CONTROL_PLANE_CRONS]);
});

// ---------------------------------------------------------------------------
// Durable Object migrations
// ---------------------------------------------------------------------------

test("fresh and v1 control planes get only the SessionDO migration", () => {
  for (const tag of [null, "", "v1"]) {
    assert.deepEqual(controlPlaneMigrations(tag), [
      { tag: "v1", new_sqlite_classes: ["SessionDO"] },
    ]);
  }
});

test("a v2 control plane retires SchedulerDO and a v3 one stays put", () => {
  for (const tag of ["v2", "v3"]) {
    const migrations = controlPlaneMigrations(tag);
    assert.deepEqual(
      migrations.map((m) => m.tag),
      ["v1", "v2", "v3"]
    );
    assert.deepEqual(migrations.at(-1), { tag: "v3", deleted_classes: ["SchedulerDO"] });
  }
});

test("an unknown migration tag refuses to deploy", () => {
  assert.throws(() => controlPlaneMigrations("v9"), /unknown Durable Object migration tag/);
});

test("the SESSION binding ships with its migration", () => {
  const cp = worker(plan({}, { controlPlaneMigrationTag: null }), "control-plane").wrangler;
  assert.deepEqual(cp.durable_objects.bindings, [{ name: "SESSION", class_name: "SessionDO" }]);
});

// ---------------------------------------------------------------------------
// Access control and sign-in (were terraform checks.tf)
// ---------------------------------------------------------------------------

test("no allowlist and no unsafe opt-in is rejected", () => {
  rejects({ ALLOWED_USERS: "" }, /At least one access control allowlist/);
});

test("no complete sign-in provider is rejected", () => {
  rejects(
    { GH_OAUTH_CLIENT_ID: "", GH_OAUTH_CLIENT_SECRET: "" },
    /complete OAuth sign-in provider/
  );
});

test("a partial OAuth pair is rejected", () => {
  rejects({ GH_OAUTH_CLIENT_SECRET: "" }, /GH_OAUTH_CLIENT_ID and GH_OAUTH_CLIENT_SECRET/);
  rejects({ GOOGLE_CLIENT_ID: "google" }, /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/);
});

test("Google sign-in needs a provider-neutral rule", () => {
  rejects({ GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "gs" }, /Google sign-in requires/);
  assert.ok(
    settings({
      GOOGLE_CLIENT_ID: "g",
      GOOGLE_CLIENT_SECRET: "gs",
      ALLOWED_EMAIL_DOMAINS: "example.com",
    })
  );
});

test("only the enabled OAuth pairs reach the control plane", () => {
  const google = worker(
    plan({
      GH_OAUTH_CLIENT_ID: "",
      GH_OAUTH_CLIENT_SECRET: "",
      GOOGLE_CLIENT_ID: "g",
      GOOGLE_CLIENT_SECRET: "gs",
      ALLOWED_EMAILS: "a@example.com",
    }),
    "control-plane"
  );
  assert.equal(google.wrangler.vars.GOOGLE_CLIENT_ID, "g");
  assert.equal(google.wrangler.vars.GITHUB_CLIENT_ID, undefined);
  const actions = secretActions(google);
  assert.equal(actions.upload.GOOGLE_CLIENT_SECRET, "gs");
  assert.ok(
    actions.remove.includes("GITHUB_CLIENT_SECRET"),
    "a disabled pair's stale secret is removed"
  );
});

test("a Vercel custom domain becomes the control plane's web origin", () => {
  const vars = worker(plan({ VERCEL_CUSTOM_DOMAIN: "app.example.com" }), "control-plane").wrangler
    .vars;
  assert.equal(vars.WEB_APP_URL, "https://app.example.com");
  const fallback = worker(plan(), "control-plane").wrangler.vars;
  assert.equal(fallback.WEB_APP_URL, "https://open-inspect-acme.vercel.app");
});

test("a Vercel custom domain must be a bare hostname", () => {
  rejects(
    { VERCEL_CUSTOM_DOMAIN: "https://app.example.com" },
    /VERCEL_CUSTOM_DOMAIN must be a bare hostname/
  );
});

// ---------------------------------------------------------------------------
// Bots
// ---------------------------------------------------------------------------

test("bot default models keep their previous defaults", () => {
  const p = plan({
    ENABLE_GITHUB_BOT: "true",
    GH_WEBHOOK_SECRET: "w",
    GH_BOT_USERNAME: "bot[bot]",
    ENABLE_LINEAR_BOT: "true",
    LINEAR_CLIENT_ID: "l",
    LINEAR_CLIENT_SECRET: "l",
    LINEAR_WEBHOOK_SECRET: "l",
  });
  assert.equal(worker(p, "github-bot").wrangler.vars.DEFAULT_MODEL, "anthropic/claude-haiku-5-5");
  assert.equal(worker(p, "slack-bot").wrangler.vars.DEFAULT_MODEL, "claude-haiku-5-5");
  assert.equal(worker(p, "linear-bot").wrangler.vars.DEFAULT_MODEL, "claude-sonnet-5-5");
  assert.equal(
    worker(p, "linear-bot").wrangler.vars.WORKER_URL,
    "https://open-inspect-linear-bot-acme.acct.workers.dev"
  );
});

for (const bad of [
  "anthropic/",
  "claude-",
  "/x",
  "anthropic/ claude-haiku-5-5",
  "claude-haiku-5-5 ",
  "a/b/c",
  "haiku",
]) {
  test(`bot default model ${JSON.stringify(bad)} is rejected`, () => {
    rejects({ SLACK_BOT_DEFAULT_MODEL: bad }, /SLACK_BOT_DEFAULT_MODEL must be/);
  });
}

test("enabled bots require their credentials", () => {
  rejects({ SLACK_BOT_TOKEN: "" }, /ENABLE_SLACK_BOT/);
  rejects({ ENABLE_GITHUB_BOT: "true" }, /ENABLE_GITHUB_BOT/);
  rejects({ ENABLE_LINEAR_BOT: "true" }, /ENABLE_LINEAR_BOT/);
});

test("disabled bots are not deployed or bound", () => {
  const p = plan({ ENABLE_SLACK_BOT: "false", SLACK_BOT_TOKEN: "" });
  assert.deepEqual(
    p.workers.map((w) => w.key),
    ["control-plane"]
  );
  assert.deepEqual(worker(p, "control-plane").wrangler.services, []);
});

test("service bindings can be held back for a first deploy", () => {
  const p = plan({ ENABLE_SERVICE_BINDINGS: "false" });
  assert.deepEqual(worker(p, "control-plane").wrangler.services, []);
  assert.deepEqual(worker(p, "slack-bot").wrangler.services, []);
});

test("booleans must be true or false", () => {
  rejects({ ENABLE_SLACK_BOT: "yes" }, /ENABLE_SLACK_BOT must be "true" or "false"/);
});

// ---------------------------------------------------------------------------
// Reviewer App
// ---------------------------------------------------------------------------

const REVIEWER = {
  GH_REVIEWER_USERNAME: "my-reviewer[bot]",
  GH_REVIEWER_APP_ID: "2",
  GH_REVIEWER_APP_PRIVATE_KEY: "reviewer-private-key",
  GH_REVIEWER_APP_INSTALLATION_ID: "22",
};
const GITHUB_BOT = {
  ENABLE_GITHUB_BOT: "true",
  GH_WEBHOOK_SECRET: "w",
  GH_BOT_USERNAME: "my-app[bot]",
};

test("the reviewer App is disabled by default and binds no empty secrets", () => {
  const cp = secretActions(worker(plan(), "control-plane"));
  for (const name of [
    "GITHUB_REVIEWER_APP_ID",
    "GITHUB_REVIEWER_APP_PRIVATE_KEY",
    "GITHUB_REVIEWER_APP_INSTALLATION_ID",
  ]) {
    assert.equal(cp.upload[name], undefined);
    assert.ok(cp.remove.includes(name), `${name} is removed when unconfigured`);
  }
});

test("the reviewer App coexists with the main App and the bot needs only the login", () => {
  const p = plan({ ...GITHUB_BOT, ...REVIEWER });
  const cp = secretActions(worker(p, "control-plane"));
  assert.equal(cp.upload.GITHUB_REVIEWER_APP_PRIVATE_KEY, "reviewer-private-key");
  assert.equal(cp.upload.GITHUB_REVIEWER_APP_ID, "2");
  assert.equal(cp.upload.GITHUB_REVIEWER_APP_INSTALLATION_ID, "22");
  assert.equal(cp.upload.GITHUB_APP_PRIVATE_KEY, "private-key");
  const bot = worker(p, "github-bot");
  assert.equal(bot.wrangler.vars.GITHUB_REVIEWER_USERNAME, "my-reviewer[bot]");
  assert.equal(secretActions(bot).upload.GITHUB_REVIEWER_APP_PRIVATE_KEY, undefined);
});

test("the reviewer login and credentials must be set together", () => {
  rejects({ GH_REVIEWER_USERNAME: "my-reviewer[bot]" }, /GH_REVIEWER_USERNAME and all three/);
  const without = (name) =>
    Object.fromEntries(Object.entries(REVIEWER).filter(([key]) => key !== name));
  rejects(without("GH_REVIEWER_USERNAME"), /GH_REVIEWER_USERNAME and all three/);
  rejects(without("GH_REVIEWER_APP_PRIVATE_KEY"), /GH_REVIEWER_USERNAME and all three/);
});

// ---------------------------------------------------------------------------
// Classifier
// ---------------------------------------------------------------------------

test("the Slack and Linear bots get no classifier keys and delete the old ones", () => {
  const p = plan({
    ENABLE_LINEAR_BOT: "true",
    LINEAR_CLIENT_ID: "l",
    LINEAR_CLIENT_SECRET: "l",
    LINEAR_WEBHOOK_SECRET: "l",
    ANTHROPIC_API_KEY: "anthropic-key",
    CLASSIFICATION_MODEL: "openai/gpt-5.4",
    CLASSIFICATION_OPENAI_API_KEY: "openai-key",
    CLASSIFICATION_REASONING_EFFORT: "low",
  });
  for (const key of ["slack-bot", "linear-bot"]) {
    const bot = worker(p, key);
    const actions = secretActions(bot);
    for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "BEDROCK_API_KEY"]) {
      assert.equal(actions.upload[name], undefined, `${key} does not upload ${name}`);
      assert.ok(actions.remove.includes(name), `${key} deletes ${name}`);
    }
    assert.equal(bot.wrangler.vars.CLASSIFICATION_MODEL, undefined);
    assert.equal(bot.wrangler.vars.CLASSIFICATION_REASONING_EFFORT, undefined);
  }
});

test("an old classifier setting no longer fails validation", () => {
  assert.ok(
    settings({ CLASSIFICATION_MODEL: "mistral-large", CLASSIFICATION_REASONING_EFFORT: " low" })
  );
});

// ---------------------------------------------------------------------------
// Control-plane runtime settings
// ---------------------------------------------------------------------------

test("sandbox timeouts reach the control plane with their defaults", () => {
  const vars = worker(plan(), "control-plane").wrangler.vars;
  assert.equal(vars.SANDBOX_INACTIVITY_TIMEOUT_MS, "600000");
  assert.equal(vars.SANDBOX_UNATTENDED_INACTIVITY_TIMEOUT_MS, "120000");
  assert.equal(vars.SANDBOX_BOOT_TIMEOUT_MS, "1800000");
  assert.equal(vars.TEAMS_ENFORCEMENT, "shadow");
});

test("timeouts are validated", () => {
  rejects(
    { SANDBOX_UNATTENDED_INACTIVITY_TIMEOUT_MS: "59999" },
    /SANDBOX_UNATTENDED_INACTIVITY_TIMEOUT_MS/
  );
  rejects({ SANDBOX_UNATTENDED_INACTIVITY_TIMEOUT_MS: "60000.5" }, /whole number/);
  rejects(
    { SANDBOX_UNATTENDED_INACTIVITY_TIMEOUT_MS: "9007199254740993" },
    /SANDBOX_UNATTENDED_INACTIVITY_TIMEOUT_MS/
  );
  rejects({ SANDBOX_BOOT_TIMEOUT_MS: "240000" }, /connect watchdog/);
});

test("the session location hint is opt-in and validated", () => {
  assert.equal(worker(plan(), "control-plane").wrangler.vars.SESSION_DO_LOCATION_HINT, undefined);
  assert.equal(
    worker(plan({ SESSION_DO_LOCATION_HINT: "apac-se" }), "control-plane").wrangler.vars
      .SESSION_DO_LOCATION_HINT,
    "apac-se"
  );
  rejects({ SESSION_DO_LOCATION_HINT: "mars" }, /SESSION_DO_LOCATION_HINT/);
});

test("security secrets are validated", () => {
  rejects({ NEXTAUTH_SECRET: "short" }, /NEXTAUTH_SECRET/);
  rejects({ TOKEN_ENCRYPTION_KEY: "" }, /TOKEN_ENCRYPTION_KEY must be set/);
  rejects({ PROVIDER_ACCOUNTS_ENCRYPTION_KEY: "not-base64" }, /PROVIDER_ACCOUNTS_ENCRYPTION_KEY/);
});

// ---------------------------------------------------------------------------
// Sandbox provider
// ---------------------------------------------------------------------------

test("Modal requires its runtime credentials", () => {
  rejects({ MODAL_API_SECRET: "" }, /MODAL_API_SECRET must be set/);
  rejects({ SANDBOX_PROVIDER: "daytona" }, /SANDBOX_PROVIDER must be one of modal, modal-vm/);
});

// ---------------------------------------------------------------------------
// Generated secrets and the web Worker
// ---------------------------------------------------------------------------

test("Terraform-generated secrets are preserved on the Worker when not supplied", () => {
  const actions = secretActions(worker(plan(), "control-plane"));
  assert.deepEqual(actions.mustExist.sort(), [
    "IMAGE_CALLBACK_TOKEN_PEPPER",
    "PROVIDER_ACCOUNTS_ENCRYPTION_KEY",
    "SERVICE_AUTH_SECRET_GITHUB_BOT",
    "SERVICE_AUTH_SECRET_LINEAR_BOT",
    "SERVICE_AUTH_SECRET_SLACK_BOT",
    "SERVICE_AUTH_SECRET_WEB",
  ]);
  for (const name of actions.mustExist) assert.ok(!actions.remove.includes(name));
});

test("supplied generated secrets are uploaded under each Worker's binding name", () => {
  const p = plan({
    SERVICE_AUTH_SECRET_SLACK_BOT: "slack-sig",
    IMAGE_CALLBACK_TOKEN_PEPPER: "pepper",
  });
  assert.equal(secretActions(worker(p, "slack-bot")).upload.SERVICE_AUTH_SECRET, "slack-sig");
  const cp = secretActions(worker(p, "control-plane"));
  assert.equal(cp.upload.SERVICE_AUTH_SECRET_SLACK_BOT, "slack-sig");
  assert.equal(cp.upload.IMAGE_CALLBACK_TOKEN_PEPPER, "pepper");
});

test("a control plane custom domain needs a zone and a bare hostname", () => {
  rejects(
    { CONTROL_PLANE_CUSTOM_DOMAIN: "api.example.com" },
    /requires a non-empty CLOUDFLARE_ZONE_ID/
  );
  rejects(
    { CONTROL_PLANE_CUSTOM_DOMAIN: "https://api.example.com", CLOUDFLARE_ZONE_ID: "z" },
    /CONTROL_PLANE_CUSTOM_DOMAIN must be a bare hostname/
  );
});

test("the control plane serves its custom domain and names it as its own URL", () => {
  const controlPlane = worker(
    plan({ CONTROL_PLANE_CUSTOM_DOMAIN: "api.example.com", CLOUDFLARE_ZONE_ID: "zone" }),
    "control-plane"
  );
  assert.deepEqual(controlPlane.wrangler.routes, [
    { pattern: "api.example.com", zone_id: "zone", custom_domain: true },
  ]);
  assert.equal(controlPlane.wrangler.workers_dev, true, "the workers.dev address keeps working");
  assert.equal(controlPlane.wrangler.vars.WORKER_URL, "https://api.example.com");

  const plain = worker(plan(), "control-plane");
  assert.equal(plain.wrangler.routes, undefined);
  assert.equal(
    plain.wrangler.vars.WORKER_URL,
    "https://open-inspect-control-plane-acme.acct.workers.dev"
  );
});

test("every problem is reported at once", () => {
  try {
    readSettings({});
    assert.fail("expected a ConfigError");
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    assert.ok(error.messages.length > 5);
    assert.ok(error.messages.includes("DEPLOYMENT_NAME must be set."));
  }
});

test("deploy.env.example documents every setting", async () => {
  const { readFile } = await import("node:fs/promises");
  const config = await readFile(new URL("./config.mjs", import.meta.url), "utf8");
  const example = await readFile(new URL("./deploy.env.example", import.meta.url), "utf8");
  const body = config.slice(config.indexOf("const s = {"), config.indexOf("validate(s, errors);"));
  const names = [...body.matchAll(/(?:str|trimmed|bool|int|required)\("([A-Z0-9_]+)"\)/g)].map(
    (m) => m[1]
  );
  const documented = new Set([...example.matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1]));
  assert.deepEqual(
    names.filter((name) => !documented.has(name)),
    []
  );
});
