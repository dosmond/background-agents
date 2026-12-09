import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { allocatePorts, reapAbandonedSessions, runtimeSourceStamp } from "./local-runtime";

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

describe("reapAbandonedSessions", () => {
  it("stops a runtime a crashed app left running and removes its secrets", async () => {
    const sessionsDir = await mkdtemp(path.join(os.tmpdir(), "oi-reap-"));
    dirs.push(sessionsDir);
    // Named like a runtime, as `ps` shows it.
    // Two commands, so sh stays the process instead of exec-ing sleep.
    const orphan = spawn("/bin/sh", ["-c", "sleep 30; true", "sandbox_runtime.entrypoint"]);
    const exited = new Promise((resolve) => orphan.once("exit", resolve));
    const root = await sessionWithPid(sessionsDir, "s1", orphan.pid!);

    await reapAbandonedSessions(sessionsDir, () => {});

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

    await reapAbandonedSessions(sessionsDir, () => {});

    expect(bystander.exitCode).toBeNull();
    expect(bystander.signalCode).toBeNull();
    bystander.kill();
  });

  it("does nothing before any session has run", async () => {
    await expect(
      reapAbandonedSessions(path.join(os.tmpdir(), "oi-missing-sessions-dir"), () => {})
    ).resolves.toBeUndefined();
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
