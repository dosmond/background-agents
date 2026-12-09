"""Filesystem locations, which differ when the runtime runs on a person's computer.

In a sandbox image the runtime lives at /app/sandbox_runtime and works in /workspace. On a
person's computer (the control plane's "local" sandbox backend, started by the desktop app) it
must stay inside the folders the desktop app gives each session: nothing under /usr/local or
/opt, and nothing in the person's own home. The desktop app sets OPENINSPECT_LOCAL_SANDBOX and
the directories below before starting the runtime; image sandboxes set none of them, so their
paths are unchanged.
"""

from __future__ import annotations

import os
from pathlib import Path

LOCAL_SANDBOX_ENV_VAR = "OPENINSPECT_LOCAL_SANDBOX"
WORKSPACE_DIR_ENV_VAR = "OPENINSPECT_WORKSPACE_DIR"
SECRETS_DIR_ENV_VAR = "OPENINSPECT_SECRETS_DIR"
# Cross-boot runtime state; on a person's computer it also holds what images keep in /tmp.
STATE_DIR_ENV_VAR = "OPENINSPECT_STATE_DIR"
OPENCODE_PORT_ENV_VAR = "OPENINSPECT_OPENCODE_PORT"
NOOP_LLM_PORT_ENV_VAR = "OPENINSPECT_NOOP_LLM_PORT"

IMAGE_WORKSPACE_DIR = Path("/workspace")
IMAGE_PACKAGE_DIR = Path("/app/sandbox_runtime")
PACKAGE_DIR = Path(__file__).resolve().parent


def is_local_sandbox() -> bool:
    """Whether this runtime runs on a person's computer rather than in a sandbox image."""
    return os.environ.get(LOCAL_SANDBOX_ENV_VAR) == "true"


def workspace_root() -> Path:
    """Where repositories are checked out: /workspace, or the session's folder locally."""
    if is_local_sandbox():
        configured = os.environ.get(WORKSPACE_DIR_ENV_VAR)
        if not configured:
            raise RuntimeError(f"{WORKSPACE_DIR_ENV_VAR} is required for a local sandbox")
        return Path(configured)
    return IMAGE_WORKSPACE_DIR


def local_secrets_dir() -> Path | None:
    """A private directory the desktop app removes when the session ends, or None in an image."""
    if not is_local_sandbox():
        return None
    configured = os.environ.get(SECRETS_DIR_ENV_VAR)
    return Path(configured) if configured else None


def scratch_dir() -> Path:
    """Where the runtime's own handoff files go: /tmp in an image, the session's state folder
    locally, since /tmp on a computer is shared by every session and every account."""
    if is_local_sandbox():
        configured = os.environ.get(STATE_DIR_ENV_VAR)
        if not configured:
            raise RuntimeError(f"{STATE_DIR_ENV_VAR} is required for a local sandbox")
        return Path(configured)
    return Path("/tmp")


def service_port(env_var: str, default: int) -> int:
    """A port for a service of this runtime. An image has the machine to itself; on a person's
    computer the desktop app picks a free port per session, so sessions don't collide."""
    if is_local_sandbox():
        configured = os.environ.get(env_var)
        if configured:
            return int(configured)
    return default


def service_bind_host() -> str:
    """Where agent services listen: every interface in an image (its provider routes to them),
    only this machine on a person's computer."""
    return "127.0.0.1" if is_local_sandbox() else "0.0.0.0"


def bundled_path(name: str) -> Path:
    """A file shipped with the runtime package (skills, plugins, bin, ...)."""
    return (PACKAGE_DIR if is_local_sandbox() else IMAGE_PACKAGE_DIR) / name
