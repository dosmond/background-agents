"""Subagent lifecycle reports translated from Claude SDK task messages."""

from __future__ import annotations

import pytest
from claude_agent_sdk import (
    AssistantMessage,
    TaskNotificationMessage,
    TaskProgressMessage,
    TaskStartedMessage,
    TaskUpdatedMessage,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)

from sandbox_runtime.harness.claude_translate import (
    OI_TOOL_PREFIX,
    SUBAGENT_DESCRIPTION_MAX_CHARS,
    SUBAGENT_PROGRESS_MIN_INTERVAL_SECONDS,
    ClaudeTranslator,
    ClaudeTurnState,
)
from tests.claude_fakes import _result

START = 1_700_000_000.0


class Clock:
    def __init__(self) -> None:
        self.now = START

    def __call__(self) -> float:
        return self.now


def _setup(**args):
    clock = Clock()
    translator = ClaudeTranslator(clock=clock)
    state = ClaudeTurnState(message_id="prompt", cost_baseline=0.0)
    tool_args = {"description": "Find the flaky test", "subagent_type": "Explore", **args}
    translator.translate(
        state,
        AssistantMessage(
            content=[ToolUseBlock(id="call-agent", name="Agent", input=tool_args)],
            model="m",
            session_id="native",
        ),
        interrupted=False,
    )
    return translator, state, clock


def _started(task_id="task", parent_id="call-agent", task_type=None):
    return TaskStartedMessage(
        subtype="task_started",
        data={},
        task_id=task_id,
        description="sdk description",
        uuid="u",
        session_id="native",
        tool_use_id=parent_id,
        task_type=task_type,
    )


def _progress(tool_uses, last_tool="Grep", task_id="task"):
    return TaskProgressMessage(
        subtype="task_progress",
        data={},
        task_id=task_id,
        description="progress",
        usage={"total_tokens": 100 * tool_uses, "tool_uses": tool_uses, "duration_ms": 1},
        uuid="p",
        session_id="native",
        last_tool_name=last_tool,
    )


def _notification(status="completed", usage=None):
    return TaskNotificationMessage(
        subtype="task_notification",
        data={},
        task_id="task",
        status=status,
        output_file="file",
        summary="never forwarded",
        uuid="n",
        session_id="native",
        usage=usage,
    )


def _subagent_events(translation):
    return [event for event in translation.events if event["type"] == "subagent"]


def test_started_reports_identity_description_and_type():
    translator, state, _clock = _setup()
    events = translator.translate(state, _started(), interrupted=False).events
    assert events == [
        {
            "type": "subagent",
            "messageId": "prompt",
            "taskCallId": "call-agent",
            "phase": "started",
            "status": "running",
            "startedAtMs": int(START * 1000),
            "description": "Find the flaky test",
            "subagentType": "Explore",
        }
    ]


def test_progress_is_throttled_and_carries_the_latest_counts():
    translator, state, clock = _setup()
    translator.translate(state, _started(), interrupted=False)

    clock.now += 1
    assert translator.translate(state, _progress(1), interrupted=False).events == []
    clock.now += SUBAGENT_PROGRESS_MIN_INTERVAL_SECONDS
    (progress,) = translator.translate(state, _progress(2, "Read"), interrupted=False).events
    assert progress["phase"] == "progress" and progress["status"] == "running"
    assert progress["toolUses"] == 2 and progress["totalTokens"] == 200
    assert progress["lastToolName"] == "Read"
    clock.now += 1
    assert translator.translate(state, _progress(3), interrupted=False).events == []


def test_progress_reports_mcp_tools_by_their_wire_name():
    translator, state, clock = _setup()
    translator.translate(state, _started(), interrupted=False)
    clock.now += SUBAGENT_PROGRESS_MIN_INTERVAL_SECONDS
    (progress,) = translator.translate(
        state, _progress(1, f"{OI_TOOL_PREFIX}spawn_child"), interrupted=False
    ).events
    assert progress["lastToolName"] == "spawn_child"


@pytest.mark.parametrize(
    "status,expected", [("completed", "completed"), ("failed", "failed"), ("stopped", "stopped")]
)
def test_notification_finishes_with_status_and_sdk_duration(status, expected):
    translator, state, clock = _setup()
    translator.translate(state, _started(), interrupted=False)
    clock.now += 3
    usage = {"total_tokens": 50, "tool_uses": 4, "duration_ms": 2500}
    (finished,) = translator.translate(
        state, _notification(status, usage), interrupted=False
    ).events
    assert finished["phase"] == "finished"
    assert finished["status"] == expected
    assert finished["durationMs"] == 2500
    assert "summary" not in finished
    # Its task call's later result does not report it again.
    result = UserMessage(content=[ToolResultBlock(tool_use_id="call-agent", content="done")])
    assert _subagent_events(translator.translate(state, result, interrupted=False)) == []


@pytest.mark.parametrize("status,expected", [("killed", "stopped"), ("failed", "failed")])
def test_terminal_update_finishes_with_clock_duration(status, expected):
    translator, state, clock = _setup()
    translator.translate(state, _started(), interrupted=False)
    clock.now += 4
    update = TaskUpdatedMessage(
        subtype="task_updated", data={}, task_id="task", patch={"status": status}, status=status
    )
    (finished,) = translator.translate(state, update, interrupted=False).events
    assert finished["status"] == expected and finished["durationMs"] == 4000


@pytest.mark.parametrize("is_error,expected", [(False, "completed"), (True, "failed")])
def test_foreground_subagent_finishes_with_its_task_result(is_error, expected):
    translator, state, clock = _setup()
    translator.translate(state, _started(), interrupted=False)
    clock.now += 2
    result = UserMessage(
        content=[ToolResultBlock(tool_use_id="call-agent", content="out", is_error=is_error)]
    )
    finished = _subagent_events(translator.translate(state, result, interrupted=False))
    assert [(event["status"], event["durationMs"]) for event in finished] == [(expected, 2000)]


def test_background_subagent_outlives_its_task_result_and_the_turn():
    translator, state, _clock = _setup(run_in_background=True)
    (started,) = translator.translate(state, _started(), interrupted=False).events
    assert started["background"] is True
    launched = UserMessage(content=[ToolResultBlock(tool_use_id="call-agent", content="launched")])
    assert _subagent_events(translator.translate(state, launched, interrupted=False)) == []
    assert (
        _subagent_events(
            translator.translate(state, _result(0.1, session_id="native"), interrupted=False)
        )
        == []
    )

    # Its end arrives in a later, session-injected turn.
    later = ClaudeTurnState(message_id="later", cost_baseline=0.1)
    translator.translate(
        later, UserMessage(content="done", origin={"kind": "task-notification"}), interrupted=False
    )
    (finished,) = translator.translate(later, _notification(), interrupted=False).events
    assert finished["messageId"] == "prompt" and finished["status"] == "completed"


@pytest.mark.parametrize("interrupted,expected", [(False, "completed"), (True, "stopped")])
def test_turn_result_ends_foreground_subagents_still_running(interrupted, expected):
    translator, state, _clock = _setup()
    translator.translate(state, _started(), interrupted=False)
    finished = _subagent_events(
        translator.translate(state, _result(0.1, session_id="native"), interrupted=interrupted)
    )
    assert [event["status"] for event in finished] == [expected]


def test_failed_turn_stops_every_subagent():
    translator, state, _clock = _setup(run_in_background=True)
    translator.translate(state, _started(), interrupted=False)
    (stopped,) = translator.finish_subagents("stopped")
    assert stopped["phase"] == "finished" and stopped["status"] == "stopped"
    assert translator.finish_subagents() == []


def test_background_shell_tasks_are_not_subagents():
    translator, state, _clock = _setup()
    translator.translate(
        state,
        AssistantMessage(
            content=[ToolUseBlock(id="call-bash", name="Bash", input={"command": "sleep 9"})],
            model="m",
            session_id="native",
        ),
        interrupted=False,
    )
    started = translator.translate(
        state, _started(parent_id="call-bash", task_type="local_bash"), interrupted=False
    )
    assert started.events == []
    assert translator.translate(state, _notification(), interrupted=False).events == []


def test_agent_task_type_counts_without_a_known_task_call():
    translator = ClaudeTranslator(clock=Clock())
    state = ClaudeTurnState(message_id="prompt", cost_baseline=0.0)
    (started,) = translator.translate(
        state, _started(parent_id="unseen", task_type="local_agent"), interrupted=False
    ).events
    assert started["taskCallId"] == "unseen"
    assert started["description"] == "sdk description"
    assert "subagentType" not in started


def test_description_is_bounded():
    translator, state, _clock = _setup(description="x" * (SUBAGENT_DESCRIPTION_MAX_CHARS + 50))
    (started,) = translator.translate(state, _started(), interrupted=False).events
    assert len(started["description"]) == SUBAGENT_DESCRIPTION_MAX_CHARS


def test_reset_tracking_forgets_subagents():
    translator, state, _clock = _setup()
    translator.translate(state, _started(), interrupted=False)
    translator.reset_tracking()
    assert translator.finish_subagents() == []
