import { describe, expect, it } from "vitest";
import { signFileDownload, verifyFileDownload, type FileDownload } from "./file-download-signature";

const SECRET = "secret";
const download: FileDownload = { sessionId: "s1", artifactId: "f1", expiresAt: 1_000 };

describe("file download signature", () => {
  it("accepts a link until it expires", async () => {
    const signature = await signFileDownload(download, SECRET);
    expect(await verifyFileDownload(download, signature, SECRET, 999)).toBe(true);
    expect(await verifyFileDownload(download, signature, SECRET, 1_000)).toBe(false);
  });

  it.each([
    ["another session", { sessionId: "s2" }],
    ["another file", { artifactId: "f2" }],
    ["a later expiry", { expiresAt: 2_000 }],
  ])("refuses a signature used for %s", async (_name, change) => {
    const signature = await signFileDownload(download, SECRET);
    expect(await verifyFileDownload({ ...download, ...change }, signature, SECRET, 0)).toBe(false);
  });

  it("refuses a signature made with another secret", async () => {
    const signature = await signFileDownload(download, "other");
    expect(await verifyFileDownload(download, signature, SECRET, 0)).toBe(false);
  });
});
