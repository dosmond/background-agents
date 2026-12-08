import { TEST_MODELS } from "@open-inspect/shared/models";
import type { SessionFoldersResponse } from "@open-inspect/shared/types/session-folders";
import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { SessionFolderStore } from "../../src/db/session-folders";
import { SessionIndexStore } from "../../src/db/session-index";
import { cleanD1Tables } from "./cleanup";
import { serviceFetch, serviceFetchWithBindings } from "./helpers";

const BROWSER_USER_ID = "11111111111111111111111111111111";
const OTHER_USER_ID = "22222222222222222222222222222222";
const MEMBER_USER_ID = "33333333333333333333333333333333";
const BASE = "https://test.local";

async function createSession(
  sessionId: string,
  options: { visibility?: "workspace" | "private"; userId?: string } = {}
): Promise<void> {
  await new SessionIndexStore(env.DB).create({
    id: sessionId,
    userId: options.userId,
    ownerTeamId: null,
    visibility: "workspace",
    title: sessionId,
    repoOwner: "acme",
    repoName: "web",
    model: TEST_MODELS.default,
    reasoningEffort: null,
    baseBranch: "main",
    status: "completed",
    createdAt: 500,
    updatedAt: 1_000,
  });
  if (options.visibility === "private") {
    await env.DB.prepare("UPDATE sessions SET visibility = 'private' WHERE id = ?")
      .bind(sessionId)
      .run();
  }
}

async function createFolder(name: string): Promise<{ id: string; name: string }> {
  const response = await serviceFetch(`${BASE}/session-folders`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { folder: { id: string; name: string } }).folder;
}

async function listFolders(
  init?: Parameters<typeof serviceFetch>[1]
): Promise<SessionFoldersResponse> {
  const response = await serviceFetch(`${BASE}/session-folders`, init);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  return response.json();
}

function fileSession(sessionId: string, folderId: string | null) {
  return serviceFetch(`${BASE}/sessions/${encodeURIComponent(sessionId)}/folder`, {
    method: "PUT",
    body: JSON.stringify({ folderId }),
  });
}

describe("session folders", () => {
  beforeEach(cleanD1Tables);

  it("starts empty", async () => {
    expect(await listFolders()).toEqual({ folders: [], assignments: [] });
  });

  it("creates, renames, and deletes folders for the authenticated user", async () => {
    const folder = await createFolder("  Backlog  ");
    expect(folder.name).toBe("Backlog");

    const rename = await serviceFetch(`${BASE}/session-folders/${folder.id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: "Roadmap" }),
    });
    expect(rename.status).toBe(200);
    expect(((await rename.json()) as { folder: { name: string } }).folder.name).toBe("Roadmap");

    const row = await env.DB.prepare("SELECT user_id, name FROM session_folders WHERE id = ?")
      .bind(folder.id)
      .first();
    expect(row).toEqual({ user_id: BROWSER_USER_ID, name: "Roadmap" });

    const remove = await serviceFetch(`${BASE}/session-folders/${folder.id}`, {
      method: "DELETE",
    });
    expect(remove.status).toBe(200);
    expect(await remove.json()).toEqual({ folderId: folder.id, unfiledCount: 0 });
    expect((await listFolders()).folders).toEqual([]);

    const missing = await serviceFetch(`${BASE}/session-folders/${folder.id}`, {
      method: "DELETE",
    });
    expect(missing.status).toBe(404);
  });

  it("validates folder names", async () => {
    await createFolder("Bugs");
    const duplicate = await serviceFetch(`${BASE}/session-folders`, {
      method: "POST",
      body: JSON.stringify({ name: "BUGS" }),
    });
    expect(duplicate.status).toBe(409);

    for (const body of [{ name: "   " }, { name: "x".repeat(65) }, {}, { name: "ok", extra: 1 }]) {
      const response = await serviceFetch(`${BASE}/session-folders`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }
  });

  it("files, moves, and unfiles a session", async () => {
    await createSession("session-1");
    const first = await createFolder("First");
    const second = await createFolder("Second");

    expect((await fileSession("session-1", first.id)).status).toBe(200);
    expect((await listFolders()).assignments).toEqual([
      { sessionId: "session-1", folderId: first.id },
    ]);

    expect((await fileSession("session-1", second.id)).status).toBe(200);
    expect((await listFolders()).assignments).toEqual([
      { sessionId: "session-1", folderId: second.id },
    ]);

    const deleted = await serviceFetch(`${BASE}/session-folders/${second.id}`, {
      method: "DELETE",
    });
    expect(await deleted.json()).toEqual({ folderId: second.id, unfiledCount: 1 });
    expect((await listFolders()).assignments).toEqual([]);

    expect((await fileSession("session-1", first.id)).status).toBe(200);
    const unfile = await fileSession("session-1", null);
    expect(unfile.status).toBe(200);
    expect(await unfile.json()).toEqual({ sessionId: "session-1", folderId: null });
    expect((await listFolders()).assignments).toEqual([]);
  });

  it("refuses unknown sessions and folders the user does not own", async () => {
    await createSession("session-1");
    await env.DB.prepare(
      `INSERT INTO users (id, display_name, created_at, updated_at) VALUES (?, 'Other', 1, 1)`
    )
      .bind(OTHER_USER_ID)
      .run();
    const theirs = await new SessionFolderStore(env.DB).create({
      userId: OTHER_USER_ID,
      folderId: "their-folder",
      name: "Theirs",
      now: 1,
    });
    expect(theirs.ok).toBe(true);

    expect((await fileSession("session-1", "their-folder")).status).toBe(404);
    expect((await fileSession("missing-session", null)).status).toBe(404);

    const rename = await serviceFetch(`${BASE}/session-folders/their-folder`, {
      method: "PATCH",
      body: JSON.stringify({ name: "Mine now" }),
    });
    expect(rename.status).toBe(404);
    const remove = await serviceFetch(`${BASE}/session-folders/their-folder`, {
      method: "DELETE",
    });
    expect(remove.status).toBe(404);
    expect((await listFolders()).folders).toEqual([]);
  });

  it("refuses to file a private session the user cannot read when teams are enforced", async () => {
    const member = { as: { userId: MEMBER_USER_ID, role: "member" as const } };
    await env.DB.prepare(
      `INSERT INTO users (id, display_name, created_at, updated_at) VALUES (?, 'Other', 1, 1)`
    )
      .bind(OTHER_USER_ID)
      .run();
    await createSession("private-session", { visibility: "private", userId: OTHER_USER_ID });
    const created = await serviceFetch(`${BASE}/session-folders`, {
      ...member,
      method: "POST",
      body: JSON.stringify({ name: "Snooping" }),
    });
    expect(created.status).toBe(201);
    const { folder } = (await created.json()) as { folder: { id: string } };

    const url = `${BASE}/sessions/private-session/folder`;
    const response = await serviceFetchWithBindings({ TEAMS_ENFORCEMENT: "on" }, url, {
      ...member,
      method: "PUT",
      body: JSON.stringify({ folderId: folder.id }),
    });
    expect(response.status).toBe(404);
    expect(await listFolders(member)).toMatchObject({ assignments: [] });
  });

  it("hides filings of sessions the user can no longer read", async () => {
    await env.DB.prepare(
      `INSERT INTO users (id, display_name, created_at, updated_at) VALUES (?, 'Other', 1, 1)`
    )
      .bind(OTHER_USER_ID)
      .run();
    await createSession("shared-session", { userId: OTHER_USER_ID });
    const folder = await createFolder("Shared");
    expect((await fileSession("shared-session", folder.id)).status).toBe(200);

    await env.DB.prepare("UPDATE sessions SET visibility = 'private' WHERE id = ?")
      .bind("shared-session")
      .run();
    expect((await listFolders()).assignments).toEqual([]);
  });

  it("requires a canonical user principal", async () => {
    const response = await serviceFetch(`${BASE}/session-folders`, {
      service: "slack-bot",
      actor: "slack:U123",
    });
    expect(response.status).toBe(403);
  });
});
