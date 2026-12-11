/**
 * A minimal client for Expo's push service (https://docs.expo.dev/push-notifications/sending-notifications/).
 *
 * Sending returns a ticket per message. A ticket can already say the device is gone; otherwise its
 * receipt, fetched a little later, says whether the platform (FCM or APNs) accepted it. Both report
 * an uninstalled app or a revoked permission as `DeviceNotRegistered`, and the caller should stop
 * sending to that token.
 */

export const EXPO_PUSH_SEND_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_PUSH_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
/** Expo accepts at most this many messages, or receipt ids, per request. */
export const EXPO_PUSH_BATCH_SIZE = 100;
/** How long one request to Expo may take. */
export const EXPO_PUSH_REQUEST_TIMEOUT_MS = 10_000;

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  sound: "default" | null;
  /** The Android notification channel the app created. */
  channelId: string;
  priority: "default" | "normal" | "high";
}

type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

export interface ExpoPushClientOptions {
  fetch: FetchFn;
  /** Sent as a bearer token when the Expo project enforces push security. */
  accessToken?: string;
}

interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

interface ExpoReceipt {
  status: "ok" | "error";
  message?: string;
  details?: { error?: string };
}

export interface ExpoSendResult {
  /** Receipt ids of accepted messages, mapped to the token each was sent to. */
  receiptTokens: Map<string, string>;
  /** Tokens Expo already reported as no longer registered. */
  unregisteredTokens: string[];
  /** Other per-message errors, for logging. */
  errors: Array<{ token: string; error: string }>;
}

export class ExpoPushError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "ExpoPushError";
  }
}

export class ExpoPushClient {
  constructor(private readonly options: ExpoPushClientOptions) {}

  async send(messages: readonly ExpoPushMessage[]): Promise<ExpoSendResult> {
    const result: ExpoSendResult = { receiptTokens: new Map(), unregisteredTokens: [], errors: [] };
    for (const batch of chunks(messages, EXPO_PUSH_BATCH_SIZE)) {
      const body = await this.post<{ data?: ExpoTicket[] }>(EXPO_PUSH_SEND_URL, batch);
      const tickets = Array.isArray(body.data) ? body.data : [];
      batch.forEach((message, index) => {
        const ticket = tickets[index];
        if (ticket?.status === "ok" && ticket.id) {
          result.receiptTokens.set(ticket.id, message.to);
        } else if (ticket?.details?.error === "DeviceNotRegistered") {
          result.unregisteredTokens.push(message.to);
        } else {
          result.errors.push({
            token: message.to,
            error: ticket?.details?.error ?? ticket?.message ?? "missing ticket",
          });
        }
      });
    }
    return result;
  }

  /** Tokens whose receipts say the device is no longer registered. Pending receipts are skipped. */
  async unregisteredFromReceipts(receiptTokens: ReadonlyMap<string, string>): Promise<string[]> {
    const unregistered: string[] = [];
    for (const ids of chunks([...receiptTokens.keys()], EXPO_PUSH_BATCH_SIZE)) {
      const body = await this.post<{ data?: Record<string, ExpoReceipt> }>(EXPO_PUSH_RECEIPTS_URL, {
        ids,
      });
      const receipts = body.data ?? {};
      for (const id of ids) {
        const token = receiptTokens.get(id);
        if (token && receipts[id]?.details?.error === "DeviceNotRegistered") {
          unregistered.push(token);
        }
      }
    }
    return unregistered;
  }

  private async post<T>(url: string, payload: unknown): Promise<T> {
    const response = await this.options.fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(this.options.accessToken
          ? { Authorization: `Bearer ${this.options.accessToken}` }
          : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(EXPO_PUSH_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new ExpoPushError(
        `Expo push request failed (${response.status}): ${text.slice(0, 200)}`,
        response.status
      );
    }
    return (await response.json()) as T;
  }
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    result.push(items.slice(start, start + size));
  }
  return result;
}
