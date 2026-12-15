import { describe, expect, it } from "vitest";
import { TRANSACTION_HISTORY_DAYS } from "../constants";
import {
  buildLinkTokenBody,
  createPlaidClient,
  type FetchLike,
  type PlaidClientConfig,
} from "./client";
import { classifyPlaidError, PlaidError } from "./errors";

const config: PlaidClientConfig = {
  environment: "sandbox",
  clientId: "client-id",
  secret: "secret",
  webhookUrl: "https://control-plane.test/budget/webhooks/plaid",
  redirectUri: "https://app.test/budget/oauth-return",
};

function recordingFetch(response: unknown, status = 200) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string),
    });
    return new Response(JSON.stringify(response), { status });
  };
  return { calls, fetchImpl };
}

describe("link token request", () => {
  it("asks for transactions first for a bank, with full history", () => {
    expect(buildLinkTokenBody({ kind: "bank" }, config)).toEqual({
      client_name: "Budget Advisor",
      language: "en",
      country_codes: ["US"],
      user: { client_user_id: "owner" },
      redirect_uri: "https://app.test/budget/oauth-return",
      products: ["transactions"],
      required_if_supported_products: ["liabilities", "investments"],
      transactions: { days_requested: TRANSACTION_HISTORY_DAYS },
      webhook: "https://control-plane.test/budget/webhooks/plaid",
    });
    expect(TRANSACTION_HISTORY_DAYS).toBe(730);
  });

  it("asks for investments first for an investment account", () => {
    const body = buildLinkTokenBody({ kind: "investment" }, config);
    expect(body.products).toEqual(["investments"]);
    expect(body.required_if_supported_products).toEqual(["transactions"]);
    expect(body.transactions).toEqual({ days_requested: TRANSACTION_HISTORY_DAYS });
  });

  it("uses update mode for a repair: the access token and no products", () => {
    const body = buildLinkTokenBody({ accessToken: "access-123" }, config);
    expect(body.access_token).toBe("access-123");
    expect(body).not.toHaveProperty("products");
    expect(body).not.toHaveProperty("required_if_supported_products");
    expect(body).not.toHaveProperty("webhook");
    expect(body.redirect_uri).toBe("https://app.test/budget/oauth-return");
  });

  it("keeps the client name within Plaid's 30 characters", () => {
    const body = buildLinkTokenBody({ kind: "bank" }, config);
    expect((body.client_name as string).length).toBeLessThanOrEqual(30);
  });
});

describe("client", () => {
  it("sends credentials in headers to the environment's host", async () => {
    const { calls, fetchImpl } = recordingFetch({ link_token: "link-1" });
    const token = await createPlaidClient(config, fetchImpl).createLinkToken({ kind: "bank" });
    expect(token).toBe("link-1");
    expect(calls[0]!.url).toBe("https://sandbox.plaid.com/link/token/create");
    expect(calls[0]!.headers["PLAID-CLIENT-ID"]).toBe("client-id");
    expect(calls[0]!.headers["PLAID-SECRET"]).toBe("secret");
    expect(calls[0]!.body).not.toHaveProperty("secret");
  });

  it("uses the production host in production", async () => {
    const { calls, fetchImpl } = recordingFetch({ access_token: "a", item_id: "i" });
    await createPlaidClient(
      { ...config, environment: "production" },
      fetchImpl
    ).exchangePublicToken("p");
    expect(calls[0]!.url).toBe("https://production.plaid.com/item/public_token/exchange");
  });

  it("asks the sandbox to expire an Item's sign-in", async () => {
    const { calls, fetchImpl } = recordingFetch({ reset_login: true });
    await createPlaidClient(config, fetchImpl).resetSandboxLogin("access-1");
    expect(calls[0]!.url).toBe("https://sandbox.plaid.com/sandbox/item/reset_login");
    expect(calls[0]!.body).toEqual({ access_token: "access-1" });
  });

  it("omits the cursor on a first sync and sends it afterwards", async () => {
    const { calls, fetchImpl } = recordingFetch({ next_cursor: "c1", has_more: false });
    const client = createPlaidClient(config, fetchImpl);
    await client.syncTransactionsPage("access", null);
    await client.syncTransactionsPage("access", "c1");
    expect(calls[0]!.body).not.toHaveProperty("cursor");
    expect(calls[0]!.body.count).toBe(500);
    expect(calls[0]!.body.options).toEqual({
      include_original_description: true,
      days_requested: TRANSACTION_HISTORY_DAYS,
    });
    expect(calls[1]!.body.cursor).toBe("c1");
  });

  it("pages investment transactions by offset", async () => {
    const { calls, fetchImpl } = recordingFetch({ investment_transactions: [] });
    await createPlaidClient(config, fetchImpl).getInvestmentTransactionsPage("access", {
      startDate: "2025-01-01",
      endDate: "2026-01-01",
      offset: 500,
    });
    expect(calls[0]!.body).toEqual({
      access_token: "access",
      start_date: "2025-01-01",
      end_date: "2026-01-01",
      options: { count: 500, offset: 500 },
    });
  });

  it("turns a Plaid error response into a PlaidError", async () => {
    const { fetchImpl } = recordingFetch(
      { error_type: "ITEM_ERROR", error_code: "ITEM_LOGIN_REQUIRED", error_message: "login" },
      400
    );
    const error = await createPlaidClient(config, fetchImpl)
      .getAccounts("access")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PlaidError);
    expect(error).toMatchObject({
      errorType: "ITEM_ERROR",
      errorCode: "ITEM_LOGIN_REQUIRED",
      httpStatus: 400,
    });
  });

  it("turns a network failure into a retryable PlaidError", async () => {
    const failing: FetchLike = async () => {
      throw new TypeError("connection reset");
    };
    const error = await createPlaidClient(config, failing)
      .getAccounts("access")
      .catch((caught: unknown) => caught);
    expect(classifyPlaidError(error)).toBe("retry");
  });

  it("copes with a non-JSON error body", async () => {
    const fetchImpl: FetchLike = async () =>
      new Response("<html>bad gateway</html>", { status: 502 });
    const error = await createPlaidClient(config, fetchImpl)
      .getAccounts("access")
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ errorCode: "HTTP_502", httpStatus: 502 });
    expect(classifyPlaidError(error)).toBe("retry");
  });
});

describe("error classification", () => {
  const make = (errorType: string, errorCode: string, httpStatus = 400) =>
    new PlaidError({ errorType, errorCode, httpStatus });

  it("sends a broken login to repair", () => {
    expect(classifyPlaidError(make("ITEM_ERROR", "ITEM_LOGIN_REQUIRED"))).toBe("needs_repair");
  });

  it("restarts pagination when data changed mid-sync", () => {
    expect(
      classifyPlaidError(make("TRANSACTIONS_ERROR", "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"))
    ).toBe("restart_pagination");
  });

  it("retries transient failures", () => {
    expect(classifyPlaidError(make("RATE_LIMIT_EXCEEDED", "TRANSACTIONS_LIMIT", 429))).toBe(
      "retry"
    );
    expect(classifyPlaidError(make("INSTITUTION_ERROR", "INSTITUTION_DOWN"))).toBe("retry");
    expect(classifyPlaidError(make("API_ERROR", "INTERNAL_SERVER_ERROR", 500))).toBe("retry");
    expect(classifyPlaidError(make("ITEM_ERROR", "PRODUCT_NOT_READY"))).toBe("retry");
  });

  it("treats everything else as fatal", () => {
    expect(classifyPlaidError(make("INVALID_INPUT", "INVALID_ACCESS_TOKEN"))).toBe("fatal");
    expect(classifyPlaidError(new Error("boom"))).toBe("fatal");
  });
});
