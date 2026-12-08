import { settingsProxy } from "@/lib/settings-proxy";

export const { PUT } = settingsProxy<{ id: string }>(
  ({ id }) => `/sessions/${encodeURIComponent(id)}/folder`,
  "session folder",
  { PUT: "move session to folder" }
);
