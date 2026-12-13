/**
 * Whether someone is using the app, so polling can slow down when nobody is. Each poll is a Worker
 * request, and an app left open in the foreground (a simulator behind other windows, a phone left
 * on a stand) otherwise polls at its fastest rate for hours.
 */

/** With no touch for this long, polls run no faster than UNATTENDED_POLL_INTERVAL_MS. */
export const UNATTENDED_AFTER_MS = 5 * 60_000;
/** The fastest a poll runs while nobody is using the app. */
export const UNATTENDED_POLL_INTERVAL_MS = 30_000;

let lastInteractionAt = Date.now();
const wakeListeners = new Set<() => void>();

export function isUnattended(now: number, lastInteraction: number): boolean {
  return now - lastInteraction >= UNATTENDED_AFTER_MS;
}

/** `intervalMs` while someone is using the app, else at least UNATTENDED_POLL_INTERVAL_MS. */
export function attentiveInterval(
  intervalMs: number,
  now: number,
  lastInteraction: number
): number {
  return isUnattended(now, lastInteraction)
    ? Math.max(intervalMs, UNATTENDED_POLL_INTERVAL_MS)
    : intervalMs;
}

/** The interval to wait now, given how recently the app was used. */
export function currentInterval(intervalMs: number): number {
  return attentiveInterval(intervalMs, Date.now(), lastInteractionAt);
}

/** Record a touch or a return to the app. Polls that had slowed down load again at once. */
export function noteInteraction(): void {
  const now = Date.now();
  const wasUnattended = isUnattended(now, lastInteractionAt);
  lastInteractionAt = now;
  if (wasUnattended) for (const listener of wakeListeners) listener();
}

/** Call `listener` when the app is used again after being unattended. Returns the unsubscribe. */
export function onAttentionReturn(listener: () => void): () => void {
  wakeListeners.add(listener);
  return () => wakeListeners.delete(listener);
}
