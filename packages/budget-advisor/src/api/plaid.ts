import { PLAID_TRIAL_ITEM_LIMIT } from "../constants";
import { decryptToken, encryptToken } from "../crypto/tokens";
import { requirePlaid } from "../deps";
import { createInstitution, getInstitution, listInstitutions } from "../ledger/institutions";
import type { App } from "./deps";
import { BadRequest, Conflict, NotFound, readJsonObject, requireString } from "./validation";

/** Longest institution name kept from Plaid Link. */
const MAX_NAME_LENGTH = 100;

export function registerPlaidRoutes(app: App): void {
  /**
   * A link token for a new connection (`{ kind }`) or for repairing an existing one
   * (`{ institutionId }`, Plaid's update mode, which reuses the same slot).
   */
  app.post("/budget/plaid/link-token", async (c) => {
    const { client: plaid, tokenEncryptionKey } = requirePlaid(c.env);
    const body = await readJsonObject(c);

    if (body.institutionId !== undefined) {
      const institution = await getInstitution(
        c.env.db,
        requireString(body.institutionId, "institutionId")
      );
      if (!institution) throw new NotFound("No such institution");
      if (!institution.access_token_encrypted) {
        throw new Conflict("This institution is disconnected and cannot be repaired");
      }
      const accessToken = await decryptToken(
        institution.access_token_encrypted,
        tokenEncryptionKey
      );
      return c.json({ linkToken: await plaid.createLinkToken({ accessToken }) });
    }

    if (body.kind !== "bank" && body.kind !== "investment") {
      throw new BadRequest('kind must be "bank" or "investment"');
    }
    const used = (await listInstitutions(c.env.db)).length;
    if (used >= PLAID_TRIAL_ITEM_LIMIT) {
      throw new Conflict(`All ${PLAID_TRIAL_ITEM_LIMIT} Plaid connections have been used`);
    }
    return c.json({ linkToken: await plaid.createLinkToken({ kind: body.kind }) });
  });

  /**
   * Completes a new connection. The token is stored straight after the exchange, before any
   * other Plaid call: a token lost here would leave a connection that uses one of the lifetime
   * slots and can never be reached. Accounts arrive with the first sync.
   */
  app.post("/budget/plaid/exchange", async (c) => {
    const { client: plaid, tokenEncryptionKey } = requirePlaid(c.env);
    const body = await readJsonObject(c);
    const publicToken = requireString(body.publicToken, "publicToken");
    const name =
      body.institutionName === undefined || body.institutionName === null
        ? "Unknown institution"
        : requireString(body.institutionName, "institutionName").trim().slice(0, MAX_NAME_LENGTH);

    const { accessToken, itemId } = await plaid.exchangePublicToken(publicToken);
    const institutionId = await createInstitution(c.env.db, {
      plaidItemId: itemId,
      name,
      accessTokenEncrypted: await encryptToken(accessToken, tokenEncryptionKey),
      now: c.env.now(),
    });
    await c.env.enqueueSync({ institutionId, trigger: "initial" });
    return c.json({ institutionId }, 201);
  });
}
