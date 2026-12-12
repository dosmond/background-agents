/**
 * Control-plane transport: URL resolution and request dispatch.
 *
 * This module sits below both the browser-auth proxy and resource-request
 * transport, keeping dispatch and deadlines outside their protocol logic.
 */

const CONTROL_PLANE_FETCH_TIMEOUT_MS = 15_000;

/**
 * Get the control plane base URL (no trailing slash) from environment.
 * Throws if not configured.
 */
export function getControlPlaneUrl(): string {
  const url = process.env.CONTROL_PLANE_URL;
  if (!url) {
    console.error("[control-plane] CONTROL_PLANE_URL not configured");
    throw new Error("CONTROL_PLANE_URL not configured");
  }
  return url.replace(/\/+$/, "");
}

/**
 * Send a fully-built control-plane request. Callers build the URL exactly
 * once — for signed requests the dispatched URL is always the URL that was
 * signed.
 */
export async function dispatchControlPlaneFetch(
  url: string,
  fetchOptions: RequestInit,
  streamResponse = false,
  timeoutMs = CONTROL_PLANE_FETCH_TIMEOUT_MS
): Promise<Response> {
  const timeoutController = streamResponse ? new AbortController() : null;
  const timeoutSignal = timeoutController
    ? timeoutController.signal
    : AbortSignal.timeout(timeoutMs);
  const timeoutId = timeoutController
    ? setTimeout(
        () => timeoutController.abort(new DOMException("Timed out", "TimeoutError")),
        timeoutMs
      )
    : null;
  const signal = fetchOptions.signal
    ? AbortSignal.any([fetchOptions.signal, timeoutSignal])
    : timeoutSignal;
  const boundedFetchOptions = {
    ...fetchOptions,
    signal,
  };

  try {
    return await fetch(url, boundedFetchOptions);
  } finally {
    // A streamed response still has an active body after fetch resolves headers.
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
}
