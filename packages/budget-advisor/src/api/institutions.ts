import type { ApiInstitution, InstitutionsResponse } from "../api-types";
import { PLAID_TRIAL_ITEM_LIMIT, STALE_AFTER_MS } from "../constants";
import { decryptToken } from "../crypto/tokens";
import { requirePlaid } from "../deps";
import { listAccounts, setAccountHidden } from "../ledger/accounts";
import {
  disconnectInstitution,
  getInstitution,
  latestSyncRuns,
  listInstitutions,
} from "../ledger/institutions";
import { dissolveBrokenPairs } from "../ledger/transfers";
import { PlaidError } from "../plaid/errors";
import type { App } from "./deps";
import { BadRequest, Conflict, NotFound, optionalBoolean, readJsonObject } from "./validation";

/** Plaid errors that mean the Item is already gone, so disconnecting can go ahead. */
const ALREADY_REMOVED_CODES = new Set(["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"]);

export function registerInstitutionRoutes(app: App): void {
  app.get("/budget/institutions", async (c) => {
    const [institutions, accounts, runs] = await Promise.all([
      listInstitutions(c.env.db),
      listAccounts(c.env.db),
      latestSyncRuns(c.env.db),
    ]);
    const nowMs = c.env.now().getTime();

    const response: InstitutionsResponse = {
      institutions: institutions.map((institution): ApiInstitution => {
        const run = runs.get(institution.id);
        const lastSyncedMs = institution.last_synced_at
          ? Date.parse(institution.last_synced_at)
          : null;
        return {
          id: institution.id,
          name: institution.name,
          status: institution.status,
          lastSyncedAt: institution.last_synced_at,
          createdAt: institution.created_at,
          isStale:
            institution.status !== "disconnected" &&
            (lastSyncedMs === null || nowMs - lastSyncedMs > STALE_AFTER_MS),
          accounts: accounts
            .filter((account) => account.institution_id === institution.id)
            .map((account) => ({
              id: account.id,
              name: account.name,
              officialName: account.official_name,
              type: account.type,
              subtype: account.subtype,
              mask: account.mask,
              currentBalanceCents: account.current_balance_cents,
              availableBalanceCents: account.available_balance_cents,
              isHidden: account.is_hidden === 1,
            })),
          lastRun: run
            ? {
                triggeredBy: run.triggered_by,
                startedAt: run.started_at,
                finishedAt: run.finished_at,
                outcome: run.outcome,
                added: run.added,
                modified: run.modified,
                removed: run.removed,
                errorCode: run.error_code,
              }
            : null,
        };
      }),
      slotsUsed: institutions.length,
      slotLimit: PLAID_TRIAL_ITEM_LIMIT,
      plaidEnvironment: c.env.plaid?.environment ?? null,
    };
    return c.json(response);
  });

  app.post("/budget/institutions/:id/sync", async (c) => {
    const institution = await getInstitution(c.env.db, c.req.param("id"));
    if (!institution) throw new NotFound("No such institution");
    if (institution.status === "disconnected")
      throw new Conflict("This institution is disconnected");
    // A sync without Plaid would be skipped; say so now rather than accept it.
    requirePlaid(c.env);
    await c.env.enqueueSync({ institutionId: institution.id, trigger: "manual" });
    return c.json({ ok: true }, 202);
  });

  /**
   * Sandbox only: makes Plaid treat the institution's sign-in as expired, so that noticing and
   * repairing one can be tried on a deployment. Against production Plaid the route does not
   * exist. Only Plaid is told; the status changes when its webhook or the next sync reports it.
   */
  app.post("/budget/institutions/:id/sandbox/reset-login", async (c) => {
    const plaid = requirePlaid(c.env);
    if (plaid.environment !== "sandbox") throw new NotFound("Not found");
    const institution = await getInstitution(c.env.db, c.req.param("id"));
    if (!institution) throw new NotFound("No such institution");
    if (institution.status === "disconnected" || !institution.access_token_encrypted) {
      throw new Conflict("This institution is disconnected");
    }
    const accessToken = await decryptToken(
      institution.access_token_encrypted,
      plaid.tokenEncryptionKey
    );
    await plaid.client.resetSandboxLogin(accessToken);
    return c.json({ ok: true });
  });

  /**
   * Disconnects an institution: revokes it at Plaid, then forgets the token. `keepHistory` must
   * be given explicitly, because deleting history cannot be undone.
   */
  app.delete("/budget/institutions/:id", async (c) => {
    const keepHistoryParam = c.req.query("keepHistory");
    if (keepHistoryParam !== "true" && keepHistoryParam !== "false") {
      throw new BadRequest('keepHistory must be "true" or "false"');
    }
    const institution = await getInstitution(c.env.db, c.req.param("id"));
    if (!institution) throw new NotFound("No such institution");

    if (institution.access_token_encrypted) {
      const plaid = requirePlaid(c.env);
      const accessToken = await decryptToken(
        institution.access_token_encrypted,
        plaid.tokenEncryptionKey
      );
      try {
        await plaid.client.removeItem(accessToken);
      } catch (error) {
        // Keep the token unless Plaid says the Item is already gone, so this can be retried.
        if (!(error instanceof PlaidError) || !ALREADY_REMOVED_CODES.has(error.errorCode))
          throw error;
      }
    }
    await disconnectInstitution(c.env.db, institution.id, {
      keepHistory: keepHistoryParam === "true",
    });
    // Deleted history may have held one side of a transfer pair in another institution.
    await dissolveBrokenPairs(c.env.db);
    return c.json({ ok: true });
  });

  app.patch("/budget/accounts/:id", async (c) => {
    const body = await readJsonObject(c);
    const isHidden = optionalBoolean(body.isHidden, "isHidden");
    if (isHidden === undefined) throw new BadRequest("isHidden is required");
    if (!(await setAccountHidden(c.env.db, c.req.param("id"), isHidden))) {
      throw new NotFound("No such account");
    }
    return c.json({ ok: true });
  });
}
