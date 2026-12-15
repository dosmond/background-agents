import { describe, expect, it } from "vitest";
import { decryptToken, encryptToken } from "./tokens";

const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");

describe("token encryption", () => {
  it("round-trips a token", async () => {
    const stored = await encryptToken("access-sandbox-123", key);
    expect(stored).not.toContain("access-sandbox-123");
    expect(await decryptToken(stored, key)).toBe("access-sandbox-123");
  });

  it("produces a different ciphertext each time", async () => {
    expect(await encryptToken("same", key)).not.toBe(await encryptToken("same", key));
  });

  it("rejects a tampered ciphertext", async () => {
    const stored = await encryptToken("access-sandbox-123", key);
    const [iv, data] = stored.split(":") as [string, string];
    const bytes = Buffer.from(data, "base64");
    bytes[0] = bytes[0]! ^ 0xff;
    await expect(decryptToken(`${iv}:${bytes.toString("base64")}`, key)).rejects.toThrow();
  });

  it("rejects decryption under a different key", async () => {
    const other = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
    const stored = await encryptToken("access-sandbox-123", key);
    await expect(decryptToken(stored, other)).rejects.toThrow();
  });

  it("rejects a key that is not 32 bytes", async () => {
    const short = Buffer.from(new Uint8Array(16)).toString("base64");
    await expect(encryptToken("x", short)).rejects.toThrow("32 bytes");
  });

  it("rejects a malformed stored value", async () => {
    await expect(decryptToken("not-a-token", key)).rejects.toThrow("malformed");
  });
});
