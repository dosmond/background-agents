import { settingsProxy } from "@/lib/settings-proxy";

export const { PATCH, DELETE } = settingsProxy<{ folderId: string }>(
  ({ folderId }) => `/session-folders/${encodeURIComponent(folderId)}`,
  "session folder"
);
