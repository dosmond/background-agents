import { z } from "zod";

/** Longest folder name a user may save, after trimming. */
export const MAX_SESSION_FOLDER_NAME_LENGTH = 64;
/** Most folders one user may keep, so the sidebar and its list query stay bounded. */
export const MAX_SESSION_FOLDERS_PER_USER = 100;

export const sessionFolderNameSchema = z
  .string()
  .trim()
  .min(1, { error: "Folder name must not be empty" })
  .max(MAX_SESSION_FOLDER_NAME_LENGTH, {
    error: `Folder name must be at most ${MAX_SESSION_FOLDER_NAME_LENGTH} characters`,
  });

/** Body of a folder create or rename. */
export const sessionFolderWriteSchema = z.strictObject({ name: sessionFolderNameSchema });
export type SessionFolderWrite = z.infer<typeof sessionFolderWriteSchema>;

/** Body that files a session into one of the viewer's folders, or `null` to unfile it. */
export const sessionFolderAssignmentWriteSchema = z.strictObject({
  folderId: z.string().min(1).nullable(),
});
export type SessionFolderAssignmentWrite = z.infer<typeof sessionFolderAssignmentWriteSchema>;

// Parsed from responses, so additive server fields must not fail an older client.
export const sessionFolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type SessionFolder = z.infer<typeof sessionFolderSchema>;

export const sessionFolderAssignmentSchema = z.object({
  sessionId: z.string(),
  folderId: z.string(),
});
export type SessionFolderAssignment = z.infer<typeof sessionFolderAssignmentSchema>;

/** The viewer's folders, by name, and where each visible filed session sits. */
export const sessionFoldersResponseSchema = z.object({
  folders: z.array(sessionFolderSchema),
  assignments: z.array(sessionFolderAssignmentSchema),
});
export type SessionFoldersResponse = z.infer<typeof sessionFoldersResponseSchema>;
