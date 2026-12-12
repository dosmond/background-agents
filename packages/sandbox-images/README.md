# Sandbox images

One build-only package owns the platform dependencies of the Modal sandbox image (the default image
and the Docker-capable `modal-vm` variant). `packages/modal-infra` owns native creation, snapshots
and restores. The control plane does not consume build hashes or dependency inventories.

## Update dependencies

From the repository root, with Python 3.12+, uv 0.9.7, Node 24+, and npm installed:

```bash
# Edit toolchain.json, or sandbox-runtime/pyproject.toml for runtime dependencies.
# For changed runtime Python requirements, first run:
uv lock --project packages/sandbox-runtime
npm run sandbox:images -- lock
npm run sandbox:images -- lock --check
npm run sandbox:images -- plan
```

`toolchain.json` owns tool versions and archive checksums. `targets.json` owns the base image and
runtime user. `locks/` contains frozen npm closures and hash-checked Python tool exports. Runtime
requirements are exported from `sandbox-runtime/uv.lock` into the bundle's
`runtime-requirements.txt` when it is packed, so they are never committed. Runtime environments are
calculated directly from target configuration. Ordinary builds do not resolve new dependency
versions. To intentionally refresh distro packages, change `osRefresh`. Builds are not byte-for-byte
attestations.

Each image owns its launch paths: its own `/opt/openinspect/bin` heads the launch `PATH`, so a
substrate's preinstalled copy of a pinned tool cannot shadow the verified one. Infrastructure Python
is private and is not activated as the project virtualenv. Existing images retain their legacy
launch environment.

## Build

Native builds require Modal CLI credentials and the intended environment, and create billable
temporary sandboxes; they do not deploy the control plane.

```bash
npm run sandbox:images -- build --output /tmp/modal-image.json
# Output is {"reference":"<verified-native-reference>"}.
```

Verification is a build gate, not a separate CLI operation. There are no candidate record schemas,
release IDs, inventory digests, promotion commands, or release locks.

Every build verifies a fresh native restore before returning the reference. Checks include isolated
Python imports, exact pinned tool versions, plugin loading, writable user paths, SCM helpers,
OpenCode health, code-server, ttyd, Chromium screenshots, user-global pnpm execution, and the full
desktop WebSocket/RFB chain.

## Deployment and refresh

Terraform uses the shared build-input hash for change detection, and Modal passes the verified
native image ID to function deployment. For manual deployment, use the returned reference in the
Modal configuration; do not assume building alone redirects sessions. Roll back using a previous
known-good configuration and retained artifact.

The `filesystem` phase also runs `opencode models --refresh` for the runtime user, so sessions
without a prepared image still see models newer than the pinned OpenCode release. It is best-effort:
a failure leaves OpenCode's built-in catalog in use. Prepared repository and environment images
refresh the catalog on every build.

**Prepared repository images do not automatically refresh when the base toolchain changes.** Use the
existing repository/environment image-build workflow to rebuild them after dependency-only updates
when needed. Runtime version reporting, compatibility floors, and saved-session behavior are
unchanged. This package adds no database columns or callback fields.

## Build implementation and local validation

One conservative source hash covers installation and build/deployment tooling. Changes to broad
source roots may trigger extra builds; there is no separate installed-image hash or exact-content
attestation.

`pack` creates a fresh staging directory from explicitly allowed payload roots. It preserves file
modes and contained symlinks, rejects missing inputs, and never reuses another caller's directory.
No detailed file manifest or shared staging-cache reconciliation remains. Build from a stable
checkout. Staging directories under `.cache/sandbox-images` may be removed when no build is using
them.

```bash
uv run --frozen --project packages/sandbox-images --extra dev pytest packages/sandbox-images/tests
bundle=$(python3 packages/sandbox-images/cli.py pack)
docker build --platform linux/amd64 -f packages/sandbox-images/Dockerfile -t openinspect-image-contract "$bundle"
docker run --rm --platform linux/amd64 openinspect-image-contract
```

Chromium may trap under amd64 emulation on ARM Macs. Reference-container success does not replace
Modal-native verification.

See [design scope](../../docs/plans/sandbox-image-dependency-consolidation.md).
