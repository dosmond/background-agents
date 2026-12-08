import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_SESSION_FOLDERS_PER_USER } from "@open-inspect/shared/types/session-folders";
import { applyMigrations } from "../node/migrate";
import { createNodeSqlDatabase, type NodeSqlDatabase } from "../node/sqlite-database";
import { SessionFolderStore } from "./session-folders";

const OWNER = "folder-owner";
const OTHER = "folder-other";
const ALL_SESSIONS = { sql: "", params: [] };

let sqlite: DatabaseSync;
let db: NodeSqlDatabase;
let store: SessionFolderStore;

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  applyMigrations(
    sqlite,
    resolve(dirname(fileURLToPath(import.meta.url)), "../../../../terraform/d1/migrations")
  );
  db = createNodeSqlDatabase(sqlite);
  store = new SessionFolderStore(db);
  sqlite.exec(`
    INSERT INTO users (id, created_at, updated_at) VALUES ('${OWNER}', 1, 1), ('${OTHER}', 1, 1);
    INSERT INTO sessions (id, user_id, status, created_at, updated_at, root_session_id)
    VALUES ('session-a', '${OWNER}', 'completed', 1, 1, 'session-a'),
           ('session-b', '${OWNER}', 'completed', 1, 1, 'session-b');
  `);
});

afterEach(() => db.close());

async function create(name: string, userId = OWNER, folderId = `folder-${name}`) {
  return store.create({ userId, folderId, name, now: 100 });
}

describe("SessionFolderStore", () => {
  it("creates folders and lists them by name, isolated per user", async () => {
    await create("Zeta");
    await create("alpha");
    await create("Mine", OTHER);

    const listed = await store.list(OWNER, ALL_SESSIONS);
    expect(listed.folders.map((folder) => folder.name)).toEqual(["alpha", "Zeta"]);
    expect(listed.assignments).toEqual([]);
    expect((await store.list(OTHER, ALL_SESSIONS)).folders.map((f) => f.name)).toEqual(["Mine"]);
  });

  it("rejects case-insensitive duplicate names on create and rename", async () => {
    expect((await create("Bugs")).ok).toBe(true);
    expect(await create("bugs", OWNER, "folder-other-bugs")).toEqual({
      ok: false,
      reason: "duplicate_name",
    });
    // Another user's folders never collide.
    expect((await create("bugs", OTHER)).ok).toBe(true);

    await create("Features");
    expect(
      await store.rename({ userId: OWNER, folderId: "folder-Features", name: "BUGS", now: 200 })
    ).toEqual({ ok: false, reason: "duplicate_name" });
    // Renaming a folder to its own name in a new case is allowed.
    const renamed = await store.rename({
      userId: OWNER,
      folderId: "folder-Bugs",
      name: "BUGS",
      now: 200,
    });
    expect(renamed).toEqual({
      ok: true,
      folder: { id: "folder-Bugs", name: "BUGS", createdAt: 100, updatedAt: 200 },
    });
  });

  it("refuses to rename or delete another user's folder", async () => {
    await create("Theirs", OTHER);
    expect(
      await store.rename({ userId: OWNER, folderId: "folder-Theirs", name: "Mine", now: 1 })
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await store.delete(OWNER, "folder-Theirs")).toBeNull();
    expect(await store.get(OTHER, "folder-Theirs")).not.toBeNull();
  });

  it("caps the number of folders per user", async () => {
    for (let index = 0; index < MAX_SESSION_FOLDERS_PER_USER; index++) {
      expect((await create(`folder ${index}`)).ok).toBe(true);
    }
    expect(await create("one too many")).toEqual({ ok: false, reason: "limit_reached" });
  });

  it("files, moves, and unfiles sessions only into the user's own folders", async () => {
    await create("One");
    await create("Two");
    await create("Theirs", OTHER);

    expect(
      await store.assign({ userId: OWNER, sessionId: "session-a", folderId: "folder-One", now: 1 })
    ).toBe(true);
    expect(
      await store.assign({ userId: OWNER, sessionId: "session-a", folderId: "folder-Two", now: 2 })
    ).toBe(true);
    expect(
      await store.assign({
        userId: OWNER,
        sessionId: "session-b",
        folderId: "folder-Theirs",
        now: 3,
      })
    ).toBe(false);
    expect((await store.list(OWNER, ALL_SESSIONS)).assignments).toEqual([
      { sessionId: "session-a", folderId: "folder-Two" },
    ]);

    await store.unassign(OWNER, "session-a");
    expect((await store.list(OWNER, ALL_SESSIONS)).assignments).toEqual([]);
  });

  it("unfiles a deleted folder's sessions", async () => {
    await create("Doomed");
    await store.assign({
      userId: OWNER,
      sessionId: "session-a",
      folderId: "folder-Doomed",
      now: 1,
    });
    await store.assign({
      userId: OWNER,
      sessionId: "session-b",
      folderId: "folder-Doomed",
      now: 1,
    });

    expect(await store.delete(OWNER, "folder-Doomed")).toEqual({ unfiledCount: 2 });
    expect(await store.list(OWNER, ALL_SESSIONS)).toEqual({ folders: [], assignments: [] });
    expect(await store.delete(OWNER, "folder-Doomed")).toBeNull();
  });

  it("lists only filings of sessions that pass the visibility predicate", async () => {
    await create("Mixed");
    await store.assign({ userId: OWNER, sessionId: "session-a", folderId: "folder-Mixed", now: 1 });
    await store.assign({ userId: OWNER, sessionId: "session-b", folderId: "folder-Mixed", now: 1 });

    const listed = await store.list(OWNER, { sql: "sessions.id != ?", params: ["session-b"] });
    expect(listed.assignments).toEqual([{ sessionId: "session-a", folderId: "folder-Mixed" }]);
  });

  it("drops filings when their session is deleted", async () => {
    await create("Kept");
    await store.assign({ userId: OWNER, sessionId: "session-a", folderId: "folder-Kept", now: 1 });
    sqlite.exec("DELETE FROM sessions WHERE id = 'session-a'");
    expect((await store.list(OWNER, ALL_SESSIONS)).assignments).toEqual([]);
  });
});
