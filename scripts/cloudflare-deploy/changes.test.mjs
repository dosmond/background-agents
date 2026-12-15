import assert from "node:assert/strict";
import test from "node:test";

import { classify, matchesPaths, TERRAFORM_PATHS } from "./changes.mjs";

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

test("Budget's code and migrations deploy the control plane without running Terraform", () => {
  for (const file of [
    "packages/budget-advisor/src/app.ts",
    "packages/budget-advisor/migrations/0003_x.sql",
  ]) {
    assert.deepEqual(classify([file]), { terraform: false, deploy: true }, file);
  }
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
