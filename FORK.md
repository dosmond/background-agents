# Fork notes (Danstack)

This repository started as a fork of `ColeMurray/background-agents` (`upstream`). It no longer syncs
from upstream: it is Danstack's monorepo for internal apps (see
[Internal apps](AGENTS.md#internal-apps)), so changes need not be kept small for merging. The notes
below record what the fork changed and how it is configured.

The pre-2026-12-07 fork state (28 commits on top of upstream `c0a98431`) is preserved on branch
`fork-features/pre-upstream-sync-2026-12-07` and tag `fork-pre-upstream-sync-2026-12-07`.

## Ported features

| Feature                                                                                              | Branch / commit              |
| ---------------------------------------------------------------------------------------------------- | ---------------------------- |
| Sidebar session folders (per-user; menu-based moves, no drag-drop)                                   | `port/session-folders`       |
| GitHub bot responds on plain issues                                                                  | `port/github-issue-comments` |
| Named color theme palettes (Settings → Appearance; stored in browser)                                | `port/theme-palettes`        |
| AI-generated session titles (Claude Haiku via the Anthropic provider key; falls back to prompt text) | `port/ai-auto-title`         |

## Replaced by upstream features (no fork code)

- Per-repo MCP config → upstream MCP servers with repo scopes (Settings → MCP servers).
- Session rename, archive button, git diff panel, browser recording → built into upstream.
- Slash-command prompts → upstream skills (`/` autocomplete in the composer).
- Terraform/Vercel tweaks → upstream `scripts/cloudflare-deploy`.

## Vercel web deploys from CI

`.github/workflows/deploy-web.yml` is modified from upstream: it runs `vercel deploy --prod` (build
on Vercel) instead of `vercel pull` + `vercel build` + `vercel deploy --prebuilt`, because
`vercel pull` redacts Sensitive env vars in CI (same fix as ozreal `7d65fa2`). Required GitHub
configuration (upstream's names):

```bash
gh secret set VERCEL_API_TOKEN        # Vercel access token scoped to the team
gh variable set VERCEL_TEAM_ID --body "team_..."
gh variable set VERCEL_PROJECT_ID --body "prj_..."
```

## Branding

Branding is configuration, not code. Set these GitHub Actions repository variables (or the same keys
in `scripts/cloudflare-deploy/deploy.env` for local deploys):

```bash
gh variable set APP_NAME --body "Danstack AI"
gh variable set APP_ICON_URL --body "/branding/danstack.svg"
```

The icon lives at `packages/web/public/branding/danstack.svg`.

## Doppler in sandboxes

The fork used to bake the Doppler CLI into the Modal image. Upstream's generic mechanisms cover
this:

1. Add `DOPPLER_TOKEN` as a global (or repository) secret in Settings → Secrets. Secrets are
   injected as environment variables, and the Doppler CLI reads `DOPPLER_TOKEN` directly, so no
   `doppler configure` step is needed.
2. In each target repository that needs Doppler, install the CLI from `.openinspect/setup.sh` (runs
   on fresh boots and prebuilt image builds; the install is captured in snapshots/images):

   ```bash
   # .openinspect/setup.sh
   #!/bin/bash
   set -euo pipefail
   if ! command -v doppler >/dev/null 2>&1; then
     mkdir -p "$HOME/.local/bin"
     curl -Ls --tlsv1.2 --proto '=https' --retry 3 https://cli.doppler.com/install.sh \
       | sh -s -- --install-path "$HOME/.local/bin" --no-package-manager
   fi
   ```

   Then run commands with `"$HOME/.local/bin/doppler" run -- <cmd>` (or add `$HOME/.local/bin` to
   `PATH` in the command). Do not write the token to disk in `setup.sh`: image builds may not have
   runtime secrets, and the filesystem is snapshotted.

## D1 migrations — production repair (done 2026-12-08)

**Status:** completed on `open-inspect-danstack-background` on 2026-12-08. Production had only
`0001`–`0007` plus the four fork migrations; none of upstream `0008`+ had ever run. The fork tables
were dropped and the fork's `0008`–`0011` records deleted, leaving upstream's `0007` schema with
secrets and sessions intact. The next deploy applies upstream `0008`–`0114` and `0115`. A full
pre-repair export is in
`.git/fork-patches-2026-12-07/d1-backup-open-inspect-danstack-background-2026-12-08.sql`.

Background, kept for reference:

The old fork added `0008_create_repo_mcp_config`, `0009_create_repo_context_documents`,
`0010_create_user_preferences`, and `0011_create_session_folders`, which share numeric prefixes with
upstream migrations `0008_create_user_scm_tokens`, `0009_create_repo_images`,
`0010_add_image_build_enabled`, and `0011_add_branch_to_sessions`. `scripts/d1-migrate.sh` tracks
migrations by numeric prefix only, so in each colliding pair whichever file ran first was recorded
and the other was **silently skipped**. Before deploying upstream:

```bash
npx wrangler d1 execute <db> --remote --command "SELECT version, name FROM _schema_migrations ORDER BY version"
```

For each of versions 0008–0011 whose recorded `name` is the fork file, apply the upstream file of
that number manually (`wrangler d1 execute <db> --remote --file terraform/d1/migrations/<file>`)
after confirming its objects don't already exist. **Then, before migration
`0115_create_session_folders` runs**, drop the old fork tables. `0115` uses a plain
`CREATE TABLE session_folders` with a different schema and will fail if the old table exists. Old
folder data was per-repo and is not migrated; export it first if you want to recreate folders by
hand:

```sql
DROP TABLE IF EXISTS session_folder_assignments;
DROP TABLE IF EXISTS session_folders;
-- No longer used by any code:
DROP TABLE IF EXISTS repo_mcp_config;
DROP TABLE IF EXISTS repo_context_decision_edges;
DROP TABLE IF EXISTS repo_context_decisions;
DROP TABLE IF EXISTS repo_context_documents;
DROP TABLE IF EXISTS user_preferences;
```
