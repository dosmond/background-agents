import type { JWK } from "jose";
import { PLAID_PAGE_SIZE, TRANSACTION_HISTORY_DAYS } from "../constants";
import { PlaidError } from "./errors";
import {
  normalizeAccount,
  normalizeHoldings,
  normalizeInvestmentTransactions,
  normalizeItem,
  normalizeLiabilities,
  normalizeTransactionsSync,
  type RawHoldings,
  type RawInvestmentTransactions,
  type RawItem,
  type RawLiabilities,
  type RawTransactionsSync,
} from "./normalize";
import type { LinkTokenRequest, PlaidClient } from "./types";

const BASE_URLS = {
  sandbox: "https://sandbox.plaid.com",
  production: "https://production.plaid.com",
} as const;

/** Shown inside Plaid Link. Plaid truncates anything longer than 30 characters. */
const LINK_CLIENT_NAME = "Budget Advisor";

/** A stable, non-identifying id for the single owner. Plaid forbids personal data here. */
const LINK_CLIENT_USER_ID = "owner";

/** Where Plaid sends webhooks, on the host that serves the API. */
export const PLAID_WEBHOOK_PATH = "/budget/webhooks/plaid";
/** Where a bank's own sign-in page returns to, on the host that serves the screens. */
export const PLAID_OAUTH_RETURN_PATH = "/budget/oauth-return";

export const PLAID_ENVIRONMENTS = ["sandbox", "production"] as const;
export type PlaidEnvironment = (typeof PLAID_ENVIRONMENTS)[number];

/** The addresses Plaid is given in every link token. */
export interface PlaidLinkUrls {
  /** Absolute URL of `PLAID_WEBHOOK_PATH`. */
  webhookUrl: string;
  /** Absolute URL of `PLAID_OAUTH_RETURN_PATH`. Must be registered in the Plaid dashboard. */
  redirectUri: string;
}

export interface PlaidClientConfig extends PlaidLinkUrls {
  environment: PlaidEnvironment;
  clientId: string;
  secret: string;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Builds the `/link/token/create` body. Exported so the exact request can be tested. */
export function buildLinkTokenBody(
  request: LinkTokenRequest,
  urls: PlaidLinkUrls
): Record<string, unknown> {
  const base = {
    client_name: LINK_CLIENT_NAME,
    language: "en",
    country_codes: ["US"],
    user: { client_user_id: LINK_CLIENT_USER_ID },
    redirect_uri: urls.redirectUri,
  };

  // Update mode repairs an existing Item: no products, and Plaid ignores `webhook` here.
  if ("accessToken" in request) return { ...base, access_token: request.accessToken };

  const products =
    request.kind === "bank"
      ? {
          products: ["transactions"],
          required_if_supported_products: ["liabilities", "investments"],
        }
      : { products: ["investments"], required_if_supported_products: ["transactions"] };

  return {
    ...base,
    ...products,
    // History length is fixed when the Item is created and cannot be extended later.
    transactions: { days_requested: TRANSACTION_HISTORY_DAYS },
    webhook: urls.webhookUrl,
  };
}

export function createPlaidClient(
  config: PlaidClientConfig,
  fetchImpl: FetchLike = (input, init) => fetch(input, init)
): PlaidClient {
  const baseUrl = BASE_URLS[config.environment];
  if (!baseUrl) throw new Error(`Unknown Plaid environment: ${String(config.environment)}`);

  async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PLAID-CLIENT-ID": config.clientId,
          "PLAID-SECRET": config.secret,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new PlaidError({
        errorType: "NETWORK_ERROR",
        errorCode: "NETWORK_ERROR",
        httpStatus: 0,
        message: `Could not reach Plaid at ${path}`,
      });
    }
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) throw PlaidError.fromResponse(response.status, json);
    return json as T;
  }

  return {
    async createLinkToken(request) {
      const result = await post<{ link_token: string }>(
        "/link/token/create",
        buildLinkTokenBody(request, config)
      );
      return result.link_token;
    },

    async exchangePublicToken(publicToken) {
      const result = await post<{ access_token: string; item_id: string }>(
        "/item/public_token/exchange",
        { public_token: publicToken }
      );
      return { accessToken: result.access_token, itemId: result.item_id };
    },

    async getItem(accessToken) {
      return normalizeItem(await post<RawItem>("/item/get", { access_token: accessToken }));
    },

    async getAccounts(accessToken) {
      const result = await post<{ accounts?: Parameters<typeof normalizeAccount>[0][] }>(
        "/accounts/get",
        { access_token: accessToken }
      );
      return (result.accounts ?? []).map(normalizeAccount);
    },

    async syncTransactionsPage(accessToken, cursor) {
      const raw = await post<RawTransactionsSync>("/transactions/sync", {
        access_token: accessToken,
        ...(cursor ? { cursor } : {}),
        count: PLAID_PAGE_SIZE,
        options: {
          include_original_description: true,
          // Only applies if Transactions was not already initialised through Link.
          days_requested: TRANSACTION_HISTORY_DAYS,
        },
      });
      return normalizeTransactionsSync(raw);
    },

    async getHoldings(accessToken) {
      return normalizeHoldings(
        await post<RawHoldings>("/investments/holdings/get", { access_token: accessToken })
      );
    },

    async getInvestmentTransactionsPage(accessToken, range) {
      const raw = await post<RawInvestmentTransactions>("/investments/transactions/get", {
        access_token: accessToken,
        start_date: range.startDate,
        end_date: range.endDate,
        options: { count: PLAID_PAGE_SIZE, offset: range.offset },
      });
      return normalizeInvestmentTransactions(raw);
    },

    async getLiabilities(accessToken) {
      return normalizeLiabilities(
        await post<RawLiabilities>("/liabilities/get", { access_token: accessToken })
      );
    },

    async removeItem(accessToken) {
      await post<unknown>("/item/remove", { access_token: accessToken });
    },

    async resetSandboxLogin(accessToken) {
      await post<unknown>("/sandbox/item/reset_login", { access_token: accessToken });
    },

    async getWebhookVerificationKey(keyId) {
      const result = await post<{ key: JWK }>("/webhook_verification_key/get", {
        key_id: keyId,
      });
      return result.key;
    },
  };
}
