const IV_BYTES = 12;
const KEY_BYTES = 32;

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// The return type is inferred: `CryptoKey` is not a global type under Node.
async function importKey(keyBase64: string) {
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = fromBase64(keyBase64);
  } catch {
    throw new Error("The token encryption key is not valid base64");
  }
  if (raw.byteLength !== KEY_BYTES) {
    throw new Error(`The token encryption key must decode to ${KEY_BYTES} bytes`);
  }
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/**
 * Encrypts a Plaid access token with AES-256-GCM under a fresh random IV. The stored form is
 * `base64(iv):base64(ciphertext)`.
 */
export async function encryptToken(plain: string, keyBase64: string): Promise<string> {
  const key = await importKey(keyBase64);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain)
  );
  return `${toBase64(iv)}:${toBase64(new Uint8Array(ciphertext))}`;
}

/** Reverses {@link encryptToken}. Throws if the value was altered or the key is wrong. */
export async function decryptToken(stored: string, keyBase64: string): Promise<string> {
  const key = await importKey(keyBase64);
  const [ivPart, dataPart, ...rest] = stored.split(":");
  if (!ivPart || !dataPart || rest.length > 0) throw new Error("Stored token is malformed");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(ivPart) },
    key,
    fromBase64(dataPart)
  );
  return new TextDecoder().decode(plain);
}
