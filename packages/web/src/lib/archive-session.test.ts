import { afterEach, describe, expect, it, vi } from "vitest";
import { archiveSession, strandedChildrenConfirmation, unarchiveSession } from "./archive-session";

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const refusal = Response.json(
  {
    error: "2 child session(s) this session owns are still running.",
    code: "owned_children_running",
    runningChildren: [
      { id: "child-1", title: "Write docs" },
      { id: "child-2", title: null },
    ],
  },
  { status: 409 }
);

function stubFetch(...responses: Response[]) {
  const fetch = vi.fn(async () => responses.shift() ?? Response.json({}));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const sentBody = (fetch: ReturnType<typeof stubFetch>, call: number) =>
  (fetch.mock.calls[call] as unknown as [string, RequestInit])[1].body;

describe("archiveSession", () => {
  it("archives without asking when nothing is stranded", async () => {
    const fetch = stubFetch(Response.json({ outcome: "archived" }));
    const confirm = vi.fn();

    await expect(archiveSession("session-1", confirm)).resolves.toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(sentBody(fetch, 0)).toBeUndefined();
  });

  it("asks before cancelling running children, then archives with force", async () => {
    const fetch = stubFetch(refusal.clone(), Response.json({ outcome: "archived" }));
    const confirm = vi.fn(() => true);

    await expect(archiveSession("session-1", confirm)).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("• Write docs"));
    expect(sentBody(fetch, 1)).toBe(JSON.stringify({ force: true }));
  });

  it("leaves the session alone when the person declines", async () => {
    const fetch = stubFetch(refusal.clone());

    await expect(archiveSession("session-1", () => false)).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledOnce();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reports any other conflict as a failure", async () => {
    stubFetch(Response.json({ error: "Session busy" }, { status: 409 }));
    const confirm = vi.fn();

    await expect(archiveSession("session-1", confirm)).resolves.toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });
});

describe("strandedChildrenConfirmation", () => {
  it("names a few running children by title or id and counts the rest", () => {
    const children = Array.from({ length: 7 }, (_, i) => ({
      id: `child-${i}`,
      title: i === 0 ? null : `Task ${i}`,
    }));
    const message = strandedChildrenConfirmation(children);
    expect(message).toContain("7 child session(s)");
    expect(message).toContain("• child-0");
    expect(message).toContain("• Task 4");
    expect(message).not.toContain("Task 5");
    expect(message).toContain("• and 2 more");
  });
});

describe("unarchiveSession", () => {
  it("restores the session", async () => {
    const fetch = stubFetch(Response.json({ status: "active" }));

    await expect(unarchiveSession("session-1")).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(String((fetch.mock.calls[0] as unknown as [string])[0])).toContain(
      "/api/sessions/session-1/unarchive"
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reports a refusal", async () => {
    stubFetch(Response.json({ error: "Session is not archived" }, { status: 409 }));

    await expect(unarchiveSession("session-1")).resolves.toBe(false);
    expect(toast.error).toHaveBeenCalledOnce();
  });
});
