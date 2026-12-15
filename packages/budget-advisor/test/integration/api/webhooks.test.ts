import type { JWK } from "jose";
import { beforeEach, describe, expect, it } from "vitest";
import { WEBHOOK_MAX_AGE_SECONDS } from "../../../src/constants";
import { institutionRow, resetLedger, seedConnectedInstitution } from "../helpers";
import { testApp, webhookPublicJwk, webhookSignature } from "./harness";

let institutionId: string;
let itemId: string;

beforeEach(async () => {
  await resetLedger();
  institutionId = await seedConnectedInstitution();
  itemId = `item-${institutionId}`;
});

const syncUpdates = () => ({
  webhook_type: "TRANSACTIONS",
  webhook_code: "SYNC_UPDATES_AVAILABLE",
  item_id: itemId,
});

describe("Plaid webhook verification", () => {
  it("accepts a correctly signed webhook", async () => {
    const app = testApp();
    const response = await app.webhook(syncUpdates());
    expect(response.status).toBe(200);
    expect(app.queued).toEqual([{ institutionId, trigger: "webhook" }]);
  });

  it("refuses an unsigned webhook even on a host without Plaid settings", async () => {
    const app = testApp({}, { withoutPlaid: true });
    const response = await app.api("/budget/webhooks/plaid", {
      method: "POST",
      body: JSON.stringify(syncUpdates()),
    });
    expect(response.status).toBe(401);
  });

  it("answers 503 to a signed webhook on a host without Plaid settings", async () => {
    const app = testApp({}, { withoutPlaid: true });
    const response = await app.webhook(syncUpdates());
    expect(response.status).toBe(503);
    expect(app.queued).toEqual([]);
  });

  it("refuses a webhook with no signature", async () => {
    const app = testApp();
    const response = await app.api("/budget/webhooks/plaid", {
      method: "POST",
      body: JSON.stringify(syncUpdates()),
    });
    expect(response.status).toBe(401);
    expect(app.queued).toEqual([]);
  });

  it.each([
    ["signed by another key", { wrongKey: true }],
    ["signed for a different body", { signedBody: "{}" }],
    ["older than the allowed age", { ageSeconds: WEBHOOK_MAX_AGE_SECONDS + 60 }],
    ["signed with a shared-secret algorithm", { algorithm: "HS256" as const }],
  ])("refuses a webhook %s", async (_label, options) => {
    const app = testApp();
    const response = await app.webhook(syncUpdates(), options);
    expect(response.status).toBe(401);
    expect(app.queued).toEqual([]);
    expect((await institutionRow(institutionId))?.status).toBe("ok");
  });

  it("refuses a webhook whose key Plaid has retired", async () => {
    const app = testApp({
      webhookKey: { ...webhookPublicJwk, expired_at: 1700000000 } as JWK,
    });
    expect((await app.webhook(syncUpdates())).status).toBe(401);
    expect(app.queued).toEqual([]);
  });

  it("refuses a webhook whose key Plaid does not know", async () => {
    const app = testApp({ webhookKey: undefined });
    expect((await app.webhook(syncUpdates())).status).toBe(401);
  });

  it("refuses a body changed after signing, even by whitespace", async () => {
    const app = testApp();
    const body = JSON.stringify(syncUpdates());
    const response = await app.api("/budget/webhooks/plaid", {
      method: "POST",
      headers: { "Plaid-Verification": await webhookSignature(body) },
      body: `${body} `,
    });
    expect(response.status).toBe(401);
  });

  it("fetches the verification key once and reuses it", async () => {
    const app = testApp();
    await app.webhook(syncUpdates());
    await app.webhook(syncUpdates());
    expect(app.plaid.callsTo("getWebhookVerificationKey")).toHaveLength(1);
  });
});

describe("Plaid webhook handling", () => {
  it.each([
    ["ITEM", "PENDING_DISCONNECT", undefined],
    ["ITEM", "PENDING_EXPIRATION", undefined],
    ["ITEM", "ERROR", { error_code: "ITEM_LOGIN_REQUIRED" }],
  ])("marks the institution for repair on %s:%s", async (type, code, error) => {
    const app = testApp();
    const response = await app.webhook({
      webhook_type: type,
      webhook_code: code,
      item_id: itemId,
      error,
    });
    expect(response.status).toBe(200);
    expect((await institutionRow(institutionId))?.status).toBe("needs_repair");
    expect(app.queued).toEqual([]);
  });

  it("leaves the status alone for an item error that a new login would not fix", async () => {
    const app = testApp();
    await app.webhook({
      webhook_type: "ITEM",
      webhook_code: "ERROR",
      item_id: itemId,
      error: { error_code: "INSTITUTION_DOWN" },
    });
    expect((await institutionRow(institutionId))?.status).toBe("ok");
  });

  it("clears the repair state and syncs when the login is repaired", async () => {
    const repairing = await seedConnectedInstitution({ status: "needs_repair" });
    const app = testApp();
    await app.webhook({
      webhook_type: "ITEM",
      webhook_code: "LOGIN_REPAIRED",
      item_id: `item-${repairing}`,
    });
    expect((await institutionRow(repairing))?.status).toBe("ok");
    expect(app.queued).toEqual([{ institutionId: repairing, trigger: "webhook" }]);
  });

  it("queues a full run when investment history arrives", async () => {
    const app = testApp();
    await app.webhook({
      webhook_type: "INVESTMENTS_TRANSACTIONS",
      webhook_code: "HISTORICAL_UPDATE",
      item_id: itemId,
    });
    expect(app.queued).toEqual([{ institutionId, trigger: "initial" }]);
  });

  it.each([
    ["HOLDINGS", "DEFAULT_UPDATE"],
    ["INVESTMENTS_TRANSACTIONS", "DEFAULT_UPDATE"],
  ])("queues a sync that includes investments on %s:%s", async (webhookType, webhookCode) => {
    const app = testApp();
    await app.webhook({ webhook_type: webhookType, webhook_code: webhookCode, item_id: itemId });
    expect(app.queued).toEqual([{ institutionId, trigger: "webhook", includeInvestments: true }]);
  });

  it.each([
    ["an unknown item", () => ({ ...syncUpdates(), item_id: "item-unknown" })],
    ["an unknown webhook code", () => ({ ...syncUpdates(), webhook_code: "SOMETHING_NEW" })],
    [
      "no item id",
      () => ({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE" }),
    ],
    ["a body that is not an object", () => [1, 2, 3]],
  ])("acknowledges and ignores a signed webhook with %s", async (_label, payload) => {
    const app = testApp();
    const response = await app.webhook(payload());
    expect(response.status).toBe(200);
    expect(app.queued).toEqual([]);
  });

  it("acknowledges and ignores a signed body that is not JSON", async () => {
    const app = testApp();
    expect((await app.webhook("not json")).status).toBe(200);
    expect(app.queued).toEqual([]);
  });

  it("ignores a webhook for a disconnected institution", async () => {
    const gone = await seedConnectedInstitution({ status: "disconnected" });
    const app = testApp();
    await app.webhook({ ...syncUpdates(), item_id: `item-${gone}` });
    expect(app.queued).toEqual([]);
    expect((await institutionRow(gone))?.status).toBe("disconnected");
  });
});
