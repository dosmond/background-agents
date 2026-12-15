export class PlaidError extends Error {
  readonly errorType: string;
  readonly errorCode: string;
  /** 0 when the request never reached Plaid. */
  readonly httpStatus: number;

  constructor(fields: {
    errorType: string;
    errorCode: string;
    httpStatus: number;
    message?: string;
  }) {
    super(fields.message ?? `Plaid error ${fields.errorCode}`);
    this.name = "PlaidError";
    this.errorType = fields.errorType;
    this.errorCode = fields.errorCode;
    this.httpStatus = fields.httpStatus;
  }

  static fromResponse(httpStatus: number, body: unknown): PlaidError {
    const record =
      typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    return new PlaidError({
      errorType: typeof record.error_type === "string" ? record.error_type : "UNKNOWN",
      errorCode: typeof record.error_code === "string" ? record.error_code : `HTTP_${httpStatus}`,
      httpStatus,
      message: typeof record.error_message === "string" ? record.error_message : undefined,
    });
  }
}

/**
 * What a caller should do about a failed Plaid call.
 * - `needs_repair`: the owner must sign in again through Link update mode. Do not retry.
 * - `restart_pagination`: restart the transaction page loop from the cursor it began with.
 * - `retry`: transient; try again later.
 * - `fatal`: retrying will not help.
 */
export type PlaidErrorKind = "needs_repair" | "restart_pagination" | "retry" | "fatal";

const NEEDS_REPAIR_CODES = new Set(["ITEM_LOGIN_REQUIRED", "ITEM_LOCKED"]);
const RETRY_TYPES = new Set(["RATE_LIMIT_EXCEEDED", "INSTITUTION_ERROR", "API_ERROR"]);
const RETRY_CODES = new Set(["PRODUCT_NOT_READY", "NETWORK_ERROR"]);

export function classifyPlaidError(error: unknown): PlaidErrorKind {
  if (!(error instanceof PlaidError)) return "fatal";
  if (NEEDS_REPAIR_CODES.has(error.errorCode)) return "needs_repair";
  if (error.errorCode === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") {
    return "restart_pagination";
  }
  if (
    RETRY_TYPES.has(error.errorType) ||
    RETRY_CODES.has(error.errorCode) ||
    error.httpStatus >= 500 ||
    error.httpStatus === 0 ||
    error.httpStatus === 429
  ) {
    return "retry";
  }
  return "fatal";
}
