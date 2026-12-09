import { describe, expect, it } from "vitest";
import { redirectSystemPath } from "./native-intent";

describe("redirectSystemPath", () => {
  const callback = "openinspect:///auth/callback?code=abc&state=xyz";

  it("stays on the current screen when the sign-in redirect arrives", () => {
    expect(redirectSystemPath({ path: callback, initial: false })).toBeNull();
    expect(redirectSystemPath({ path: "/auth/callback?code=abc", initial: false })).toBeNull();
  });

  it("opens the root when the redirect starts the app", () => {
    expect(redirectSystemPath({ path: callback, initial: true })).toBe("/");
  });

  it("passes other links through", () => {
    expect(redirectSystemPath({ path: "openinspect://sessions/1", initial: false })).toBe(
      "openinspect://sessions/1"
    );
  });
});
