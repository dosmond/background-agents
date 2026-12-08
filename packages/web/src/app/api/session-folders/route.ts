import { settingsProxy } from "@/lib/settings-proxy";

export const { GET, POST } = settingsProxy(() => "/session-folders", "session folders", {
  POST: "create session folder",
});
