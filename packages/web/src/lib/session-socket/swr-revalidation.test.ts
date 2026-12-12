import { describe, expect, it } from "vitest";
import type { ServerMessage } from "@open-inspect/shared/types/server-messages";
import { swrKeysToRevalidate } from "./swr-revalidation";

describe("swrKeysToRevalidate", () => {
  it("reloads the canvas when the session says it changed", () => {
    expect(swrKeysToRevalidate({ type: "canvas_changed" }, "session-1")).toEqual([
      "/api/sessions/session-1/canvas",
    ]);
  });

  it("reloads the changes when the diff state changed", () => {
    expect(
      swrKeysToRevalidate({ type: "diff_state_changed" } as ServerMessage, "session-1")
    ).toEqual(["/api/sessions/session-1/diff"]);
  });

  it("catches up on the canvas and the changes after a reconnect", () => {
    const keys = swrKeysToRevalidate({ type: "subscribed" } as ServerMessage, "session-1");

    expect(keys).toContain("/api/sessions/session-1/canvas");
    expect(keys).toContain("/api/sessions/session-1/diff");
  });
});
