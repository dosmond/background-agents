/**
 * Runs sessions on this computer: checks in with the control plane, starts the sandbox runtime
 * for each launch it collects, and stops it on request or at the end of its lifetime.
 * See docs/LOCAL_SANDBOXES.md for the protocol.
 */

import {
  CHECK_IN_INTERVAL_MS,
  CHECK_IN_TIMEOUT_MS,
  CLOSED_SESSIONS_BATCH_SIZE,
  CLOSED_SESSIONS_SWEEP_INTERVAL_MS,
  isOwnBootstrapUrl,
  fullAccessEnvironment,
  lifetimeMs,
  parseCheckIn,
  parseClosedSessions,
  parseSessionEnvironment,
  REFUSED_CHECK_IN_INTERVAL_MS,
  runtimeEnvironment,
  sessionFolders,
  type HostCommand,
  type SessionFolders,
  type SessionPorts,
  type UserEnvironment,
} from "./local-protocol";

/**
 * Most sessions running here at once; each runtime is an agent plus its tools. Leaves room for a
 * session, the child sessions it may run at once by default, and a couple of others.
 */
export const MAX_LOCAL_SESSIONS = 8;
/**
 * How long a launch over the cap waits for another session to stop. Longer than the control plane
 * keeps a finished child session's idle runtime, and short of when it gives up on a launch.
 */
export const LAUNCH_SLOT_WAIT_MS = 3 * 60_000;
/** A runtime asked to stop gets this long to exit before it is killed. */
export const STOP_GRACE_MS = 10_000;

export interface RunningRuntime {
  /** Ask the runtime to stop (SIGTERM). */
  terminate(): void;
  /** Stop it now (SIGKILL). */
  kill(): void;
  /** Resolves when the process has exited. */
  exited: Promise<void>;
}

/** What lets the next app run pick a runtime back up. */
export interface RuntimeRecord {
  sandboxId: string;
  /** The virtualenv it runs from, kept while it runs. */
  venvBin: string;
  /** When it must stop (epoch ms), or null for no limit (full access). */
  deadline: number | null;
}

/** A runtime still running from an earlier app run. */
export interface AdoptedSession extends RuntimeRecord {
  sessionId: string;
  folders: SessionFolders;
  runtime: RunningRuntime;
}

export interface LocalHostDeps {
  /** The control plane, from the deployment's public configuration. */
  controlPlaneUrl: () => Promise<string>;
  /** The access token the person gave this computer, if any. */
  token: () => string | null;
  computerName: string;
  runnerVersion: string;
  sessionsDir: string;
  /** Install the runtime if needed; resolves to its virtualenv's bin directory. */
  ensureRuntime: () => Promise<string>;
  /** Resolves to whether the session ran here before and keeps its checkout and state. */
  prepareFolders: (folders: SessionFolders) => Promise<boolean>;
  /** Free local ports for the session's services, so concurrent sessions don't collide. */
  allocatePorts: () => Promise<SessionPorts>;
  /** Remove what must not outlive the runtime (its secrets). */
  cleanUp: (folders: SessionFolders) => Promise<void>;
  /** The sessions that have folders here, by session id. */
  listSessions: () => Promise<string[]>;
  /** Remove a closed session's folders, checkout included. */
  removeSession: (folders: SessionFolders) => Promise<void>;
  start: (
    venvBin: string,
    env: Record<string, string>,
    folders: SessionFolders,
    record: RuntimeRecord
  ) => RunningRuntime;
  /**
   * Your own environment when sessions here have full access, or null when they run isolated.
   * Full access also lifts the time limit: such a session runs until it is stopped.
   */
  userEnvironment: () => Promise<UserEnvironment | null>;
  fetch: typeof fetch;
  log: (message: string) => void;
  onChange: () => void;
}

export type HostStatus =
  { kind: "off" } | { kind: "online"; at: number } | { kind: "refused" } | { kind: "unreachable" };

interface Running {
  sandboxId: string;
  venvBin: string;
  runtime: RunningRuntime;
  lifetimeTimer?: NodeJS.Timeout;
  folders: SessionFolders;
}

export class LocalHost {
  private timer: NodeJS.Timeout | undefined;
  private enabled = false;
  private checking = false;
  private readonly running = new Map<string, Running>();
  /** Each session's commands run in order; different sessions' run side by side. */
  private readonly queues = new Map<string, Promise<void>>();
  /** Launches between collection and start, which count toward the cap. */
  private launching = 0;
  /** Launches over the cap, each woken to look again when a slot may have opened. */
  private readonly slotWaiters = new Set<() => void>();
  /** When closed sessions' folders were last looked for, and whether a look is under way. */
  private lastSweepAt = Number.NEGATIVE_INFINITY;
  private sweeping = false;
  status: HostStatus = { kind: "off" };

  constructor(private readonly deps: LocalHostDeps) {}

  /** Sessions running here now, by session id. */
  get sessionIds(): string[] {
    return [...this.running.keys()];
  }

  /** The runtimes running sessions use, which must not be removed. */
  get runtimesInUse(): string[] {
    return [...this.running.values()].map((entry) => entry.venvBin);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (enabled) {
      // Install the runtime now, not on the first launch, so that launch doesn't wait for it.
      void this.deps.ensureRuntime().catch((error: unknown) => {
        this.deps.log(`runtime install failed: ${error instanceof Error ? error.message : error}`);
      });
      void this.checkIn();
    } else {
      this.status = { kind: "off" };
      this.wakeSlotWaiters();
      this.deps.onChange();
    }
  }

  /** Check in now, then on schedule; one check-in runs at a time. */
  async checkIn(): Promise<void> {
    if (!this.enabled || this.checking) return;
    this.checking = true;
    let next = CHECK_IN_INTERVAL_MS;
    try {
      const token = this.deps.token();
      if (!token) {
        this.status = { kind: "refused" };
        next = REFUSED_CHECK_IN_INTERVAL_MS;
        return;
      }
      const controlPlaneUrl = await this.deps.controlPlaneUrl();
      const response = await this.deps.fetch(`${controlPlaneUrl}/local-host/check-in`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: this.deps.computerName,
          runnerVersion: this.deps.runnerVersion,
        }),
        signal: AbortSignal.timeout(CHECK_IN_TIMEOUT_MS),
      });
      if (response.status === 401 || response.status === 403) {
        this.status = { kind: "refused" };
        next = REFUSED_CHECK_IN_INTERVAL_MS;
        return;
      }
      if (!response.ok) {
        this.status = { kind: "unreachable" };
        return;
      }
      this.status = { kind: "online", at: Date.now() };
      // Never wait on a launch here: checking in is what keeps this computer online.
      for (const command of parseCheckIn(await response.json())) {
        this.enqueue(command, controlPlaneUrl);
      }
      if (Date.now() - this.lastSweepAt >= CLOSED_SESSIONS_SWEEP_INTERVAL_MS) {
        this.lastSweepAt = Date.now();
        void this.removeClosedSessions(controlPlaneUrl, token);
      }
    } catch (error) {
      this.deps.log(`check-in failed: ${error instanceof Error ? error.message : String(error)}`);
      this.status = { kind: "unreachable" };
    } finally {
      this.checking = false;
      this.deps.onChange();
      if (this.enabled) this.timer = setTimeout(() => void this.checkIn(), next);
    }
  }

  private enqueue(command: HostCommand, controlPlaneUrl: string): void {
    this.serialize(command.sessionId, () => this.handle(command, controlPlaneUrl));
  }

  /** Run a task for a session after the ones already queued for it. */
  private serialize(sessionId: string, task: () => Promise<void>): Promise<void> {
    const previous = this.queues.get(sessionId) ?? Promise.resolve();
    const next = previous.then(task);
    this.queues.set(sessionId, next);
    void next.finally(() => {
      if (this.queues.get(sessionId) === next) this.queues.delete(sessionId);
    });
    return next;
  }

  /**
   * Remove the folders of sessions that are closed (archived or cancelled). Stopping a session
   * keeps its checkout so a relaunch resumes it, and archiving a session that isn't running sends
   * this computer nothing, so without this every checkout stays forever. A session still running
   * here keeps its folders until a later sweep finds it stopped.
   */
  async removeClosedSessions(controlPlaneUrl: string, token: string): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const candidates = (await this.deps.listSessions()).filter((id) => !this.running.has(id));
      for (let start = 0; start < candidates.length; start += CLOSED_SESSIONS_BATCH_SIZE) {
        const batch = candidates.slice(start, start + CLOSED_SESSIONS_BATCH_SIZE);
        const response = await this.deps.fetch(`${controlPlaneUrl}/local-host/closed-sessions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ sessionIds: batch }),
          signal: AbortSignal.timeout(CHECK_IN_TIMEOUT_MS),
        });
        // A control plane without this endpoint answers 404: keep everything.
        if (!response.ok) return;
        for (const sessionId of parseClosedSessions(await response.json())) {
          // Only what was asked about: a response never names a folder to remove on its own.
          if (!batch.includes(sessionId)) continue;
          // In the session's queue, so it never races a launch collected meanwhile. It never
          // rejects: a rejected queue would skip the session's next command.
          await this.serialize(sessionId, async () => {
            if (this.running.has(sessionId)) return;
            try {
              await this.deps.removeSession(sessionFolders(this.deps.sessionsDir, sessionId));
              this.deps.log(`removed the folders of closed session ${sessionId}`);
            } catch (error) {
              this.deps.log(
                `could not remove ${sessionId}: ${error instanceof Error ? error.message : error}`
              );
            }
          });
        }
      }
    } catch (error) {
      this.deps.log(
        `closed-session cleanup failed: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      this.sweeping = false;
    }
  }

  /** Resolves when every collected command has been handled (for tests and shutdown). */
  async idle(): Promise<void> {
    while (this.queues.size) await Promise.all(this.queues.values());
  }

  private async handle(command: HostCommand, controlPlaneUrl: string): Promise<void> {
    if (command.kind === "stop") {
      const current = this.running.get(command.sessionId);
      if (current?.sandboxId === command.sandboxId) await this.stop(command.sessionId);
      return;
    }
    if (!isOwnBootstrapUrl(command.bootstrapUrl, controlPlaneUrl, command.sessionId)) {
      this.deps.log(`refused a launch for ${command.sessionId}: unexpected bootstrap URL`);
      return;
    }
    // A new sandbox for a session replaces the one running for it.
    if (this.running.has(command.sessionId)) await this.stop(command.sessionId);
    if (!(await this.reserveSlot(command.sessionId))) {
      // Left unredeemed, the launch times out and the session reports it.
      this.deps.log(`refused a launch for ${command.sessionId}: ${MAX_LOCAL_SESSIONS} running`);
      return;
    }
    try {
      await this.launch(command);
    } catch (error) {
      this.deps.log(
        `launch for ${command.sessionId} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      this.launching -= 1;
      this.wakeSlotWaiters();
    }
  }

  /**
   * Count a launch toward the cap, once there is room: true when it may start, false when no
   * session stopped within LAUNCH_SLOT_WAIT_MS or this computer stopped taking them. Finished child sessions keep
   * their runtime for a short while, so a new batch often only has to wait for the last one.
   */
  private async reserveSlot(sessionId: string): Promise<boolean> {
    const giveUpAt = Date.now() + LAUNCH_SLOT_WAIT_MS;
    let waited = false;
    while (this.running.size + this.launching >= MAX_LOCAL_SESSIONS) {
      const remainingMs = giveUpAt - Date.now();
      if (!this.enabled || remainingMs <= 0) return false;
      if (!waited) {
        this.deps.log(`${sessionId} is waiting: ${MAX_LOCAL_SESSIONS} sessions running`);
      }
      waited = true;
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          this.slotWaiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, remainingMs);
        this.slotWaiters.add(wake);
      });
    }
    // In the same turn as the check, so launches woken together can't share one slot.
    this.launching += 1;
    return true;
  }

  private wakeSlotWaiters(): void {
    for (const wake of [...this.slotWaiters]) wake();
  }

  private async launch(command: Extract<HostCommand, { kind: "launch" }>): Promise<void> {
    const venvBin = await this.deps.ensureRuntime();
    const response = await this.deps.fetch(command.bootstrapUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${command.bootstrapToken}` },
      signal: AbortSignal.timeout(CHECK_IN_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`bootstrap refused (HTTP ${response.status})`);
    const session = parseSessionEnvironment(await response.json());
    if (!session || session.sandboxId !== command.sandboxId)
      throw new Error("bootstrap response is not this sandbox's environment");
    const lifetime = lifetimeMs(session.env);
    if (lifetime === null) throw new Error("bootstrap response has no lifetime");

    const user = await this.deps.userEnvironment();
    const folders = sessionFolders(this.deps.sessionsDir, command.sessionId);
    const resuming = await this.deps.prepareFolders(folders);
    const env = runtimeEnvironment(session.env, folders, venvBin, await this.deps.allocatePorts());
    // Boot like a restored snapshot: keep the checkout as the agent left it, and resume its
    // conversation if the agent's history is still there.
    if (resuming) env.RESTORED_FROM_SNAPSHOT = "true";
    // Full access also lifts the time limit.
    const record: RuntimeRecord = {
      sandboxId: command.sandboxId,
      venvBin,
      deadline: user ? null : Date.now() + lifetime,
    };
    const runtime = this.deps.start(
      venvBin,
      user ? { ...env, ...fullAccessEnvironment(user) } : env,
      folders,
      record
    );
    this.deps.log(`started ${command.sessionId}${user ? " with full access" : ""}`);
    this.track(command.sessionId, { ...record, folders, runtime });
  }

  /** Pick back up the runtimes an earlier app run left running. */
  adopt(sessions: AdoptedSession[]): void {
    for (const session of sessions) {
      if (this.running.has(session.sessionId)) continue;
      this.deps.log(`picked up ${session.sessionId}, still running`);
      this.track(session.sessionId, session);
    }
  }

  private track(sessionId: string, session: Omit<AdoptedSession, "sessionId">): void {
    const entry: Running = {
      sandboxId: session.sandboxId,
      venvBin: session.venvBin,
      runtime: session.runtime,
      folders: session.folders,
    };
    if (session.deadline !== null) {
      entry.lifetimeTimer = setTimeout(
        () => void this.stop(sessionId),
        Math.max(0, session.deadline - Date.now())
      );
    }
    this.running.set(sessionId, entry);
    void session.runtime.exited.then(async () => {
      if (entry.lifetimeTimer) clearTimeout(entry.lifetimeTimer);
      if (this.running.get(sessionId) === entry) this.running.delete(sessionId);
      this.wakeSlotWaiters();
      await this.deps.cleanUp(session.folders).catch(() => {});
      this.deps.log(`${sessionId} exited`);
      this.deps.onChange();
    });
    this.deps.onChange();
  }

  /** Stop one session's runtime and wait for it to exit. */
  async stop(sessionId: string): Promise<void> {
    const entry = this.running.get(sessionId);
    if (!entry) return;
    this.running.delete(sessionId);
    if (entry.lifetimeTimer) clearTimeout(entry.lifetimeTimer);
    entry.runtime.terminate();
    const killTimer = setTimeout(() => entry.runtime.kill(), STOP_GRACE_MS);
    await entry.runtime.exited;
    clearTimeout(killTimer);
    this.deps.onChange();
  }

  /**
   * The app is quitting: stop checking in but leave runtimes running; the next app run picks
   * them back up (`adopt`). Sessions keep working meanwhile: they talk to the control plane
   * directly.
   */
  async detach(): Promise<void> {
    this.enabled = false;
    this.wakeSlotWaiters();
    if (this.timer) clearTimeout(this.timer);
    await this.idle();
    for (const entry of this.running.values()) {
      if (entry.lifetimeTimer) clearTimeout(entry.lifetimeTimer);
    }
    this.running.clear();
  }

  /** Stop checking in and stop every runtime. */
  async shutdown(): Promise<void> {
    this.enabled = false;
    this.wakeSlotWaiters();
    if (this.timer) clearTimeout(this.timer);
    await this.idle();
    await Promise.all(this.sessionIds.map((id) => this.stop(id)));
  }
}
