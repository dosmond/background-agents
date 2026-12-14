"""Mid-session secret refresh: the BASH_ENV hook, the refreshed secrets file and the tool."""

import json
import os
import shutil
import stat
import subprocess
from pathlib import Path
from unittest.mock import MagicMock

import httpx
import pytest

from sandbox_runtime.harness.tools import REFRESH_SECRETS_TOOL_NAME, build_tools
from sandbox_runtime.secret_refresh import (
    BASH_ENV_VAR,
    install_shell_hook,
    read_refreshed_secrets,
    refreshed_secrets_path,
    shell_hook_path,
    write_refreshed_secrets,
)
from tests.test_tools import _tools

BASH = shutil.which("bash")


# conftest's isolate_runtime_file_paths keeps the hook and the secrets file in each test's own
# folder and restores BASH_ENV afterwards.


def _bash(environ: dict[str, str], script: str, *, login: bool = False) -> str:
    assert BASH is not None
    flags = ["-lc"] if login else ["-c"]
    return subprocess.run(
        [BASH, *flags, script], env=environ, capture_output=True, text=True, check=True
    ).stdout


def test_install_shell_hook_drops_an_earlier_refresh_and_sets_bash_env() -> None:
    stale = refreshed_secrets_path()
    stale.parent.mkdir(parents=True)
    stale.write_text("export TOKEN=from-before-the-snapshot\n")
    environ: dict[str, str] = {}

    install_shell_hook(environ, MagicMock())

    assert environ[BASH_ENV_VAR] == str(shell_hook_path())
    assert not stale.exists()
    assert stat.S_IMODE(shell_hook_path().stat().st_mode) == 0o600


@pytest.mark.skipif(BASH is None, reason="needs bash")
def test_a_refresh_reaches_every_new_bash_and_overrides_the_launch_value() -> None:
    environ = {"PATH": "/usr/bin:/bin", "TOKEN": "launch", "KEEP": "launch"}
    install_shell_hook(environ, MagicMock())
    assert _bash(environ, 'printf %s "$TOKEN"') == "launch"

    value = "it's $HOME `id`\nsecond line"
    write_refreshed_secrets({"TOKEN": value, "ADDED": "new"}, environ)

    assert _bash(environ, 'printf %s "$TOKEN|$ADDED|$KEEP"') == f"{value}|new|launch"
    assert _bash(environ, 'printf %s "$TOKEN"', login=True) == value


@pytest.mark.skipif(BASH is None, reason="needs bash")
def test_a_secret_deleted_after_a_refresh_is_unset_by_the_next_one() -> None:
    environ = {"PATH": "/usr/bin:/bin", "TOKEN": "launch"}
    install_shell_hook(environ, MagicMock())
    write_refreshed_secrets({"TOKEN": "launch", "ADDED": "new"}, environ)

    outcome = write_refreshed_secrets({}, environ)

    assert outcome.removed == ["ADDED", "TOKEN"]
    assert _bash(environ, 'printf %s "${TOKEN-unset}|${ADDED-unset}"') == "unset|unset"
    # Still removed after another refresh that does not bring them back.
    write_refreshed_secrets({"OTHER": "x"}, environ)
    assert _bash(environ, 'printf %s "${TOKEN-unset}"') == "unset"


@pytest.mark.skipif(BASH is None, reason="needs bash")
def test_the_hook_keeps_an_existing_bash_env(tmp_path: Path) -> None:
    existing = tmp_path / "image-env.sh"
    existing.write_text("export FROM_IMAGE=yes\nexport TOKEN=image\n")
    environ = {"PATH": "/usr/bin:/bin", BASH_ENV_VAR: str(existing)}
    install_shell_hook(environ, MagicMock())
    write_refreshed_secrets({"TOKEN": "refreshed"}, environ)

    assert _bash(environ, 'printf %s "$FROM_IMAGE|$TOKEN"') == "yes|refreshed"


def test_write_reports_names_by_change_and_skips_reserved_names() -> None:
    environ = {"SAME": "1", "CHANGED": "old"}

    outcome = write_refreshed_secrets(
        {
            "SAME": "1",
            "CHANGED": "new",
            "ADDED": "a",
            "PATH": "/evil",
            "SANDBOX_AUTH_TOKEN": "forged",
            "OPENINSPECT_ANYTHING": "x",
            "not-a-name": "x",
        },
        environ,
    )

    assert outcome.added == ["ADDED"]
    assert outcome.updated == ["CHANGED"]
    assert outcome.unchanged == ["SAME"]
    assert outcome.skipped == ["OPENINSPECT_ANYTHING", "PATH", "SANDBOX_AUTH_TOKEN", "not-a-name"]
    exported, unset = read_refreshed_secrets(refreshed_secrets_path())
    assert exported == {"ADDED": "a", "CHANGED": "new", "SAME": "1"}
    assert unset == set()
    assert stat.S_IMODE(refreshed_secrets_path().stat().st_mode) == 0o600


@pytest.mark.asyncio
async def test_refresh_secrets_tool_writes_the_file_and_shows_names_only(tmp_path: Path) -> None:
    install_shell_hook(os.environ, MagicMock())
    tools, seen = _tools(
        tmp_path,
        lambda _r: httpx.Response(
            200,
            json={
                "secrets": {"STRIPE_KEY": "sk_live_secret_value"},
                "withheld": ["ANTHROPIC_BASE_URL"],
            },
        ),
    )

    result = await tools.refresh_secrets({})

    assert result.is_error is False
    request = seen[0]
    assert request.method == "POST"
    assert str(request.url) == "https://cp.example/sessions/s1/sandbox-secrets"
    assert request.headers["Authorization"] == "Bearer tok"
    assert "Added: STRIPE_KEY" in result.text
    assert "Not refreshed: ANTHROPIC_BASE_URL" in result.text
    assert "sk_live_secret_value" not in result.text
    exported, _ = read_refreshed_secrets(refreshed_secrets_path())
    assert exported == {"STRIPE_KEY": "sk_live_secret_value"}


@pytest.mark.asyncio
async def test_refresh_secrets_tool_refuses_without_the_shell_hook(tmp_path: Path) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={"secrets": {}}))

    result = await tools.refresh_secrets({})

    assert result.is_error is True
    assert "new session" in result.text
    assert seen == []


@pytest.mark.asyncio
async def test_refresh_secrets_tool_reports_control_plane_errors(tmp_path: Path) -> None:
    install_shell_hook(os.environ, MagicMock())
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(401, json={"error": "Unauthorized"}))

    result = await tools.refresh_secrets({})

    assert result.is_error is True
    assert "Unauthorized (HTTP 401)" in result.text
    assert not refreshed_secrets_path().exists()


def test_refresh_secrets_is_registered_for_every_session(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200), has_repository=False)
    definitions = {tool.name: tool for tool in build_tools(tools.client)}

    assert REFRESH_SECRETS_TOOL_NAME in definitions
    assert json.loads(json.dumps(definitions[REFRESH_SECRETS_TOOL_NAME].input_schema)) == {
        "type": "object",
        "properties": {},
    }
