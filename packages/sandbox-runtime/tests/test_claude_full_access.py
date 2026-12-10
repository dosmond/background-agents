"""A full-access local session: the agent runs as the person's own Claude Code.

The desktop app sets the person's home, PATH and ``claude`` for sessions it
runs with full access (apps/desktop/src/local-protocol.ts). The runtime keeps
its own files in the session's folders; only the child gets the person's
environment, signs in with its own login, and sees no platform credential.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from sandbox_runtime.harness.claude_env import (
    ClaudeAuthMode,
    ClaudeCredential,
    UserEnvironment,
    clean_child_env,
    harness_env,
    user_environment_from,
)
from tests.claude_fakes import FakeCredentialClient, Harness, Issued, _run


def _user(tmp_path: Path) -> UserEnvironment:
    claude = tmp_path / "home" / ".local" / "bin" / "claude"
    claude.parent.mkdir(parents=True)
    claude.write_text("#!/bin/sh\n")
    return UserEnvironment(
        home=tmp_path / "home",
        path="/home/bin:/usr/bin",
        claude_bin=claude,
        variables={"USER": "me"},
    )


class TestUserEnvironmentFrom:
    def test_only_a_local_session_with_full_access_gets_one(self, tmp_path: Path) -> None:
        claude = tmp_path / "claude"
        claude.write_text("")
        full = {
            "OPENINSPECT_LOCAL_SANDBOX": "true",
            "OPENINSPECT_LOCAL_FULL_ACCESS": "1",
            "OPENINSPECT_USER_HOME": "/Users/me",
            "OPENINSPECT_USER_PATH": "/Users/me/bin:/usr/bin",
            "OPENINSPECT_USER_CLAUDE_BIN": str(claude),
            "OPENINSPECT_USER_ENV": '{"USER": "me", "AWS_SECRET_ACCESS_KEY": "x", "LANG": 3}',
        }
        assert user_environment_from(full) == UserEnvironment(
            home=Path("/Users/me"),
            path="/Users/me/bin:/usr/bin",
            claude_bin=claude,
            variables={"USER": "me"},
        )
        # A cloud sandbox never takes the person's environment, whatever it is told.
        assert user_environment_from({**full, "OPENINSPECT_LOCAL_SANDBOX": "false"}) is None
        assert user_environment_from({**full, "OPENINSPECT_LOCAL_FULL_ACCESS": "0"}) is None
        assert user_environment_from({**full, "OPENINSPECT_USER_HOME": ""}) is None

    def test_a_missing_claude_falls_back_to_the_bundled_one(self) -> None:
        env = user_environment_from(
            {
                "OPENINSPECT_LOCAL_SANDBOX": "true",
                "OPENINSPECT_LOCAL_FULL_ACCESS": "1",
                "OPENINSPECT_USER_HOME": "/h",
                "OPENINSPECT_USER_PATH": "/p",
                "OPENINSPECT_USER_CLAUDE_BIN": "/nowhere/claude",
            }
        )
        assert env is not None and env.claude_bin is None


class TestChildEnvironment:
    def test_the_child_gets_the_persons_home_and_path_and_their_own_memory(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("OPENINSPECT_BIN_INSTALL_DIR", "/session/bin")
        env = harness_env(tmp_path / "claude", ClaudeCredential.user_login(), _user(tmp_path))
        assert env["HOME"] == str(tmp_path / "home")
        assert env["USER"] == "me"
        assert env["PATH"] == "/home/bin:/usr/bin:/session/bin"
        assert "CLAUDE_CONFIG_DIR" not in env
        assert "CLAUDE_CODE_DISABLE_AUTO_MEMORY" not in env

    def test_no_platform_credential_reaches_the_persons_claude(self) -> None:
        parent = {
            "ANTHROPIC_API_KEY": "sk-platform",
            "ANTHROPIC_BASE_URL": "https://gateway",
            "CLAUDE_CODE_OAUTH_TOKEN": "oat",
            "PATH": "/bin",
        }
        child = clean_child_env(parent, ClaudeAuthMode.USER_LOGIN, {})
        assert child == {"PATH": "/bin"}

    def test_an_isolated_session_is_unchanged(self, tmp_path: Path) -> None:
        env = harness_env(tmp_path / "claude", ClaudeCredential.oauth_token("t"))
        assert env["CLAUDE_CONFIG_DIR"] == str(tmp_path / "claude")
        assert env["CLAUDE_CODE_DISABLE_AUTO_MEMORY"] == "1"
        assert "HOME" not in env


class TestHarness:
    @pytest.mark.asyncio
    async def test_uses_the_persons_claude_and_login_without_asking_the_server(
        self, tmp_path: Path
    ) -> None:
        credential_client = FakeCredentialClient(Issued())
        user = _user(tmp_path)
        h = Harness(tmp_path, user=user, oauth_managed=True, credential_client=credential_client)
        await h.harness.open()
        assert h.harness.credential is not None
        assert h.harness.credential.mode is ClaudeAuthMode.USER_LOGIN
        assert credential_client.calls == 0
        assert h.harness.wrapper_path is not None
        assert repr(str(user.claude_bin)) in h.harness.wrapper_path.read_text()

    @pytest.mark.asyncio
    async def test_runs_every_tool_like_the_persons_own_terminal(self, tmp_path: Path) -> None:
        h = Harness(tmp_path, user=_user(tmp_path))
        await h.harness.open()
        await h.harness.create_session()
        await _run(h.harness)
        options = h.client.options
        assert options["permission_mode"] == "bypassPermissions"
        assert options["env"]["HOME"] == str(tmp_path / "home")

    @pytest.mark.asyncio
    async def test_resumes_from_the_persons_own_transcripts(self, tmp_path: Path) -> None:
        seen: list[Path] = []

        def exists(_id: str, _workdir: Path, root: Path) -> bool:
            seen.append(root)
            return True

        user = _user(tmp_path)
        h = Harness(tmp_path, user=user, transcript_exists=exists)
        await h.harness.open()
        assert await h.harness.resume_session("abc")
        assert seen == [user.home / ".claude"]
