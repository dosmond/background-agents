import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHECK_IN_INTERVAL_MS,
  CLOSED_SESSIONS_BATCH_SIZE,
  CLOSED_SESSIONS_SWEEP_INTERVAL_MS,
} from "./local-protocol";
import {
  LAUNCH_SLOT_WAIT_MS,
  LocalHost,
  MAX_LOCAL_SESSIONS,
  type LocalHostDeps,
  type RunningRuntime,
} from "./local-host";

const CONTROL_PLANE = "https://cp.example.com";

function launch(sessionId: string, sandboxId = `x-${sessionId}`) {
  return {
    kind: "launch",
    id: `launch-${sandboxId}`,
    sessionId,
    sandboxId,
    bootstrapUrl: `${CONTROL_PLANE}/sessions/${sessionId}/sandbox-bootstrap`,
    bootstrapToken: `token-${sandboxId}`,
  };
}

function fakeRuntime() {
  let exit!: () => void;
  const runtime: RunningRuntime & { exit: () => void } = {
    terminate: vi.fn(() => exit()),
    kill: vi.fn(),
    exited: new Promise<void>((resolve) => {
      exit = resolve;
    }),
    exit: () => exit(),
  };
  return runtime;
}

const USER = {
  home: "/Users/me",
  path: "/Users/me/.local/bin:/opt/homebrew/bin:/usr/bin",
  claudeBin: "/Users/me/.local/bin/claude",
  variables: { USER: "me" },
};

function setup(
  options: {
    checkIns?: unknown[];
    status?: number;
    token?: string | null;
    user?: typeof USER | null;
    resuming?: boolean;
    /** Sessions with folders here. */
    folders?: string[];
    /** What the closed-sessions endpoint answers: its closed sessions, or an HTTP status. */
    closed?: string[] | number;
  } = {}
) {
  const checkIns = [...(options.checkIns ?? [])];
  const runtimes: Array<ReturnType<typeof fakeRuntime>> = [];
  const requests: Array<{ url: string; authorization: string | null }> = [];
  const closedQueries: unknown[] = [];
  const fetchFake = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const authorization = new Headers(init?.headers).get("Authorization");
    requests.push({ url, authorization });
    if (url.endsWith("/local-host/closed-sessions")) {
      closedQueries.push(JSON.parse(String(init?.body)));
      const closed = options.closed ?? [];
      return typeof closed === "number"
        ? new Response("not found", { status: closed })
        : Response.json({ closed });
    }
    if (url.endsWith("/local-host/check-in")) {
      return new Response(JSON.stringify(checkIns.shift() ?? { commands: [] }), {
        status: options.status ?? 200,
      });
    }
    const sandboxId = authorization?.replace("Bearer token-", "");
    return Response.json({ sandboxId, env: { SANDBOX_TIMEOUT_SECONDS: "3600" } });
  });
  const deps: LocalHostDeps = {
    controlPlaneUrl: async () => CONTROL_PLANE,
    token: () => (options.token === undefined ? "pat" : options.token),
    computerName: "Studio",
    runnerVersion: "1.0.0",
    sessionsDir: "/data/sessions",
    ensureRuntime: vi.fn(async () => "/venv/bin"),
    prepareFolders: vi.fn(async () => options.resuming ?? false),
    allocatePorts: vi.fn(async () => ({ opencode: 51000, noopLlm: 51001 })),
    cleanUp: vi.fn(async () => {}),
    listSessions: vi.fn(async () => options.folders ?? []),
    removeSession: vi.fn(async () => {}),
    start: vi.fn(() => {
      const runtime = fakeRuntime();
      runtimes.push(runtime);
      return runtime;
    }),
    userEnvironment: vi.fn(async () => options.user ?? null),
    fetch: fetchFake as unknown as typeof fetch,
    log: () => {},
    onChange: () => {},
  };
  return { host: new LocalHost(deps), deps, runtimes, requests, closedQueries };
}

/** One more launch than may run at once. */
function overCapacity() {
  const sessions = Array.from({ length: MAX_LOCAL_SESSIONS + 1 }, (_, index) => `s${index}`);
  return setup({ checkIns: [{ commands: sessions.map((id) => launch(id)) }] });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("LocalHost", () => {
  it("checks in with the token, redeems a launch, and starts the runtime", async () => {
    const { host, deps, requests } = setup({ checkIns: [{ commands: [launch("s1")] }] });

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));

    expect(requests[0]).toEqual({
      url: `${CONTROL_PLANE}/local-host/check-in`,
      authorization: "Bearer pat",
    });
    expect(requests[1]).toEqual({
      url: `${CONTROL_PLANE}/sessions/s1/sandbox-bootstrap`,
      authorization: "Bearer token-x-s1",
    });
    expect(host.status.kind).toBe("online");
    const [, env] = vi.mocked(deps.start).mock.calls[0];
    expect(env.OPENINSPECT_LOCAL_SANDBOX).toBe("true");
    expect(env.HOME).toBe("/data/sessions/s1/home");
    await host.shutdown();
  });

  it("keeps an isolated session's runtime off the person's own environment", async () => {
    const { host, deps } = setup({ checkIns: [{ commands: [launch("s1")] }] });
    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));
    const [, env] = vi.mocked(deps.start).mock.calls[0];
    expect(env.OPENINSPECT_LOCAL_FULL_ACCESS).toBeUndefined();
    expect(env.OPENINSPECT_USER_HOME).toBeUndefined();
    await host.shutdown();
  });

  it("gives a full-access session the person's environment for its agent, and no time limit", async () => {
    const { host, deps } = setup({ checkIns: [{ commands: [launch("s1")] }], user: USER });
    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));
    const [, env] = vi.mocked(deps.start).mock.calls[0];
    // The runtime itself still keeps its files in the session's own folder.
    expect(env.HOME).toBe("/data/sessions/s1/home");
    expect(env).toMatchObject({
      OPENINSPECT_LOCAL_FULL_ACCESS: "1",
      OPENINSPECT_USER_HOME: USER.home,
      OPENINSPECT_USER_PATH: USER.path,
      OPENINSPECT_USER_CLAUDE_BIN: USER.claudeBin,
      OPENINSPECT_USER_ENV: JSON.stringify({ USER: "me" }),
    });
    await vi.advanceTimersByTimeAsync(3 * 3600 * 1000);
    expect(host.sessionIds).toEqual(["s1"]);
    await host.shutdown();
  });

  it("boots a relaunch of a session that ran here before as a restore", async () => {
    const fresh = setup({ checkIns: [{ commands: [launch("s1")] }] });
    fresh.host.setEnabled(true);
    await vi.waitFor(() => expect(fresh.host.sessionIds).toEqual(["s1"]));
    expect(vi.mocked(fresh.deps.start).mock.calls[0][1].RESTORED_FROM_SNAPSHOT).toBe("false");
    await fresh.host.shutdown();

    const again = setup({ checkIns: [{ commands: [launch("s1")] }], resuming: true });
    again.host.setEnabled(true);
    await vi.waitFor(() => expect(again.host.sessionIds).toEqual(["s1"]));
    expect(vi.mocked(again.deps.start).mock.calls[0][1].RESTORED_FROM_SNAPSHOT).toBe("true");
    await again.host.shutdown();
  });

  it("leaves runtimes running when the app quits", async () => {
    const { host, runtimes } = setup({ checkIns: [{ commands: [launch("s1")] }] });
    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));
    await host.detach();
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(runtimes[0].terminate).not.toHaveBeenCalled();
    expect(host.sessionIds).toEqual([]);
  });

  it("records when a session must stop, and none with full access", async () => {
    vi.setSystemTime(1_000_000);
    const isolated = setup({ checkIns: [{ commands: [launch("s1")] }] });
    isolated.host.setEnabled(true);
    await vi.waitFor(() => expect(isolated.host.sessionIds).toEqual(["s1"]));
    const record = vi.mocked(isolated.deps.start).mock.calls[0][3];
    expect(record).toMatchObject({ sandboxId: "x-s1", venvBin: "/venv/bin" });
    // An hour from launch (waiting for the launch moves the fake clock a little).
    expect(record.deadline! - 1_000_000).toBeGreaterThanOrEqual(3_600_000);
    expect(record.deadline! - 1_000_000).toBeLessThan(3_700_000);
    await isolated.host.shutdown();

    const full = setup({ checkIns: [{ commands: [launch("s2")] }], user: USER });
    full.host.setEnabled(true);
    await vi.waitFor(() => expect(full.host.sessionIds).toEqual(["s2"]));
    expect(vi.mocked(full.deps.start).mock.calls[0][3].deadline).toBeNull();
    await full.host.shutdown();
  });

  it("picks up a running session after a restart, keeping its time limit", async () => {
    vi.setSystemTime(0);
    const { host, deps } = setup();
    const runtime = fakeRuntime();
    host.adopt([
      {
        sessionId: "s1",
        sandboxId: "x-s1",
        venvBin: "/venv/bin",
        deadline: 60_000,
        folders: { root: "/data/sessions/s1" } as never,
        runtime,
      },
    ]);
    expect(host.sessionIds).toEqual(["s1"]);
    expect(host.runtimesInUse).toEqual(["/venv/bin"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runtime.terminate).toHaveBeenCalled();
    await vi.waitFor(() => expect(host.sessionIds).toEqual([]));
    expect(deps.cleanUp).toHaveBeenCalled();
  });

  it("stops a picked-up session when the server asks", async () => {
    const stop = { kind: "stop", id: "c1", sessionId: "s1", sandboxId: "x-s1" };
    const { host } = setup({ checkIns: [{ commands: [stop] }] });
    const runtime = fakeRuntime();
    host.adopt([
      {
        sessionId: "s1",
        sandboxId: "x-s1",
        venvBin: "/venv/bin",
        deadline: null,
        folders: { root: "/data/sessions/s1" } as never,
        runtime,
      },
    ]);
    host.setEnabled(true);
    await vi.waitFor(() => expect(runtime.terminate).toHaveBeenCalled());
    await host.shutdown();
  });

  it("never sends a bootstrap token anywhere but the deployment", async () => {
    const { host, deps, requests } = setup({
      checkIns: [
        {
          commands: [
            { ...launch("s1"), bootstrapUrl: "https://evil.example/sessions/s1/sandbox-bootstrap" },
          ],
        },
      ],
    });

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.status.kind).toBe("online"));

    expect(requests.map((request) => request.url)).toEqual([
      `${CONTROL_PLANE}/local-host/check-in`,
    ]);
    expect(deps.start).not.toHaveBeenCalled();
    await host.shutdown();
  });

  it("stops a runtime when asked, and only the sandbox it was asked to stop", async () => {
    const { host, runtimes } = setup({
      checkIns: [
        { commands: [launch("s1")] },
        { commands: [{ kind: "stop", id: "c", sessionId: "s1", sandboxId: "x-old" }] },
        { commands: [{ kind: "stop", id: "d", sessionId: "s1", sandboxId: "x-s1" }] },
      ],
    });

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));
    await host.checkIn();
    await host.idle();
    expect(runtimes[0].terminate).not.toHaveBeenCalled();

    await host.checkIn();
    await host.idle();
    expect(runtimes[0].terminate).toHaveBeenCalledOnce();
    expect(host.sessionIds).toEqual([]);
    await host.shutdown();
  });

  it("stops a runtime at the end of its lifetime", async () => {
    const { host, runtimes } = setup({ checkIns: [{ commands: [launch("s1")] }] });

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));
    await vi.advanceTimersByTimeAsync(3_600_000);

    expect(runtimes[0].terminate).toHaveBeenCalled();
    await host.shutdown();
  });

  it(`runs at most ${MAX_LOCAL_SESSIONS} sessions at once`, async () => {
    const { host, deps } = overCapacity();

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toHaveLength(MAX_LOCAL_SESSIONS));
    await vi.advanceTimersByTimeAsync(LAUNCH_SLOT_WAIT_MS);
    await host.idle();

    expect(deps.start).toHaveBeenCalledTimes(MAX_LOCAL_SESSIONS);
    await host.shutdown();
  });

  it("starts a launch over the cap once another session stops", async () => {
    const { host, deps, runtimes } = overCapacity();

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toHaveLength(MAX_LOCAL_SESSIONS));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(deps.start).toHaveBeenCalledTimes(MAX_LOCAL_SESSIONS);

    runtimes[0].exit();
    await vi.waitFor(() => expect(host.sessionIds).toContain(`s${MAX_LOCAL_SESSIONS}`));
    expect(host.sessionIds).toHaveLength(MAX_LOCAL_SESSIONS);
    await host.shutdown();
  });

  it("does not hold up quitting the app for a launch waiting for its turn", async () => {
    const { host, deps } = overCapacity();

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toHaveLength(MAX_LOCAL_SESSIONS));
    await host.detach();

    expect(deps.start).toHaveBeenCalledTimes(MAX_LOCAL_SESSIONS);
  });

  it("keeps checking in while a launch waits on the runtime install", async () => {
    const { host, deps, requests } = setup({ checkIns: [{ commands: [launch("s1")] }] });
    let finishInstall!: (bin: string) => void;
    vi.mocked(deps.ensureRuntime).mockImplementation(
      () => new Promise((resolve) => (finishInstall = resolve))
    );

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.status.kind).toBe("online"));
    await vi.advanceTimersByTimeAsync(30_000);

    const checkIns = requests.filter((request) => request.url.endsWith("/local-host/check-in"));
    expect(checkIns.length).toBeGreaterThan(3);
    expect(deps.start).not.toHaveBeenCalled();

    finishInstall("/venv/bin");
    await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));
    await host.shutdown();
  });

  it("reports a refused token without starting anything", async () => {
    const { host, deps } = setup({ status: 403 });

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.status.kind).toBe("refused"));

    expect(deps.start).not.toHaveBeenCalled();
    await host.shutdown();
  });

  it("stops every runtime when the app quits", async () => {
    const { host, runtimes } = setup({ checkIns: [{ commands: [launch("s1"), launch("s2")] }] });

    host.setEnabled(true);
    await vi.waitFor(() => expect(host.sessionIds).toHaveLength(2));
    await host.shutdown();

    expect(runtimes.every((runtime) => vi.mocked(runtime.terminate).mock.calls.length === 1)).toBe(
      true
    );
    expect(host.sessionIds).toEqual([]);
  });

  describe("closed sessions", () => {
    const removed = (deps: LocalHostDeps) =>
      vi.mocked(deps.removeSession).mock.calls.map(([folders]) => folders.root);

    it("removes the folders of sessions the control plane says are closed", async () => {
      const { host, deps, closedQueries } = setup({
        folders: ["open", "archived", "cancelled"],
        closed: ["archived", "cancelled"],
      });

      host.setEnabled(true);
      await vi.waitFor(() => expect(removed(deps)).toHaveLength(2));

      expect(closedQueries).toEqual([{ sessionIds: ["open", "archived", "cancelled"] }]);
      expect(removed(deps)).toEqual(["/data/sessions/archived", "/data/sessions/cancelled"]);
      await host.shutdown();
    });

    it("keeps a running session's folders even when it is closed", async () => {
      const { host, deps, closedQueries } = setup({
        checkIns: [{ commands: [launch("s1")] }],
        folders: ["s1", "old"],
        closed: ["s1", "old"],
      });

      host.setEnabled(true);
      await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));
      // The first sweep ran before the launch; sweep again now that s1 runs.
      await host.removeClosedSessions(CONTROL_PLANE, "pat");

      expect(closedQueries.at(-1)).toEqual({ sessionIds: ["old"] });
      expect(removed(deps)).not.toContain("/data/sessions/s1");
      await host.shutdown();
    });

    it("removes nothing it did not ask about", async () => {
      const { host, deps } = setup({ folders: ["mine"], closed: ["mine", "../elsewhere"] });

      await host.removeClosedSessions(CONTROL_PLANE, "pat");

      expect(removed(deps)).toEqual(["/data/sessions/mine"]);
    });

    it("still launches a session whose folders could not be removed", async () => {
      const { host, deps } = setup({ folders: ["s1"], closed: ["s1"] });
      vi.mocked(deps.removeSession).mockRejectedValueOnce(new Error("busy"));

      await host.removeClosedSessions(CONTROL_PLANE, "pat");
      // Unarchived and prompted again: its launch must not be lost behind the failed removal.
      (host as unknown as { enqueue(command: unknown, url: string): void }).enqueue(
        launch("s1"),
        CONTROL_PLANE
      );

      await vi.waitFor(() => expect(host.sessionIds).toEqual(["s1"]));
      await host.shutdown();
    });

    it("keeps everything when the control plane cannot answer", async () => {
      const { host, deps } = setup({ folders: ["s1"], closed: 404 });

      await host.removeClosedSessions(CONTROL_PLANE, "pat");

      expect(deps.removeSession).not.toHaveBeenCalled();
    });

    it("asks in batches the control plane accepts", async () => {
      const folders = Array.from({ length: CLOSED_SESSIONS_BATCH_SIZE + 5 }, (_, i) => `s${i}`);
      const { host, closedQueries } = setup({ folders });

      await host.removeClosedSessions(CONTROL_PLANE, "pat");

      expect(closedQueries.map((query) => (query as { sessionIds: string[] }).sessionIds)).toEqual([
        folders.slice(0, CLOSED_SESSIONS_BATCH_SIZE),
        folders.slice(CLOSED_SESSIONS_BATCH_SIZE),
      ]);
    });

    it("looks again only once the sweep interval has passed", async () => {
      const { host, closedQueries } = setup({ folders: ["s1"] });

      host.setEnabled(true);
      await vi.waitFor(() => expect(closedQueries).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(CLOSED_SESSIONS_SWEEP_INTERVAL_MS / 2);
      expect(closedQueries).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(
        CLOSED_SESSIONS_SWEEP_INTERVAL_MS / 2 + CHECK_IN_INTERVAL_MS
      );
      expect(closedQueries).toHaveLength(2);
      await host.shutdown();
    });
  });
});
