import type { JWK } from "jose";
import { PlaidError } from "../../src/plaid/errors";
import type {
  HoldingsResult,
  InvestmentTransactionsPage,
  PlaidAccount,
  PlaidClient,
  PlaidItem,
  PlaidLiability,
  TransactionsPage,
} from "../../src/plaid/types";

export interface FakePlaidScript {
  item?: PlaidItem;
  /** Returned (or thrown) by successive `syncTransactionsPage` calls. */
  pages?: Array<Partial<TransactionsPage> | Error>;
  accounts?: PlaidAccount[];
  holdings?: HoldingsResult | Error;
  investmentPages?: InvestmentTransactionsPage[];
  liabilities?: PlaidLiability[] | Error;
  linkToken?: string | Error;
  exchange?: { accessToken: string; itemId: string } | Error;
  removeItem?: Error;
  webhookKey?: JWK;
}

export interface FakePlaid {
  client: PlaidClient;
  calls: Array<{ method: string; args: unknown[] }>;
  /** Arguments of every call to one method. */
  callsTo(method: keyof PlaidClient): unknown[][];
}

export function plaidError(
  errorCode: string,
  errorType = "ITEM_ERROR",
  httpStatus = 400
): PlaidError {
  return new PlaidError({ errorType, errorCode, httpStatus, message: `fake ${errorCode}` });
}

export function page(overrides: Partial<TransactionsPage> = {}): TransactionsPage {
  return {
    added: [],
    modified: [],
    removedIds: [],
    accounts: [],
    nextCursor: "",
    hasMore: false,
    ...overrides,
  };
}

/** A scripted Plaid client that records every call. */
export function fakePlaid(script: FakePlaidScript = {}): FakePlaid {
  const calls: FakePlaid["calls"] = [];
  const pages = [...(script.pages ?? [])];
  const investmentPages = [...(script.investmentPages ?? [])];
  const record = (method: string, ...args: unknown[]) => void calls.push({ method, args });
  const unwrap = <T>(value: T | Error): T => {
    if (value instanceof Error) throw value;
    return value;
  };

  const client: PlaidClient = {
    async createLinkToken(request) {
      record("createLinkToken", request);
      return unwrap(script.linkToken ?? "link-token");
    },
    async exchangePublicToken(publicToken) {
      record("exchangePublicToken", publicToken);
      return unwrap(script.exchange ?? { accessToken: "access-token", itemId: "item-1" });
    },
    async getItem(accessToken) {
      record("getItem", accessToken);
      return (
        script.item ?? {
          itemId: "item-1",
          institutionName: "Test Bank",
          products: ["transactions"],
        }
      );
    },
    async getAccounts(accessToken) {
      record("getAccounts", accessToken);
      return script.accounts ?? [];
    },
    async syncTransactionsPage(accessToken, cursor) {
      record("syncTransactionsPage", accessToken, cursor);
      const next = pages.shift();
      // With the script used up, Plaid has nothing new: echo the cursor back.
      if (next === undefined) return page({ nextCursor: cursor ?? "" });
      return page(unwrap(next));
    },
    async getHoldings(accessToken) {
      record("getHoldings", accessToken);
      return unwrap(script.holdings ?? { accounts: [], holdings: [], securities: [] });
    },
    async getInvestmentTransactionsPage(accessToken, range) {
      record("getInvestmentTransactionsPage", accessToken, range);
      return investmentPages.shift() ?? { transactions: [], securities: [], total: 0 };
    },
    async getLiabilities(accessToken) {
      record("getLiabilities", accessToken);
      return unwrap(script.liabilities ?? []);
    },
    async removeItem(accessToken) {
      record("removeItem", accessToken);
      if (script.removeItem) throw script.removeItem;
    },
    async resetSandboxLogin(accessToken) {
      record("resetSandboxLogin", accessToken);
    },
    async getWebhookVerificationKey(keyId) {
      record("getWebhookVerificationKey", keyId);
      if (!script.webhookKey)
        throw plaidError("INVALID_WEBHOOK_VERIFICATION_KEY_ID", "INVALID_INPUT");
      return script.webhookKey;
    },
  };

  return {
    client,
    calls,
    callsTo: (method) => calls.filter((call) => call.method === method).map((call) => call.args),
  };
}
