import { afterEach, describe, expect, it, vi } from "vitest";
import { SELF, env } from "cloudflare:test";
import {
  GENERATED_FILE_MAX_COUNT_PER_SESSION,
  GENERATED_FILE_PART_BYTES,
} from "@open-inspect/shared/generated-files";
import {
  initNamedSession,
  queryDO,
  seedMessage,
  seedSandboxAuthHash,
  serviceFetch,
} from "./helpers";

const TOKEN = "sandbox-files-token";
let sessions = 0;

async function startSession({ processing = true } = {}) {
  sessions += 1;
  const sessionName = `files-${sessions}-${Date.now()}`;
  const { stub } = await initNamedSession(sessionName);
  await seedSandboxAuthHash(stub, { authToken: TOKEN, sandboxId: "sandbox-1" });
  if (processing) {
    const [participant] = await queryDO<{ id: string }>(stub, "SELECT id FROM participants");
    await seedMessage(stub, {
      id: "msg-1",
      authorId: participant.id,
      content: "Record the demo",
      source: "web",
      status: "processing",
      createdAt: Date.now() - 1_000,
      startedAt: Date.now() - 500,
    });
  }
  return { sessionName, stub };
}

function sandboxFetch(path: string, init: { method: string; body?: BodyInit }) {
  return SELF.fetch(`https://test.local${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
}

type Details = { filename: string; sizeBytes: number; caption?: string };
type Upload = { artifactId: string; uploadId: string; partBytes: number };
type Part = { partNumber: number; etag: string };

async function start(sessionName: string, details: Details): Promise<Upload> {
  const response = await sandboxFetch(`/sessions/${sessionName}/files`, {
    method: "POST",
    body: JSON.stringify(details),
  });
  expect(response.status).toBe(201);
  return response.json<Upload>();
}

async function sendParts(sessionName: string, upload: Upload, bytes: Uint8Array): Promise<Part[]> {
  const parts: Part[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += upload.partBytes) {
    const partNumber = offset / upload.partBytes + 1;
    const response = await sandboxFetch(
      `/sessions/${sessionName}/files/${upload.artifactId}/parts/${partNumber}?uploadId=${encodeURIComponent(upload.uploadId)}`,
      { method: "PUT", body: bytes.slice(offset, offset + upload.partBytes) }
    );
    expect(response.status).toBe(200);
    parts.push(await response.json<Part>());
  }
  return parts;
}

function complete(sessionName: string, upload: Upload, details: Details, parts: Part[]) {
  return sandboxFetch(`/sessions/${sessionName}/files/${upload.artifactId}/complete`, {
    method: "POST",
    body: JSON.stringify({ ...details, uploadId: upload.uploadId, parts }),
  });
}

async function uploadFile(sessionName: string, filename: string, bytes: Uint8Array) {
  const details = { filename, sizeBytes: bytes.byteLength };
  const upload = await start(sessionName, details);
  const parts = await sendParts(sessionName, upload, bytes);
  const response = await complete(sessionName, upload, details, parts);
  expect(response.status).toBe(201);
  return upload.artifactId;
}

async function downloadUrl(sessionName: string, artifactId: string): Promise<URL> {
  const response = await serviceFetch(
    `https://test.local/sessions/${sessionName}/files/${artifactId}`
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  const { url } = await response.json<{ url: string }>();
  const { pathname, search } = new URL(url);
  return new URL(pathname + search, "https://test.local");
}

describe("session file routes", () => {
  afterEach(() => vi.useRealTimers());

  it("uploads a file in parts and registers it on the active prompt", async () => {
    const { sessionName, stub } = await startSession();
    const bytes = new Uint8Array(GENERATED_FILE_PART_BYTES + 3).fill(7);
    bytes.set([1, 2, 3], GENERATED_FILE_PART_BYTES);
    const details = { filename: "demo.mp4", sizeBytes: bytes.byteLength, caption: "The demo" };

    const upload = await start(sessionName, details);
    const parts = await sendParts(sessionName, upload, bytes);
    expect(parts).toHaveLength(2);
    const response = await complete(sessionName, upload, details, parts);

    expect(response.status).toBe(201);
    const expected = {
      artifactId: upload.artifactId,
      filename: "demo.mp4",
      mimeType: "video/mp4",
      sizeBytes: bytes.byteLength,
    };
    expect(await response.json()).toEqual(expected);

    const objectKey = `sessions/${sessionName}/files/${upload.artifactId}`;
    expect((await env.MEDIA_BUCKET.head(objectKey))?.size).toBe(bytes.byteLength);
    const [artifact] = await queryDO<{ type: string; url: string; metadata: string }>(
      stub,
      "SELECT type, url, metadata FROM artifacts"
    );
    expect(artifact).toMatchObject({ type: "file", url: objectKey });
    expect(JSON.parse(artifact.metadata)).toEqual({
      filename: "demo.mp4",
      mimeType: "video/mp4",
      sizeBytes: bytes.byteLength,
      objectKey,
      caption: "The demo",
      messageId: "msg-1",
    });

    // The first response was lost, so the sandbox finishes the upload again.
    const repeated = await complete(sessionName, upload, details, parts);
    expect(repeated.status).toBe(201);
    expect(await repeated.json()).toEqual(expected);
    expect(await queryDO(stub, "SELECT id FROM events WHERE type = 'artifact'")).toHaveLength(1);

    const range = await SELF.fetch(await downloadUrl(sessionName, upload.artifactId), {
      headers: { Range: `bytes=${GENERATED_FILE_PART_BYTES}-` },
    });
    expect(range.status).toBe(206);
    expect(range.headers.get("Content-Range")).toBe(
      `bytes ${GENERATED_FILE_PART_BYTES}-${bytes.byteLength - 1}/${bytes.byteLength}`
    );
    expect(new Uint8Array(await range.arrayBuffer())).toEqual(Uint8Array.from([1, 2, 3]));
  });

  it("downloads from a signed link without credentials, as an attachment", async () => {
    const { sessionName } = await startSession();
    const bytes = new TextEncoder().encode("<script>alert(1)</script>");
    const artifactId = await uploadFile(sessionName, "page.html", bytes);

    const url = await downloadUrl(sessionName, artifactId);
    const response = await SELF.fetch(url);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain("attachment");
    expect(response.headers.get("Content-Disposition")).toContain("page.html");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Length")).toBe(String(bytes.byteLength));
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);

    const beyond = await SELF.fetch(url, { headers: { Range: "bytes=9999-" } });
    expect(beyond.status).toBe(416);
  });

  it("refuses a link that was changed or has none of its signature", async () => {
    const { sessionName } = await startSession();
    const artifactId = await uploadFile(sessionName, "a.txt", new Uint8Array([1]));
    const other = await uploadFile(sessionName, "b.txt", new Uint8Array([2]));

    const extended = await downloadUrl(sessionName, artifactId);
    extended.searchParams.set("expires", String(Number(extended.searchParams.get("expires")) + 1));
    const moved = await downloadUrl(sessionName, artifactId);
    moved.pathname = moved.pathname.replace(artifactId, other);
    const unsigned = await downloadUrl(sessionName, artifactId);
    unsigned.search = "";

    for (const url of [extended, moved, unsigned]) {
      const response = await SELF.fetch(url);
      expect(response.status).toBe(403);
      await response.body?.cancel();
    }
  });

  it("gives a link only to someone signed in, and only for a file", async () => {
    const { sessionName, stub } = await startSession();
    const artifactId = await uploadFile(sessionName, "a.txt", new Uint8Array([1]));
    const path = `https://test.local/sessions/${sessionName}/files/${artifactId}`;
    expect((await SELF.fetch(path)).status).toBe(401);

    await queryDO(stub, "UPDATE artifacts SET type = 'screenshot' WHERE id = ?", artifactId);
    expect((await serviceFetch(path)).status).toBe(404);
  });

  it("refuses uploads that are not from the session's sandbox", async () => {
    const { sessionName } = await startSession();
    const response = await SELF.fetch(`https://test.local/sessions/${sessionName}/files`, {
      method: "POST",
      headers: { Authorization: "Bearer someone-else" },
      body: JSON.stringify({ filename: "a.txt", sizeBytes: 1 }),
    });
    expect(response.status).toBe(401);
  });

  it("refuses a file that was not uploaded whole", async () => {
    const { sessionName, stub } = await startSession();
    const details = { filename: "a.bin", sizeBytes: 10 };
    const upload = await start(sessionName, details);
    const parts = await sendParts(sessionName, upload, new Uint8Array(4));

    const response = await complete(sessionName, upload, details, parts);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Uploaded 4 bytes, expected 10" });
    const objectKey = `sessions/${sessionName}/files/${upload.artifactId}`;
    expect(await env.MEDIA_BUCKET.head(objectKey)).toBeNull();
    expect(await queryDO(stub, "SELECT id FROM artifacts")).toHaveLength(0);
  });

  it("removes the stored file when no prompt is running to attach it to", async () => {
    const { sessionName } = await startSession({ processing: false });
    const details = { filename: "a.bin", sizeBytes: 4 };
    const upload = await start(sessionName, details);
    const parts = await sendParts(sessionName, upload, new Uint8Array(4));

    const response = await complete(sessionName, upload, details, parts);

    expect(response.status).toBe(409);
    const objectKey = `sessions/${sessionName}/files/${upload.artifactId}`;
    expect(await env.MEDIA_BUCKET.head(objectKey)).toBeNull();
  });

  it("aborts an upload", async () => {
    const { sessionName } = await startSession();
    const details = { filename: "a.bin", sizeBytes: 4 };
    const upload = await start(sessionName, details);
    const parts = await sendParts(sessionName, upload, new Uint8Array(4));
    const aborted = await sandboxFetch(
      `/sessions/${sessionName}/files/${upload.artifactId}?uploadId=${encodeURIComponent(upload.uploadId)}`,
      { method: "DELETE" }
    );
    expect(aborted.status).toBe(204);
    expect((await complete(sessionName, upload, details, parts)).status).toBe(502);
  });

  it("refuses bad names, empty files and a session that is full", async () => {
    const { sessionName, stub } = await startSession();
    const post = (body: Details) =>
      sandboxFetch(`/sessions/${sessionName}/files`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    expect((await post({ filename: "../a.txt", sizeBytes: 1 })).status).toBe(400);
    expect((await post({ filename: "a.txt", sizeBytes: 0 })).status).toBe(400);

    for (let index = 0; index < GENERATED_FILE_MAX_COUNT_PER_SESSION; index += 1) {
      await queryDO(
        stub,
        "INSERT INTO artifacts (id, type, url, metadata, created_at, updated_at) VALUES (?, 'file', 'x', '{}', 1, 1)",
        `seeded-${index}`
      );
    }
    expect((await post({ filename: "a.txt", sizeBytes: 1 })).status).toBe(429);
  });
});
