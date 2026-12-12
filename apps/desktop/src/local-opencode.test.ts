import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import { installOpenCode, matchesIntegrity, openCodePackage } from "./local-opencode";

const run = promisify(execFile);
const integrityOf = (body: Uint8Array) =>
  `sha512-${createHash("sha512").update(body).digest("base64")}`;

describe("openCodePackage", () => {
  const lock = {
    packages: {
      "node_modules/@opencode/cli-darwin-arm64": {
        resolved:
          "https://registry.npmjs.org/@opencode/cli-darwin-arm64/-/cli-darwin-arm64-2.2.5.tgz",
        integrity: "sha512-abc",
      },
    },
  };

  it("reads the macOS build for this architecture", () => {
    expect(openCodePackage(lock, "arm64")).toEqual({
      url: "https://registry.npmjs.org/@opencode/cli-darwin-arm64/-/cli-darwin-arm64-2.2.5.tgz",
      integrity: "sha512-abc",
    });
  });

  it("has nothing for a missing build or a malformed lock", () => {
    expect(openCodePackage(lock, "x64")).toBeNull();
    expect(openCodePackage(null, "arm64")).toBeNull();
    const insecure = {
      packages: {
        "node_modules/@opencode/cli-darwin-arm64": {
          resolved: "http://x/y.tgz",
          integrity: "sha512-abc",
        },
      },
    };
    expect(openCodePackage(insecure, "arm64")).toBeNull();
  });

  it("finds the build in the real tools lock", async () => {
    const real = JSON.parse(
      await readFile(
        path.join(__dirname, "../../../packages/sandbox-images/locks/tools/package-lock.json"),
        "utf8"
      )
    );
    expect(openCodePackage(real, "arm64")?.integrity).toMatch(/^sha512-/);
  });
});

describe("installOpenCode", () => {
  let dir: string;
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function tarball(): Promise<Uint8Array> {
    const src = path.join(dir, "src");
    await mkdir(path.join(src, "package", "bin"), { recursive: true });
    await writeFile(path.join(src, "package", "bin", "opencode"), "#!/bin/sh\necho 2.2.5\n");
    await run("/usr/bin/tar", ["-czf", path.join(dir, "pkg.tgz"), "-C", src, "package"]);
    return new Uint8Array(await readFile(path.join(dir, "pkg.tgz")));
  }

  it("installs a verified download as an executable", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "oc-"));
    const body = await tarball();
    const bin = path.join(dir, "bin");
    await mkdir(bin);
    const fetchFn = (async () => new Response(body)) as unknown as typeof fetch;
    await installOpenCode(
      { url: "https://example.com/oc.tgz", integrity: integrityOf(body) },
      bin,
      fetchFn
    );
    const { stdout } = await run(path.join(bin, "opencode"));
    expect(stdout.trim()).toBe("2.2.5");
    expect((await stat(path.join(bin, "opencode"))).mode & 0o111).toBeTruthy();
  });

  it("refuses a download that does not match its checksum", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "oc-"));
    const body = await tarball();
    const fetchFn = (async () => new Response(body)) as unknown as typeof fetch;
    await expect(
      installOpenCode(
        { url: "https://example.com/oc.tgz", integrity: "sha512-wrong" },
        dir,
        fetchFn
      )
    ).rejects.toThrow("checksum");
    expect(matchesIntegrity(body, integrityOf(body))).toBe(true);
  });
});
