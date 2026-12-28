/**
 * Signs links to a session's files, so a browser or a phone's download manager, which can send no
 * credentials, can fetch one. A link reaches one file and stops working when it expires.
 */

import { computeHmacHex, timingSafeEqual } from "@open-inspect/shared/auth";

/** Long enough to resume a large download over a slow connection. */
export const FILE_DOWNLOAD_LINK_TTL_MS = 6 * 60 * 60 * 1000;

export type FileDownload = {
  sessionId: string;
  artifactId: string;
  /** Epoch milliseconds. */
  expiresAt: number;
};

/** `secret` also encrypts tokens, so links are signed with a key derived for this purpose only. */
export async function signFileDownload(download: FileDownload, secret: string): Promise<string> {
  const key = await computeHmacHex("generated-file-download:v1", secret);
  return computeHmacHex(
    JSON.stringify([download.sessionId, download.artifactId, download.expiresAt]),
    key
  );
}

export async function verifyFileDownload(
  download: FileDownload,
  signature: string,
  secret: string,
  now: number
): Promise<boolean> {
  const authentic = timingSafeEqual(signature, await signFileDownload(download, secret));
  return authentic && download.expiresAt > now;
}
