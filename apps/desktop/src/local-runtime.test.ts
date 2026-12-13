import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { sessionFolders } from "./local-protocol";
import {
  allocatePorts,
  findRunningSessions,
  listSessionFolders,
  prepareFolders,
  pruneRuntimes,
  removeSessionFolders,
  runtimeSourceStamp,
} from "./local-runtime";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function sessionWithPid(sessionsDir: string, id: string, pid: number) {
  const root = path.join(sessionsDir, id);
  await mkdir(path.join(root, "secrets"), { recursive: true });
  await mkdir(path.join(root, "home"), { recursive: true });
  await mkdir(path.join(root, "workspace"), { recursive: true });
  await writeFile(path.join(root, "runtime.pid"), String(pid));
  return root;
}

/** A process named like a runtime, as `ps` shows it; two commands, so sh stays the process. */
function fakeRuntimeProcess() {
  const child = spawn("/bin/sh", ["-c", "sleep 30; true", "sandbox_runtime.entrypoint"]);
  const exited = new Promise((resolve) => child.once("exit", resolve));
  return { child, exited };
}

describe("findRunningSessions", () => {
  it("picks up a recorded runtime that is still running, and leaves it running", async () => {
    const sessionsDir = await mkdtemp(path.join(os.tmpdir(), "oi-find-"));
    dirs.push(sessionsDir);
    const { child } = fakeRuntimeProcess();
    const root = await sessionWithPid(sessionsDir, "s1", child.pid!);
    await rm(path.join(root, "runtime.pid"));
    const record = { sandboxId: "sb1", venvBin: "/rt/abc/bin", deadline: null };
    await writeFile(path.join(root, "runtime.json"), JSON.stringify({ ...record, pid: child.pid }));

    const found = await findRunningSessions(sessionsDir, () => {});

    expect(found).toEqual([
      expect.objectContaining({ ...record, sessionId: "s1", pid: child.pid }),
    ]);
    expect(child.exitCode).toBeNull();
    expect(existsSync(path.join(root, "secrets"))).toBe(true);
    child.kill();
  });

  it("cleans up after a recorded runtime that has exited", async () => {
    const sessionsDir = await mkdtemp(path.join(os.tmpdir(), "oi-find-"));
    dirs.push(sessionsDir);
    const root = await sessionWithPid(sessionsDir, "s1", 1);
    await writeFile(
      path.join(root, "runtime.json"),
      JSON.stringify({ sandboxId: "sb1", venvBin: "/b", deadline: 1, pid: 999_999 })
    );

    expect(await findRunningSessions(sessionsDir, () => {})).toEqual([]);
    expect(existsSync(path.join(root, "runtime.json"))).toBe(false);
    expect(existsSync(path.join(root, "secrets"))).toBe(false);
    expect(existsSync(path.join(root, "workspace"))).toBe(true);
  });

  it("stops a runtime an older app version left running and removes its secrets", async () => {
    const sessionsDir = await mkdtemp(path.join(os.tmpdir(), "oi-reap-"));
    dirs.push(sessionsDir);
    const { child: orphan, exited } = fakeRuntimeProcess();
    const root = await sessionWithPid(sessionsDir, "s1", orphan.pid!);

    await findRunningSessions(sessionsDir, () => {});

    await expect(exited).resolves.toBeDefined();
    expect(existsSync(path.join(root, "secrets"))).toBe(false);
    expect(existsSync(path.join(root, "home"))).toBe(false);
    expect(existsSync(path.join(root, "workspace"))).toBe(true);
  });

  it("leaves alone a process that reused a recorded pid", async () => {
    const sessionsDir = await mkdtemp(path.join(os.tmpdir(), "oi-reap-"));
    dirs.push(sessionsDir);
    const bystander = spawn("/bin/sh", ["-c", "sleep 30"]);
    await sessionWithPid(sessionsDir, "s1", bystander.pid!);

    await findRunningSessions(sessionsDir, () => {});

    expect(bystander.exitCode).toBeNull();
    expect(bystander.signalCode).toBeNull();
    bystander.kill();
  });

  it("does nothing before any session has run", async () => {
    await expect(
      findRunningSessions(path.join(os.tmpdir(), "oi-missing-sessions-dir"), () => {})
    ).resolves.toEqual([]);
  });
});

describe("prepareFolders", () => {
  it("starts a new session empty, and keeps a returning one's checkout and state", async () => {
    const sessionsDir = await mkdtemp(path.join(os.tmpdir(), "oi-folders-"));
    dirs.push(sessionsDir);
    const folders = sessionFolders(sessionsDir, "s1");
    expect(await prepareFolders(folders)).toBe(false);

    await writeFile(path.join(folders.workspace, "change.txt"), "uncommitted");
    await writeFile(path.join(folders.state, "agent-session-id"), "abc");
    await writeFile(path.join(folders.secrets, "token"), "secret");

    expect(await prepareFolders(folders)).toBe(true);
    expect(existsSync(path.join(folders.workspace, "change.txt"))).toBe(true);
    expect(existsSync(path.join(folders.state, "agent-session-id"))).toBe(true);
    expect(existsSync(path.join(folders.secrets, "token"))).toBe(false);
  });
});

describe("closed sessions' folders", () => {
  it("lists each session folder and removes one with its checkout", async () => {
    const sessionsDir = await mkdtemp(path.join(os.tmpdir(), "oi-closed-"));
    dirs.push(sessionsDir);
    const kept = sessionFolders(sessionsDir, "kept");
    const closed = sessionFolders(sessionsDir, "closed");
    await prepareFolders(kept);
    await prepareFolders(closed);
    await writeFile(path.join(closed.workspace, "change.txt"), "work");
    await writeFile(path.join(sessionsDir, ".DS_Store"), "");

    expect((await listSessionFolders(sessionsDir)).sort()).toEqual(["closed", "kept"]);
    await removeSessionFolders(closed);
    expect(await listSessionFolders(sessionsDir)).toEqual(["kept"]);
  });

  it("lists nothing before any session has run", async () => {
    expect(await listSessionFolders(path.join(os.tmpdir(), "oi-no-such-dir"))).toEqual([]);
  });
});

describe("pruneRuntimes", () => {
  it("removes every runtime but the current one and those running sessions use", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "oi-runtimes-"));
    dirs.push(dir);
    for (const name of ["new", "inuse", "old", "bin"]) await mkdir(path.join(dir, name));
    await pruneRuntimes(dir, [path.join(dir, "new", "bin"), path.join(dir, "inuse", "bin")]);
    expect(existsSync(path.join(dir, "new"))).toBe(true);
    expect(existsSync(path.join(dir, "inuse"))).toBe(true);
    expect(existsSync(path.join(dir, "old"))).toBe(false);
    // The old single-runtime layout goes too.
    expect(existsSync(path.join(dir, "bin"))).toBe(false);
  });
});

describe("allocatePorts", () => {
  it("picks two different free ports", async () => {
    const ports = await allocatePorts();
    expect(ports.opencode).toBeGreaterThan(0);
    expect(ports.noopLlm).toBeGreaterThan(0);
    expect(ports.opencode).not.toBe(ports.noopLlm);
  });
});

describe("runtimeSourceStamp", () => {
  it("changes when the runtime's source changes, and only then", async () => {
    const source = await mkdtemp(path.join(os.tmpdir(), "oi-stamp-"));
    dirs.push(source);
    await mkdir(path.join(source, "src", "__pycache__"), { recursive: true });
    await writeFile(path.join(source, "pyproject.toml"), "[project]\n");
    await writeFile(path.join(source, "src", "a.py"), "x = 1\n");
    const first = await runtimeSourceStamp(source);

    await writeFile(path.join(source, "src", "__pycache__", "a.pyc"), "bytecode");
    expect(await runtimeSourceStamp(source)).toBe(first);

    await writeFile(path.join(source, "src", "a.py"), "x = 2\n");
    expect(await runtimeSourceStamp(source)).not.toBe(first);
  });
});
