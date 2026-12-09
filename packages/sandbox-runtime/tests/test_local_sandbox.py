"""The runtime on a person's computer: its folders, and the services it leaves off."""

from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from sandbox_runtime import paths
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
