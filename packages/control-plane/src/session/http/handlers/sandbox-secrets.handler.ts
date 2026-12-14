import type { Logger } from "../../../logger";
import type { RefreshableUserSecrets } from "../../../sandbox/managed-provider-env";

/**
 * Serves the running sandbox the session's current user secrets, for the agent's
 * `refresh-secrets` tool. They are resolved now, exactly as a new sandbox would receive them, so
 * a secret added or changed in settings reaches the session without restarting it. Model provider
 * credentials are never served: the harness reads those once, at launch.
 */
export class SandboxSecretsHandler {
  constructor(
    private readonly getRefreshableSecrets: () => Promise<RefreshableUserSecrets | null>
  ) {}

  async refresh(log: Logger): Promise<Response> {
    const result = await this.getRefreshableSecrets();
    if (!result) {
      return Response.json({ error: "No session" }, { status: 404 });
    }
    log.info("sandbox.secrets_refreshed", {
      event: "sandbox.secrets_refreshed",
      secret_count: Object.keys(result.secrets).length,
      withheld_count: result.withheld.length,
    });
    return Response.json(result, { status: 200, headers: { "Cache-Control": "no-store" } });
  }
}
