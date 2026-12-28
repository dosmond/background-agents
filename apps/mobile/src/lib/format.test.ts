import { describe, expect, it } from "vitest";

import { parseUnifiedDiff } from "./diff";
import { effortLabel, formatFileSize, modelDisplayName, relativeTime } from "./format";

describe("effortLabel", () => {
  it("names each effort as the web app does", () => {
    expect(effortLabel("medium")).toBe("Medium");
    expect(effortLabel("xhigh")).toBe("XHigh");
  });
});

describe("formatFileSize", () => {
  it("reads sizes at a glance, as the web app does", () => {
    expect(
      [999, 1000, 4.2 * 1024 ** 2, 250 * 1024 ** 2, 2 * 1024 ** 3].map(formatFileSize)
    ).toEqual(["999 B", "1 KB", "4.2 MB", "250 MB", "2 GB"]);
  });
});

describe("modelDisplayName", () => {
  it("turns catalog ids into readable names", () => {
    expect(modelDisplayName("anthropic/claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelDisplayName("anthropic/claude-sonnet-5")).toBe("Claude Sonnet 5");
    expect(modelDisplayName("anthropic/claude-haiku-4-5")).toBe("Claude Haiku 4.5");
    expect(modelDisplayName("openai/gpt-5.5")).toBe("GPT 5.5");
    expect(modelDisplayName(undefined)).toBe("Default model");
  });
});

describe("relativeTime", () => {
  const now = Date.UTC(2026, 11, 8, 12);
  it("uses compact units", () => {
    expect(relativeTime(now - 10_000, now)).toBe("just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5m");
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("3h");
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe("2d");
  });
});

describe("parseUnifiedDiff", () => {
  it("numbers lines on both sides from the hunk header", () => {
    const lines = parseUnifiedDiff(
      [
        "--- a/x.ts",
        "+++ b/x.ts",
        "@@ -10,3 +10,3 @@ fn",
        " keep",
        "-old",
        "+new",
        " tail",
        "",
      ].join("\n")
    );
    expect(lines).toEqual([
      { kind: "meta", text: "--- a/x.ts" },
      { kind: "meta", text: "+++ b/x.ts" },
      { kind: "hunk", text: "@@ -10,3 +10,3 @@ fn" },
      { kind: "context", text: "keep", oldNumber: 10, newNumber: 10 },
      { kind: "remove", text: "old", oldNumber: 11, newNumber: null },
      { kind: "add", text: "new", oldNumber: null, newNumber: 11 },
      { kind: "context", text: "tail", oldNumber: 12, newNumber: 12 },
    ]);
  });
});
