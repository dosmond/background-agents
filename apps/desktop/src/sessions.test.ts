import { describe, expect, it } from "vitest";

import {
  displayTitle,
  finishedSince,
  normalizeOrigin,
  parseSessionList,
  returnsToApp,
  staysInApp,
  statusMap,
  type SessionSummary,
} from "./sessions";

function session(overrides: Partial<SessionSummary>): SessionSummary {
  return {
    id: "s1",
    title: "Fix login",
    repoOwner: "acme",
    repoName: "web",
    status: "active",
    parentSessionId: null,
    updatedAt: 0,
    ...overrides,
  };
}

describe("finishedSince", () => {
  it("reports nothing on the first poll", () => {
    expect(finishedSince(null, [session({ status: "completed" })])).toEqual([]);
  });

  it("reports sessions that went from working to completed or failed", () => {
    const previous = statusMap([
      session({ id: "a" }),
      session({ id: "b" }),
      session({ id: "c", status: "completed" }),
    ]);
    const transitions = finishedSince(previous, [
      session({ id: "a", status: "completed" }),
      session({ id: "b", status: "failed" }),
      session({ id: "c", status: "completed" }),
    ]);
    expect(transitions.map((t) => [t.session.id, t.kind])).toEqual([
      ["a", "completed"],
      ["b", "failed"],
    ]);
  });

  it("ignores child sessions", () => {
    const previous = statusMap([session({ id: "child", parentSessionId: "p" })]);
    expect(
      finishedSince(previous, [session({ id: "child", parentSessionId: "p", status: "completed" })])
    ).toEqual([]);
  });
});

describe("parseSessionList", () => {
  it("keeps well-formed items only", () => {
    expect(parseSessionList({ sessions: [session({}), { id: 3 }, null] })).toHaveLength(1);
    expect(parseSessionList({ error: "nope" })).toEqual([]);
    expect(parseSessionList(null)).toEqual([]);
  });
});

describe("displayTitle", () => {
  it("falls back to the repository", () => {
    expect(displayTitle(session({ title: "  " }))).toBe("Untitled in web");
    expect(displayTitle(session({ title: null, repoName: null }))).toBe("Untitled session");
  });
});

describe("normalizeOrigin", () => {
  it("adds https and drops paths", () => {
    expect(normalizeOrigin("agents.example.com/")).toBe("https://agents.example.com");
    expect(normalizeOrigin("http://127.0.0.1:3000/x")).toBe("http://127.0.0.1:3000");
  });
});

describe("staysInApp", () => {
  const origin = "https://agents.example.com";
  it("keeps the deployment and sign-in providers in the window", () => {
    expect(staysInApp("https://agents.example.com/session/1", origin)).toBe(true);
    expect(staysInApp("https://github.com/login/oauth/authorize?x=1", origin)).toBe(true);
    expect(staysInApp("https://example.org/docs", origin)).toBe(false);
    expect(staysInApp("not a url", origin)).toBe(false);
  });
});

describe("returnsToApp", () => {
  const origin = "https://agents.example.com";
  it("spots an authorization that redirects back to the deployment", () => {
    const callback = encodeURIComponent(`${origin}/api/mcp-connections/oauth/callback`);
    expect(
      returnsToApp(`https://mcp.example.dev/oauth/authorize?redirect_uri=${callback}`, origin)
    ).toBe(true);
    expect(
      returnsToApp(
        "https://mcp.example.dev/oauth/authorize?redirect_uri=https%3A%2F%2Fevil.example",
        origin
      )
    ).toBe(false);
    expect(returnsToApp("https://mcp.example.dev/oauth/authorize?redirect_uri=nope", origin)).toBe(
      false
    );
    expect(returnsToApp("https://example.org/docs", origin)).toBe(false);
    expect(returnsToApp("not a url", origin)).toBe(false);
  });
});
