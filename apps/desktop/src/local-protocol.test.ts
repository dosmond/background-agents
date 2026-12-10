import { describe, expect, it } from "vitest";

import {
  fullAccessEnvironment,
  parseLoginShellOutput,
  userVariables,
  isOwnBootstrapUrl,
  isSafeControlPlaneUrl,
  lifetimeMs,
  parseCheckIn,
  parseSessionEnvironment,
  runtimeEnvironment,
  sessionFolders,
} from "./local-protocol";

const CONTROL_PLANE = "https://cp.example.com";

describe("parseCheckIn", () => {
  it("keeps well-formed launches and stops, and drops the rest", () => {
    expect(
      parseCheckIn({
        commands: [
          {
            kind: "launch",
            id: "c1",
            sessionId: "s1",
            sandboxId: "x1",
            bootstrapUrl: `${CONTROL_PLANE}/sessions/s1/sandbox-bootstrap`,
            bootstrapToken: "t1",
          },
          { kind: "stop", id: "c2", sessionId: "s1", sandboxId: "x1" },
          { kind: "launch", id: "c3", sessionId: "s2", sandboxId: "x2" },
          { kind: "reboot", id: "c4", sessionId: "s3", sandboxId: "x3" },
          null,
        ],
      }).map((command) => command.id)
    ).toEqual(["c1", "c2"]);
    expect(parseCheckIn({})).toEqual([]);
    expect(parseCheckIn("nope")).toEqual([]);
  });
});

describe("isOwnBootstrapUrl", () => {
  it("accepts only the deployment's redemption endpoint for that session", () => {
    const own = `${CONTROL_PLANE}/sessions/s1/sandbox-bootstrap`;
    expect(isOwnBootstrapUrl(own, CONTROL_PLANE, "s1")).toBe(true);
    expect(isOwnBootstrapUrl(own, CONTROL_PLANE, "s2")).toBe(false);
    expect(
      isOwnBootstrapUrl("https://evil.example/sessions/s1/sandbox-bootstrap", CONTROL_PLANE, "s1")
    ).toBe(false);
    expect(isOwnBootstrapUrl(`${own}?next=x`, CONTROL_PLANE, "s1")).toBe(false);
    expect(
      isOwnBootstrapUrl(
        "http://cp.example.com/sessions/s1/sandbox-bootstrap",
        "http://cp.example.com",
        "s1"
      )
    ).toBe(false);
    expect(
      isOwnBootstrapUrl(
        "http://127.0.0.1:8787/sessions/s1/sandbox-bootstrap",
        "http://127.0.0.1:8787",
        "s1"
      )
    ).toBe(true);
    expect(isOwnBootstrapUrl("not a url", CONTROL_PLANE, "s1")).toBe(false);
  });
});

describe("parseSessionEnvironment", () => {
  it("accepts only a sandbox id with string variables", () => {
    expect(parseSessionEnvironment({ sandboxId: "x1", env: { A: "1" } })).toEqual({
      sandboxId: "x1",
      env: { A: "1" },
    });
    expect(parseSessionEnvironment({ sandboxId: "x1", env: { A: 1 } })).toBeNull();
    expect(parseSessionEnvironment({ env: {} })).toBeNull();
    expect(parseSessionEnvironment({ sandboxId: "x1", env: ["A"] })).toBeNull();
  });
});

describe("lifetimeMs", () => {
  it("reads a positive lifetime in seconds", () => {
    expect(lifetimeMs({ SANDBOX_TIMEOUT_SECONDS: "3600" })).toBe(3_600_000);
    expect(lifetimeMs({ SANDBOX_TIMEOUT_SECONDS: "0" })).toBeNull();
    expect(lifetimeMs({})).toBeNull();
  });
});

describe("runtimeEnvironment", () => {
  it("keeps the session's variables and points every location at the session's folders", () => {
    const folders = sessionFolders("/data/sessions", "s1");
    const env = runtimeEnvironment(
      { CONTROL_PLANE_URL: CONTROL_PLANE, HOME: "/root", PATH: "/usr/bin" },
      folders,
      "/data/venv/bin",
      { opencode: 51000, noopLlm: 51001 }
    );

    expect(env.CONTROL_PLANE_URL).toBe(CONTROL_PLANE);
    expect(env.OPENINSPECT_LOCAL_SANDBOX).toBe("true");
    expect(env.OPENINSPECT_WORKSPACE_DIR).toBe("/data/sessions/s1/workspace");
    expect(env.HOME).toBe("/data/sessions/s1/home");
    expect(env.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(env.OPENINSPECT_OPENCODE_PORT).toBe("51000");
    expect(env.OPENINSPECT_NOOP_LLM_PORT).toBe("51001");
    expect(env.PATH.split(":").slice(0, 2)).toEqual(["/data/sessions/s1/bin", "/data/venv/bin"]);
    for (const key of [
      "OPENINSPECT_SECRETS_DIR",
      "OI_SCM_CRED_CACHE_DIR",
      "OPENINSPECT_STATE_DIR",
    ]) {
      expect(env[key].startsWith("/data/sessions/s1/")).toBe(true);
    }
  });

  it("keeps a session's folders inside the sessions directory", () => {
    expect(sessionFolders("/data/sessions", "../../etc").root).toBe("/data/sessions/______etc");
  });
});

describe("isSafeControlPlaneUrl", () => {
  it("sends the token only over https, or to this machine", () => {
    expect(isSafeControlPlaneUrl("https://cp.example.com")).toBe(true);
    expect(isSafeControlPlaneUrl("http://127.0.0.1:8787")).toBe(true);
    expect(isSafeControlPlaneUrl("http://localhost:8787")).toBe(true);
    expect(isSafeControlPlaneUrl("http://cp.example.com")).toBe(false);
    expect(isSafeControlPlaneUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeControlPlaneUrl("nonsense")).toBe(false);
  });
});

describe("parseLoginShellOutput", () => {
  it("reads the PATH and claude after whatever the shell's startup printed", () => {
    const output = "Welcome!\n__DANSTACK_ENV__\n/a/bin:/usr/bin\n/a/bin/claude\n";
    expect(parseLoginShellOutput(output)).toEqual({
      path: "/a/bin:/usr/bin",
      claudeBin: "/a/bin/claude",
    });
  });

  it("reports no claude when the shell can't find one, and nothing without the marker", () => {
    expect(parseLoginShellOutput("__DANSTACK_ENV__\n/usr/bin\n\n")).toEqual({
      path: "/usr/bin",
      claudeBin: null,
    });
    expect(parseLoginShellOutput("claude: aliased to something\n")).toBeNull();
  });
});

describe("fullAccessEnvironment", () => {
  it("passes the person's home, PATH and claude, and leaves claude out when there is none", () => {
    expect(
      fullAccessEnvironment({ home: "/h", path: "/p", claudeBin: null, variables: {} })
    ).toEqual({
      OPENINSPECT_LOCAL_FULL_ACCESS: "1",
      OPENINSPECT_USER_HOME: "/h",
      OPENINSPECT_USER_PATH: "/p",
      OPENINSPECT_USER_ENV: "{}",
    });
  });

  it("passes only the identity variables tools need, never anything else of the app's", () => {
    expect(
      userVariables({
        USER: "me",
        TMPDIR: "/var/t",
        AWS_SECRET_ACCESS_KEY: "x",
        PATH: "/bin",
        LANG: "",
      })
    ).toEqual({ USER: "me", TMPDIR: "/var/t" });
  });
});
