import { settingsProxy } from "@/lib/settings-proxy";

export const { GET } = settingsProxy(() => "/model-provider-usage/anthropic", "Claude usage");
