"""The runtime on a person's computer: its folders, and the services it leaves off."""

import os
import shlex
import subprocess
import sys
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from sandbox_runtime import paths
from sandbox_runtime.constants import BIN_INSTALL_DIR_ENV_VAR
from sandbox_runtime.repository_sync import _credential_shim
from tests.runtime_helpers import make_supervisor


@pytest.fixture
def local(monkeypatch, tmp_path):
    monkeypatch.setenv(paths.LOCAL_SANDBOX_ENV_VAR, "true")
    monkeypatch.setenv(paths.WORKSPACE_DIR_ENV_VAR, str(tmp_path / "workspace"))
    monkeypatch.setenv(paths.SECRETS_DIR_ENV_VAR, str(tmp_path / "secrets"))
    return tmp_path


def test_image_sandboxes_keep_their_paths(monkeypatch):
    monkeypatch.delenv(paths.LOCAL_SANDBOX_ENV_VAR, raising=False)

    assert paths.workspace_root() == Path("/workspace")
    assert paths.bundled_path("skills") == Path("/app/sandbox_runtime/skills")
    assert paths.local_secrets_dir() is None


def test_local_sandboxes_use_the_session_folders(local):
    assert paths.workspace_root() == local / "workspace"
    assert paths.local_secrets_dir() == local / "secrets"
    assert paths.bundled_path("skills") == paths.PACKAGE_DIR / "skills"
    assert paths.bundled_path("skills").is_dir()


def test_a_local_sandbox_needs_its_workspace(monkeypatch):
    monkeypatch.setenv(paths.LOCAL_SANDBOX_ENV_VAR, "true")
    monkeypatch.delenv(paths.WORKSPACE_DIR_ENV_VAR, raising=False)

    with pytest.raises(RuntimeError, match=paths.WORKSPACE_DIR_ENV_VAR):
        paths.workspace_root()


def _supervisor():
    supervisor = make_supervisor(
        {
            "SANDBOX_ID": "test-sandbox",
            "CONTROL_PLANE_URL": "",
            "REPO_OWNER": "acme",
            "REPO_NAME": "app",
        }
    )
    supervisor.code_server.start = AsyncMock()
    supervisor.web_terminal.start = AsyncMock()
    return supervisor


async def test_a_local_sandbox_serves_no_editor_or_terminal(local):
    supervisor = _supervisor()

    await supervisor._start_editor_and_terminal(local)

    supervisor.code_server.start.assert_not_awaited()
    supervisor.web_terminal.start.assert_not_awaited()


async def test_an_image_sandbox_serves_its_editor_and_terminal(monkeypatch, tmp_path):
    monkeypatch.delenv(paths.LOCAL_SANDBOX_ENV_VAR, raising=False)
    supervisor = _supervisor()

    await supervisor._start_editor_and_terminal(tmp_path)

    supervisor.code_server.start.assert_awaited_once_with(tmp_path)
    supervisor.web_terminal.start.assert_awaited_once_with(tmp_path)


def test_image_sandboxes_install_the_credential_shim_as_before(monkeypatch):
    monkeypatch.delenv(paths.LOCAL_SANDBOX_ENV_VAR, raising=False)

    path, body = _credential_shim()

    assert path == Path("/usr/local/bin/oi-git-credentials")
    assert body == (
        "#!/bin/sh\nexec /opt/openinspect/python/bin/python"
        ' -m sandbox_runtime.credentials.git_credential_helper "$@"\n'
    )


def test_local_sandboxes_keep_the_credential_shim_in_the_session(local, monkeypatch):
    monkeypatch.setenv(BIN_INSTALL_DIR_ENV_VAR, str(local / "bin"))

    path, body = _credential_shim()

    assert path == local / "bin" / "oi-git-credentials"
    assert shlex.quote(sys.executable) in body


async def test_local_sessions_ignore_the_computers_own_git_credential_helpers(local, monkeypatch):
    # A Mac's git ships a system config naming the login Keychain as a credential helper.
    system_config = local / "system-gitconfig"
    system_config.write_text("[credential]\n\thelper = osxkeychain\n")
    monkeypatch.setenv("GIT_CONFIG_SYSTEM", str(system_config))
    monkeypatch.setenv("HOME", str(local / "home"))
    (local / "home").mkdir()
    # A Mac's app data lives under "Application Support": the path has a space.
    bin_dir = local / "Application Support" / "bin"
    monkeypatch.setenv(BIN_INSTALL_DIR_ENV_VAR, str(bin_dir))
    bin_dir.mkdir(parents=True)
    supervisor = _supervisor()
    synchronizer = supervisor.repository_boot.synchronizer
    synchronizer._install_gh_wrapper = lambda: None

    await synchronizer.ensure_credentials_configured()

    helpers = subprocess.run(
        ["git", "config", "--get-all", "credential.helper"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.splitlines()
    # The empty entry resets the list, so only the session's own helper is consulted.
    shim = bin_dir / "oi-git-credentials"
    assert helpers == ["osxkeychain", "", shlex.quote(str(shim))]
    # git runs the quoted path as one command, space and all.
    fill = subprocess.run(
        ["git", "credential", "fill"],
        input="protocol=https\nhost=example.invalid\npath=a/b.git\n\n",
        capture_output=True,
        text=True,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
    )
    assert "No such file or directory" not in fill.stderr


def test_image_sandboxes_keep_their_handoff_files_and_ports(monkeypatch):
    monkeypatch.delenv(paths.LOCAL_SANDBOX_ENV_VAR, raising=False)
    monkeypatch.setenv(paths.OPENCODE_PORT_ENV_VAR, "5000")

    assert paths.scratch_dir() == Path("/tmp")
    assert paths.service_port(paths.OPENCODE_PORT_ENV_VAR, 4096) == 4096
    assert paths.service_bind_host() == "0.0.0.0"


def test_local_sandboxes_keep_handoff_files_private_and_listen_only_locally(local, monkeypatch):
    monkeypatch.setenv(paths.STATE_DIR_ENV_VAR, str(local / "state"))
    monkeypatch.setenv(paths.OPENCODE_PORT_ENV_VAR, "5000")

    assert paths.scratch_dir() == local / "state"
    assert paths.service_port(paths.OPENCODE_PORT_ENV_VAR, 4096) == 5000
    assert paths.service_port(paths.NOOP_LLM_PORT_ENV_VAR, 4097) == 4097
    assert paths.service_bind_host() == "127.0.0.1"
