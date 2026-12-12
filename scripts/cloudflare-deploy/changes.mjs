#!/usr/bin/env node
// Which Cloudflare workflows a set of changed files needs.
//
// The terraform-<environment> workflows trigger on TERRAFORM_PATHS and the
// deploy-<environment> workflows on DEPLOY_PATHS (workflow-contract.test.mjs
// holds the `on.paths` lists to these). Both workflows start for a push that
// touches either list; `terraform` says whether Terraform will apply. When it
// will, the deploy gate waits and the deploy follows the apply (`workflow_run`),
// so the control plane never binds a resource Terraform has not provisioned.
// When it will not, the deploy runs at once.
//
// Usage (prints key=value lines for $GITHUB_OUTPUT):
//   node scripts/cloudflare-deploy/changes.mjs --base <sha> --head <sha>

import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const TERRAFORM_PATHS = Object.freeze([
  "terraform/**",
  "!terraform/d1/**",
  "packages/modal-infra/**",
  "packages/sandbox-images/**",
  "packages/sandbox-runtime/**",
  ".github/workflows/terraform-cloudflare.yml",
  ".github/workflows/terraform-production.yml",
]);

export const DEPLOY_PATHS = Object.freeze([
  ".nvmrc",
  "package-lock.json",
  "package.json",
  "packages/control-plane/**",
  "packages/github-bot/**",
  "packages/linear-bot/**",
  "packages/shared/**",
  "packages/slack-bot/**",
  "packages/web/**",
  "scripts/cloudflare-deploy/**",
  "scripts/d1-migrate.sh",
  "terraform/d1/migrations/**",
  ".github/workflows/deploy-cloudflare.yml",
  ".github/workflows/deploy-production.yml",
]);

// The pull-request paths that deserve a staging deploy: everything either
// production workflow reacts to, in the same order (so the D1 migrations the
// Terraform list excludes are re-included), without production's own workflow
// files, plus the staging workflow. deploy-staging.yml holds its `on.paths` to
// this list.
export const STAGING_PATHS = Object.freeze([
  ...[...TERRAFORM_PATHS, ...DEPLOY_PATHS].filter(
    (path, index, all) => all.indexOf(path) === index && !path.startsWith(".github/workflows/")
  ),
  ".github/workflows/deploy-staging.yml",
]);

function matchesPattern(file, pattern) {
  return pattern.endsWith("/**") ? file.startsWith(pattern.slice(0, -2)) : file === pattern;
}

/** GitHub `paths` semantics: the last matching pattern wins; `!` excludes. */
export function matchesPaths(file, patterns) {
  let matched = false;
  for (const pattern of patterns) {
    const negated = pattern.startsWith("!");
    if (matchesPattern(file, negated ? pattern.slice(1) : pattern)) matched = !negated;
  }
  return matched;
}

/** @param files changed paths, or null when unknown (treated as everything) */
export function classify(files) {
  if (files === null) return { terraform: true, deploy: true };
  return {
    terraform: files.some((file) => matchesPaths(file, TERRAFORM_PATHS)),
    deploy: files.some((file) => matchesPaths(file, DEPLOY_PATHS)),
  };
}

function changedFiles(base, head) {
  if (!base || /^0+$/.test(base)) return null;
  const result = spawnSync("git", ["diff", "--name-only", "--no-renames", base, head], {
    encoding: "utf8",
  });
  if (result.status !== 0) return null; // unknown history: assume everything changed
  return result.stdout.split("\n").filter(Boolean);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      head: { type: "string" },
    },
  });
  process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), "../.."));
  const result = classify(changedFiles(values.base, values.head ?? "HEAD"));
  for (const [key, value] of Object.entries(result)) {
    console.log(`${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}=${value}`);
  }
}
