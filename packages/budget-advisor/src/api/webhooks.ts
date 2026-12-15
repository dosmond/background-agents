import { requirePlaid } from "../deps";
import { getInstitutionByItemId, setInstitutionStatus } from "../ledger/institutions";
import { PLAID_WEBHOOK_PATH } from "../plaid/client";
import type { App } from "./deps";
import { isRecord } from "./validation";

/**
 * Plaid's webhooks. No person or service signs these requests, so the signature is the only
 * thing that authenticates them. A verified webhook can queue a sync or change an institution's
 * status; nothing in its payload is trusted as data.
 */
export function registerWebhookRoutes(app: App): void {
  app.post(PLAID_WEBHOOK_PATH, async (c) => {
    // An unsigned request is refused before anything else, whatever this host's settings.
    const signature = c.req.header("Plaid-Verification");
    if (!signature) return c.json({ error: "invalid signature" }, 401);
    const { client: plaid } = requirePlaid(c.env);
    const rawBody = await c.req.text();
    const verified = await c.env.verifyWebhook(signature, rawBody, {
      getKey: (keyId) => plaid.getWebhookVerificationKey(keyId),
      now: () => c.env.now(),
    });
    if (!verified) return c.json({ error: "invalid signature" }, 401);

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return c.json({ ok: true });
    }
    if (!isRecord(body) || typeof body.item_id !== "string") return c.json({ ok: true });

    const institution = await getInstitutionByItemId(c.env.db, body.item_id);
    if (!institution || institution.status === "disconnected") return c.json({ ok: true });

    const event = `${String(body.webhook_type)}:${String(body.webhook_code)}`;
    switch (event) {
      case "TRANSACTIONS:SYNC_UPDATES_AVAILABLE":
        await c.env.enqueueSync({ institutionId: institution.id, trigger: "webhook" });
        break;
      // New positions or investment activity: fetch them now rather than at the daily run.
      case "HOLDINGS:DEFAULT_UPDATE":
      case "INVESTMENTS_TRANSACTIONS:DEFAULT_UPDATE":
        await c.env.enqueueSync({
          institutionId: institution.id,
          trigger: "webhook",
          includeInvestments: true,
        });
        break;
      // Investment history can arrive after the first sync; fetch the full window again.
      case "INVESTMENTS_TRANSACTIONS:HISTORICAL_UPDATE":
        await c.env.enqueueSync({ institutionId: institution.id, trigger: "initial" });
        break;
      case "ITEM:ERROR": {
        const errorCode = isRecord(body.error) ? body.error.error_code : undefined;
        if (errorCode === "ITEM_LOGIN_REQUIRED") {
          await setInstitutionStatus(c.env.db, institution.id, "needs_repair");
        }
        break;
      }
      case "ITEM:PENDING_DISCONNECT":
      case "ITEM:PENDING_EXPIRATION":
        await setInstitutionStatus(c.env.db, institution.id, "needs_repair");
        break;
      case "ITEM:LOGIN_REPAIRED":
        await setInstitutionStatus(c.env.db, institution.id, "ok");
        await c.env.enqueueSync({ institutionId: institution.id, trigger: "webhook" });
        break;
      default:
        break;
    }
    return c.json({ ok: true });
  });
}
