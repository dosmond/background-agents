"""Budget advisor runner: the turn protocol, the agent's options and the start endpoint."""

from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING, Any, ClassVar
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import HTTPException

from src.budget_advisor import functions
from src.budget_advisor.runner import (
    AgentResult,
    TurnApi,
    TurnClosed,
    TurnContext,
    build_options,
    deny_other_tools,
    run_turn,
)

if TYPE_CHECKING:
    from pathlib import Path

BASE = "https://cp.example.com"
TOKEN = "turn-token"
CONTEXT = {
    "model": "claude-test",
    "systemPrompt": "You are the advisor.",
    "prompt": "Where did my money go?",
    "tools": [
        {
            "name": "get_spending",
            "description": "Spending in a date range.",
            "inputSchema": {"type": "object", "properties": {"from": {"type": "string"}}},
        },
        {
            "name": "suggest_follow_ups",
            "description": "Follow-up questions.",
            "inputSchema": {"type": "object", "properties": {}},
        },
    ],
    "claudeToken": "sk-ant-oat-test",
}


class FakeBudget:
    """Budget's runner routes for one turn."""

    def __init__(self, *, context_status: int = 200) -> None:
        self.context_status = context_status
        self.requests: list[httpx.Request] = []
        self.finished: list[dict[str, Any]] = []
        self.closed = False

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.headers.get("Authorization") != f"Bearer {TOKEN}" or self.closed:
            return httpx.Response(401, json={"error": "closed"})
        path = request.url.path
        if path == "/budget/advisor/turns/t1/context":
            if self.context_status != 200:
                return httpx.Response(self.context_status, json={"error": "no"})
            return httpx.Response(200, json=CONTEXT)
        if path == "/budget/advisor/turns/t1/tools/get_spending":
            body = json.loads(request.content)
            if body.get("from") == "bad":
                return httpx.Response(200, json={"toolError": "from must be a date"})
            return httpx.Response(200, json={"result": {"totalCents": 12345}})
        if path == "/budget/advisor/turns/t1/finish":
            self.finished.append(json.loads(request.content))
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(404, json={"error": "No such tool"})

    @property
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)


async def _run(budget: FakeBudget, agent: Any, **kwargs: Any) -> str:
    return await run_turn(
        api_base_url=BASE,
        run_path="/budget/advisor/turns/t1",
        turn_token=TOKEN,
        agent=agent,
        transport=budget.transport,
        **kwargs,
    )


async def test_runs_the_agent_with_the_turns_context_and_posts_its_answer():
    budget = FakeBudget()
    seen: dict[str, Any] = {}

    async def agent(context: TurnContext, api: TurnApi, workdir: Path) -> AgentResult:
        seen["context"] = context
        seen["workdir_exists"] = workdir.is_dir()
        seen["tool"] = await api.call_tool("get_spending", {"from": "2026-12-01"})
        return AgentResult(answer="You spent **$123**.")

    assert await _run(budget, agent) == "answered"
    assert seen["context"].model == "claude-test"
    assert seen["context"].claude_token == "sk-ant-oat-test"
    assert [tool.name for tool in seen["context"].tools] == ["get_spending", "suggest_follow_ups"]
    assert seen["workdir_exists"]
    assert seen["tool"] == ('{"totalCents":12345}', False)
    assert budget.finished == [{"answer": "You spent **$123**."}]


async def test_returns_a_tool_input_mistake_to_the_model_as_an_error():
    budget = FakeBudget()

    async def agent(context: TurnContext, api: TurnApi, workdir: Path) -> AgentResult:
        assert await api.call_tool("get_spending", {"from": "bad"}) == ("from must be a date", True)
        text, is_error = await api.call_tool("nope", {})
        assert is_error and "HTTP 404" in text
        return AgentResult(answer="Done")

    assert await _run(budget, agent) == "answered"


@pytest.mark.parametrize("status", [401, 409])
async def test_stops_without_running_when_budget_has_closed_the_turn(status: int):
    budget = FakeBudget(context_status=status)
    agent = AsyncMock()

    assert await _run(budget, agent) == "closed"
    agent.assert_not_awaited()
    assert budget.finished == []


async def test_reports_an_agent_failure_without_its_message():
    budget = FakeBudget()
    events: list[tuple[str, dict[str, Any]]] = []

    async def agent(context: TurnContext, api: TurnApi, workdir: Path) -> AgentResult:
        raise RuntimeError(f"token {context.claude_token} rejected")

    outcome = await _run(budget, agent, log=lambda event, fields: events.append((event, fields)))

    assert outcome == "agent_failed"
    assert budget.finished == [{"errorCode": "agent_failed"}]
    assert "sk-ant-oat-test" not in json.dumps(events)


async def test_reports_a_timeout():
    budget = FakeBudget()

    async def agent(context: TurnContext, api: TurnApi, workdir: Path) -> AgentResult:
        await asyncio.sleep(5)
        return AgentResult(answer="late")

    assert await _run(budget, agent, time_limit_seconds=0.01) == "timed_out"
    assert budget.finished == [{"errorCode": "timed_out"}]


async def test_stops_quietly_when_the_turn_closes_while_the_agent_works():
    budget = FakeBudget()

    async def agent(context: TurnContext, api: TurnApi, workdir: Path) -> AgentResult:
        budget.closed = True
        await api.call_tool("get_spending", {})
        raise AssertionError("unreachable")

    with pytest.raises(TurnClosed):
        await TurnApi(
            httpx.AsyncClient(
                base_url=BASE,
                headers={"Authorization": "Bearer other"},
                transport=budget.transport,
            ),
            "/budget/advisor/turns/t1",
        ).call_tool("get_spending", {})
    assert await _run(budget, agent) == "closed"
    assert budget.finished == []


async def test_keeps_anthropic_api_keys_out_of_the_childs_environment(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-api-platform")
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://gateway.example.com")
    budget = FakeBudget()
    seen: dict[str, Any] = {}

    async def agent(context: TurnContext, api: TurnApi, workdir: Path) -> AgentResult:
        import os

        seen["key"] = os.environ.get("ANTHROPIC_API_KEY")
        seen["base"] = os.environ.get("ANTHROPIC_BASE_URL")
        return AgentResult(answer="ok")

    await _run(budget, agent)
    assert seen == {"key": None, "base": None}


def _context() -> TurnContext:
    from src.budget_advisor.runner import ToolSpec

    return TurnContext(
        model="claude-test",
        system_prompt="You are the advisor.",
        prompt="Hi",
        tools=tuple(
            ToolSpec(tool["name"], tool["description"], tool["inputSchema"])
            for tool in CONTEXT["tools"]
        ),
        claude_token="sk-ant-oat-test",
    )


def test_gives_the_agent_budgets_tools_and_nothing_else(tmp_path: Path):
    api = TurnApi(httpx.AsyncClient(base_url=BASE), "/budget/advisor/turns/t1")
    options = build_options(_context(), api, tmp_path)

    assert options.tools == []
    assert options.allowed_tools == [
        "mcp__budget__get_spending",
        "mcp__budget__suggest_follow_ups",
    ]
    assert list(options.mcp_servers) == ["budget"]
    assert options.strict_mcp_config is True
    assert options.setting_sources == []
    assert options.permission_mode == "dontAsk"
    assert options.model == "claude-test"
    assert options.system_prompt == "You are the advisor."
    assert options.cwd == str(tmp_path)
    assert options.env["CLAUDE_CODE_OAUTH_TOKEN"] == "sk-ant-oat-test"
    assert options.env["HOME"] == str(tmp_path)
    assert "ANTHROPIC_API_KEY" not in options.env
    assert len(options.hooks["PreToolUse"]) == 1


@pytest.mark.parametrize(
    ("tool_name", "denied"),
    [
        ("mcp__budget__get_spending", False),
        ("Bash", True),
        ("WebFetch", True),
        ("Write", True),
        ("mcp__other__get_spending", True),
        ("mcp__budgeteer__x", True),
    ],
)
async def test_denies_every_tool_outside_budgets_server(tool_name: str, denied: bool):
    decision = await deny_other_tools({"tool_name": tool_name}, None, None)
    if denied:
        assert decision["hookSpecificOutput"]["permissionDecision"] == "deny"
    else:
        assert decision == {}


class TestStartEndpoint:
    REQUEST: ClassVar[dict[str, str]] = {
        "run_path": "/budget/agent-runs/r1",
        "turn_token": TOKEN,
        "api_base_url": BASE,
    }

    @pytest.fixture
    def spawn(self, monkeypatch):
        spawn = AsyncMock()
        monkeypatch.setattr(functions, "spawn_runner", spawn)
        monkeypatch.setattr(functions, "require_auth", lambda _authorization: None)
        monkeypatch.setenv("ALLOWED_CONTROL_PLANE_HOSTS", "cp.example.com")
        return spawn

    async def test_spawns_the_runner_for_an_allowed_host(self, spawn):
        assert await functions.start_turn(dict(self.REQUEST), "Bearer x") == {"success": True}
        spawn.assert_awaited_once_with(
            api_base_url=BASE, run_path="/budget/agent-runs/r1", turn_token=TOKEN
        )

    async def test_still_takes_an_advisor_turns_id(self, spawn):
        request = {"turn_id": "t1", "turn_token": TOKEN, "api_base_url": BASE}
        assert await functions.start_turn(request, "Bearer x") == {"success": True}
        spawn.assert_awaited_once_with(
            api_base_url=BASE, run_path="/budget/advisor/turns/t1", turn_token=TOKEN
        )

    @pytest.mark.parametrize(
        "body",
        [
            {"run_path": "/budget/accounts"},
            {"run_path": "/budget/agent-runs/r1/../../plaid"},
            {"run_path": "https://evil.example.com/budget/agent-runs/r1"},
            {"turn_id": "t1/../x"},
            {},
        ],
    )
    async def test_refuses_any_other_path(self, spawn, body: dict[str, str]):
        request = {"turn_token": TOKEN, "api_base_url": BASE, **body}
        with pytest.raises(HTTPException) as error:
            await functions.start_turn(request, "Bearer x")
        assert error.value.status_code == 400
        spawn.assert_not_awaited()

    @pytest.mark.parametrize(
        "url", ["https://evil.example.com", "http://cp.example.com", "file:///etc/passwd"]
    )
    async def test_refuses_another_host(self, spawn, url: str):
        with pytest.raises(HTTPException) as error:
            await functions.start_turn({**self.REQUEST, "api_base_url": url}, "Bearer x")
        assert error.value.status_code == 400
        spawn.assert_not_awaited()

    async def test_refuses_a_request_missing_the_token(self, spawn):
        with pytest.raises(HTTPException) as error:
            await functions.start_turn(
                {"run_path": "/budget/agent-runs/r1", "api_base_url": BASE}, "Bearer x"
            )
        assert error.value.status_code == 400
        spawn.assert_not_awaited()

    async def test_needs_the_control_planes_signature(self, monkeypatch):
        spawn = AsyncMock()
        monkeypatch.setattr(functions, "spawn_runner", spawn)
        monkeypatch.setenv("MODAL_API_SECRET", "secret")
        with pytest.raises(HTTPException) as error:
            await functions.start_turn(dict(self.REQUEST), "Bearer 1.forged")
        assert error.value.status_code == 401
        spawn.assert_not_awaited()
