import assert from "node:assert/strict";
import test from "node:test";

import { classify, matchesPaths, STAGING_PATHS, TERRAFORM_PATHS } from "./changes.mjs";

test("D1 migrations deploy without running Terraform", () => {
  assert.equal(matchesPaths("terraform/d1/migrations/0100_x.sql", TERRAFORM_PATHS), false);
  assert.deepEqual(classify(["terraform/d1/migrations/0100_x.sql"]), {
    terraform: false,
    deploy: true,
  });
});

test("a bot change deploys without running Terraform", () => {
  assert.deepEqual(classify(["packages/slack-bot/src/index.ts"]), {
    terraform: false,
    deploy: true,
  });
});

test("an infrastructure change runs Terraform and the deploy waits for it", () => {
  const result = classify([
    "terraform/modules/cloudflare-environment/kv.tf",
    "packages/slack-bot/src/index.ts",
  ]);
  assert.equal(result.terraform, true);
  assert.equal(result.deploy, true);
});

test("control-plane sources deploy without running Terraform", () => {
  assert.deepEqual(classify(["packages/control-plane/src/router.ts"]), {
    terraform: false,
    deploy: true,
  });
});

test("sandbox runtime changes run Terraform", () => {
  assert.equal(
    classify(["packages/sandbox-runtime/src/sandbox_runtime/bridge.py"]).terraform,
    true
  );
});

test("unknown history means everything", () => {
  assert.deepEqual(classify(null), { terraform: true, deploy: true });
});

test("staging deploys pull requests that change anything either production workflow reacts to", () => {
  for (const file of [
    "terraform/modules/cloudflare-environment/kv.tf",
    "terraform/d1/migrations/0100_x.sql",
    "packages/slack-bot/src/index.ts",
    "packages/modal-infra/src/web_api.py",
    "scripts/cloudflare-deploy/deploy.mjs",
    ".github/workflows/deploy-staging.yml",
  ]) {
    assert.equal(matchesPaths(file, STAGING_PATHS), true, file);
  }
  for (const file of [
    "docs/GETTING_STARTED.md",
    "terraform/d1/other.sql",
    ".github/workflows/terraform-production.yml",
    ".github/workflows/deploy-production.yml",
  ]) {
    assert.equal(matchesPaths(file, STAGING_PATHS), false, file);
  }
});
