"""Runs one Budget run with the Claude Agent SDK on the owner's subscription.

A run is an advisor turn or a run of one of Budget's own agents, such as the categoriser. The
control plane starts one by spawning this runner with the run's path and a bearer token that
opens that run only. The runner fetches everything else from the routes below that path, the
model and the Claude token included, so the token is never part of a Modal call's inputs.

The agent gets no built-in tools: no shell, no files, no web. Its only tools are Budget's
ledger tools, served from an in-process MCP server whose handlers call back to the control
plane. Settings files, other MCP servers and permission prompts are all switched off, and a
hook denies any tool call outside the Budget server in case anything slips through.
"""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final, Protocol, cast

import httpx

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Mapping

TOOL_SERVER_NAME: Final = "budget"
TOOL_PREFIX: Final = f"mcp__{TOOL_SERVER_NAME}__"

# Stops well inside Budget's own deadlines for a run (ADVISOR_TURN_DEADLINE_MS,
# AGENT_RUN_DEADLINE_MS) so the runner, not the deadline sweep, reports the timeout.
TURN_TIME_LIMIT_SECONDS: Final = 8 * 60
# Model round-trips the agent may take in one turn.
MAX_AGENT_TURNS: Final = 30
HTTP_TIMEOUT_SECONDS: Final = 30.0
# Tool results the model sees are cut to this many characters.
MAX_TOOL_RESULT_CHARS: Final = 60_000

# Anthropic credentials the Claude child must never see: only the owner's subscription token.
API_KEY_VARIABLES: Final = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL")


class TurnClosed(Exception):
    """Budget no longer accepts this turn's token: it finished, timed out or never existed."""


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict[str, Any]


@dataclass(frozen=True)
class TurnContext:
    model: str
    system_prompt: str
    prompt: str
    tools: tuple[ToolSpec, ...]
    claude_token: str


@dataclass(frozen=True)
class AgentResult:
    """What the agent finished with: its final message, or why it has none."""

    answer: str | None
    error_code: str | None = None


class TurnApi:
    """Budget's runner routes for one run, below its path (``/budget/advisor/turns/<id>`` or
    ``/budget/agent-runs/<id>``)."""

    def __init__(self, client: httpx.AsyncClient, run_path: str) -> None:
        self._client = client
        self._base = run_path

    async def context(self) -> TurnContext | None:
        """The turn's context, or None when Budget has already closed the turn."""
        response = await self._client.get(f"{self._base}/context")
        if response.status_code in (401, 409):
            return None
        response.raise_for_status()
        body = response.json()
        return TurnContext(
            model=body["model"],
            system_prompt=body["systemPrompt"],
            prompt=body["prompt"],
            tools=tuple(
                ToolSpec(tool["name"], tool["description"], tool["inputSchema"])
                for tool in body["tools"]
            ),
            claude_token=body["claudeToken"],
        )

    async def call_tool(self, name: str, arguments: Mapping[str, Any]) -> tuple[str, bool]:
        """A tool's result as text for the model, and whether it is an error."""
        response = await self._client.post(f"{self._base}/tools/{name}", json=dict(arguments))
        if response.status_code == 401:
            raise TurnClosed()
        if response.status_code >= 400:
            return f"The {name} tool failed (HTTP {response.status_code}).", True
        body = response.json()
        if "toolError" in body:
            return str(body["toolError"]), True
        text = json.dumps(body.get("result"), separators=(",", ":"))
        return text[:MAX_TOOL_RESULT_CHARS], False

    async def finish(self, result: AgentResult) -> None:
        payload = (
            {"answer": result.answer}
            if result.answer is not None
            else {"errorCode": result.error_code or "agent_failed"}
        )
        response = await self._client.post(f"{self._base}/finish", json=payload)
        if response.status_code == 401:
            return
        response.raise_for_status()


class RunAgent(Protocol):
    def __call__(
        self, context: TurnContext, api: TurnApi, workdir: Path
    ) -> Awaitable[AgentResult]: ...


def _child_env(context: TurnContext, workdir: Path) -> dict[str, str]:
    """``ClaudeAgentOptions.env``: a throwaway home and config dir, and the one credential."""
    return {
        "HOME": str(workdir),
        "CLAUDE_CONFIG_DIR": str(workdir / ".claude"),
        "CLAUDE_CODE_OAUTH_TOKEN": context.claude_token,
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1",
        "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS": "1",
        "DISABLE_AUTOUPDATER": "1",
        "DISABLE_ERROR_REPORTING": "1",
        "DISABLE_TELEMETRY": "1",
        "CLAUDE_CODE_ENABLE_TELEMETRY": "0",
    }


async def deny_other_tools(
    input_data: Mapping[str, Any], _tool_use_id: str | None, _context: Any
) -> dict[str, Any]:
    """PreToolUse hook: only the Budget server's tools may run."""
    tool_name = str(input_data.get("tool_name", ""))
    if tool_name.startswith(TOOL_PREFIX):
        return {}
    return {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": "The advisor may use Budget's tools only.",
        }
    }


def build_options(context: TurnContext, api: TurnApi, workdir: Path) -> Any:
    """The Agent SDK options for a turn: Budget's tools and nothing else."""
    from claude_agent_sdk import ClaudeAgentOptions, HookMatcher, create_sdk_mcp_server, tool

    def sdk_tool(spec: ToolSpec) -> Any:
        async def handler(arguments: dict[str, Any]) -> dict[str, Any]:
            text, is_error = await api.call_tool(spec.name, arguments)
            return {"content": [{"type": "text", "text": text}], "is_error": is_error}

        return tool(spec.name, spec.description, spec.input_schema)(handler)

    server = create_sdk_mcp_server(
        name=TOOL_SERVER_NAME,
        version="1.0.0",
        tools=[sdk_tool(spec) for spec in context.tools],
    )
    return ClaudeAgentOptions(
        model=context.model,
        system_prompt=context.system_prompt,
        # No built-in tools at all: the CLI gets `--tools ""`.
        tools=[],
        allowed_tools=[f"{TOOL_PREFIX}{spec.name}" for spec in context.tools],
        mcp_servers={TOOL_SERVER_NAME: server},
        strict_mcp_config=True,
        setting_sources=[],
        # Anything not allowed above is refused without asking.
        permission_mode="dontAsk",
        hooks={"PreToolUse": [HookMatcher(matcher=None, hooks=[cast("Any", deny_other_tools)])]},
        max_turns=MAX_AGENT_TURNS,
        cwd=str(workdir),
        env=_child_env(context, workdir),
    )


async def run_agent(context: TurnContext, api: TurnApi, workdir: Path) -> AgentResult:
    """Runs the agent and returns its final message."""
    from claude_agent_sdk import ClaudeSDKClient, ResultMessage

    answer: AgentResult | None = None
    async with ClaudeSDKClient(options=build_options(context, api, workdir)) as client:
        await client.query(context.prompt)
        async for message in client.receive_response():
            if isinstance(message, ResultMessage):
                answer = _result_of(message)
    return answer or AgentResult(answer=None, error_code="no_answer")


def _result_of(message: Any) -> AgentResult:
    if message.subtype == "error_max_turns":
        return AgentResult(answer=None, error_code="too_many_steps")
    if message.is_error:
        return AgentResult(answer=None, error_code="agent_failed")
    text = (message.result or "").strip()
    return AgentResult(answer=text) if text else AgentResult(answer=None, error_code="no_answer")


def _scrub_api_keys(environ: dict[str, str] | os._Environ[str]) -> None:
    """The SDK merges this process's environment into the child's; keep API keys out of it."""
    for name in API_KEY_VARIABLES:
        environ.pop(name, None)


async def run_turn(
    *,
    api_base_url: str,
    run_path: str,
    turn_token: str,
    agent: RunAgent = run_agent,
    transport: httpx.AsyncBaseTransport | None = None,
    time_limit_seconds: float = TURN_TIME_LIMIT_SECONDS,
    log: Callable[[str, Mapping[str, Any]], None] | None = None,
) -> str:
    """Runs one turn or agent run end to end and returns how it ended (for logs)."""
    _scrub_api_keys(os.environ)
    emit = log or (lambda _event, _fields: None)
    async with httpx.AsyncClient(
        base_url=api_base_url,
        headers={"Authorization": f"Bearer {turn_token}"},
        timeout=HTTP_TIMEOUT_SECONDS,
        transport=transport,
    ) as client:
        api = TurnApi(client, run_path)
        context = await api.context()
        if context is None:
            emit("budget_advisor.turn_closed", {"run_path": run_path})
            return "closed"
        with tempfile.TemporaryDirectory(prefix="budget-advisor-") as directory:
            try:
                async with asyncio.timeout(time_limit_seconds):
                    result = await agent(context, api, Path(directory))
            except TimeoutError:
                result = AgentResult(answer=None, error_code="timed_out")
            except TurnClosed:
                emit("budget_advisor.turn_closed", {"run_path": run_path})
                return "closed"
            except Exception as error:
                emit(
                    "budget_advisor.agent_error",
                    {"run_path": run_path, "error_type": type(error).__name__},
                )
                result = AgentResult(answer=None, error_code="agent_failed")
        await api.finish(result)
        outcome = "answered" if result.answer is not None else (result.error_code or "failed")
        emit("budget_advisor.turn_finished", {"run_path": run_path, "outcome": outcome})
        return outcome
