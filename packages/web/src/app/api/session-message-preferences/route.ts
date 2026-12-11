import { settingsProxy } from "@/lib/settings-proxy";

export const { GET, PUT } = settingsProxy(
  () => "/session-message-preferences",
  "session message preferences"
);
