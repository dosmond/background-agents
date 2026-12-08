import { describe, expect, it } from "vitest";
import type { SessionInboxSession } from "@open-inspect/shared/types/session-inbox";
import { arrangeSessionsInFolders } from "./session-folders";

function session(id: string, updatedAt: number): SessionInboxSession {
  return { id, updatedAt, createdAt: 1 } as SessionInboxSession;
}

const folder = (id: string, name: string) => ({ id, name, createdAt: 1, updatedAt: 1 });

describe("arrangeSessionsInFolders", () => {
  it("moves filed sessions out of in-progress and recent into their folder, newest first", () => {
    const result = arrangeSessionsInFolders({
      folders: [folder("f1", "Backlog"), folder("f2", "Empty")],
      assignments: [
        { sessionId: "running", folderId: "f1" },
        { sessionId: "old", folderId: "f1" },
      ],
      needsAttention: [],
      inProgress: [session("running", 10), session("loose-running", 9)],
      finished: [session("old", 20), session("loose-old", 5)],
    });

    expect(
      result.folderGroups.map((group) => [group.folder.id, group.sessions.map((s) => s.id)])
    ).toEqual([
      ["f1", ["old", "running"]],
      ["f2", []],
    ]);
    expect(result.inProgress.map((s) => s.id)).toEqual(["loose-running"]);
    expect(result.finished.map((s) => s.id)).toEqual(["loose-old"]);
    expect(result.folderIdBySessionId.get("running")).toBe("f1");
  });

  it("files a session needing attention without hiding it from needs attention", () => {
    const attention = session("attention", 1);
    const result = arrangeSessionsInFolders({
      folders: [folder("f1", "Backlog")],
      assignments: [{ sessionId: "attention", folderId: "f1" }],
      needsAttention: [attention],
      inProgress: [],
      finished: [],
    });

    expect(result.folderGroups[0]?.sessions).toEqual([attention]);
  });

  it("ignores filings that point at a folder the viewer no longer has", () => {
    const result = arrangeSessionsInFolders({
      folders: [],
      assignments: [{ sessionId: "s1", folderId: "deleted" }],
      needsAttention: [],
      inProgress: [],
      finished: [session("s1", 1)],
    });

    expect(result.finished.map((s) => s.id)).toEqual(["s1"]);
    expect(result.folderIdBySessionId.size).toBe(0);
  });
});
