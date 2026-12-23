"""Translate Claude SDK messages into bridge events and trajectory records."""

from __future__ import annotations

import time
import uuid
from collections.abc import Callable, Mapping
from dataclasses import astuple, dataclass, field
from typing import TYPE_CHECKING, Any, Final, Literal

from claude_agent_sdk import (
    TERMINAL_TASK_STATUSES,
    AssistantMessage,
    ConversationResetMessage,
    RateLimitEvent,
    ResultMessage,
    StreamEvent,
    SystemMessage,
    TaskNotificationMessage,
    TaskProgressMessage,
    TaskStartedMessage,
    TaskUpdatedMessage,
    TextBlock,
    ThinkingBlock,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)

from .base import TurnOutcome
from .tool_results import content_text
from .tools import OI_TOOL_SERVER_NAME

if TYPE_CHECKING:
    from claude_agent_sdk import Message, MessageOrigin

    from .base import BridgeEvent

# The timeline groups Claude's child activity under the runtime-neutral task tool.
SUBAGENT_TOOL_NAME: Final = "Agent"
TASK_TOOL_NAME: Final = "task"
# First-party MCP tools use the same wire ids as OpenCode; external tools stay qualified.
OI_TOOL_PREFIX: Final = f"mcp__{OI_TOOL_SERVER_NAME}__"
MAX_TRACKED_TASKS: Final = 128
# Subagent progress reports are state snapshots, so dropping some loses nothing.
SUBAGENT_PROGRESS_MIN_INTERVAL_SECONDS: Final = 5.0
SUBAGENT_DESCRIPTION_MAX_CHARS: Final = 200
# Some models stream thinking in hundreds of small deltas, and each event repeats the text so far.
REASONING_MIN_INTERVAL_SECONDS: Final = 1.0
# Claude task types that are subagents rather than background shells or monitors.
SUBAGENT_TASK_TYPES: Final = frozenset({"local_agent", "remote_agent"})
# The SDK's terminal task statuses in the subagent event's vocabulary.
SUBAGENT_FINISHED_STATUSES: Final = {
    "completed": "completed",
    "failed": "failed",
    "stopped": "stopped",
    "killed": "stopped",
}
AUTHENTICATION_FAILED_MESSAGE: Final = (
    "Anthropic rejected this session's credential. Reconnect the Claude account in "
    "Settings (or check ANTHROPIC_API_KEY) and start a new session."
)


@dataclass
class TrajectoryRecord:
    event: str
    fields: dict[str, Any] = field(default_factory=dict)


@dataclass
class SdkTurnResult:
    status: str
    is_error: bool
    duration_ms: int
    duration_api_ms: int
    num_turns: int
    total_cost_usd: float | None
    tokens: dict[str, Any] | None


@dataclass
class ClaudeTranslation:
    events: list[BridgeEvent] = field(default_factory=list)
    outcome: TurnOutcome | None = None
    records: list[TrajectoryRecord] = field(default_factory=list)
    agent_session_id: str | None = None
    result: SdkTurnResult | None = None


def _new_part_id() -> str:
    return str(uuid.uuid4())


@dataclass
class _MessageText:
    """One assistant message's reply text: its own part of the turn's timeline."""

    message_id: str | None
    text: str = ""
    sent_text: str = ""
    part_id: str = field(default_factory=_new_part_id)


@dataclass
class _Thought:
    """One thinking block, reported as ``reasoning`` events carrying its text so far."""

    text: str = ""
    sent_text: str = ""
    sent_at: float | None = None
    part_id: str = field(default_factory=_new_part_id)


@dataclass
class _Subagent:
    """A running subagent's latest known state, reported as ``subagent`` events."""

    task_call_id: str
    message_id: str
    started_at: float
    description: str | None
    subagent_type: str | None
    background: bool
    tool_uses: int | None = None
    last_tool_name: str | None = None
    total_tokens: int | None = None
    reported_at: float = 0.0

    def event(
        self, phase: str, status: str = "running", duration_ms: int | None = None
    ) -> BridgeEvent:
        event: BridgeEvent = {
            "type": "subagent",
            "messageId": self.message_id,
            "taskCallId": self.task_call_id,
            "phase": phase,
            "status": status,
            "startedAtMs": int(self.started_at * 1000),
        }
        optional = {
            "description": self.description,
            "subagentType": self.subagent_type,
            "background": self.background or None,
            "toolUses": self.tool_uses,
            "lastToolName": self.last_tool_name,
            "totalTokens": self.total_tokens,
            "durationMs": duration_ms,
        }
        event.update({key: value for key, value in optional.items() if value is not None})
        return event


def _bounded_text(value: object) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    return value.strip()[:SUBAGENT_DESCRIPTION_MAX_CHARS]


@dataclass(frozen=True)
class ClaudeUsage:
    """Token counts a Claude result reported; None where it reported none."""

    input: int | None = None
    output: int | None = None
    cache_read: int | None = None
    cache_write: int | None = None

    @classmethod
    def from_sdk(cls, usage: Mapping[str, Any] | None) -> ClaudeUsage:
        def count(key: str) -> int | None:
            value = (usage or {}).get(key)
            return value if type(value) is int and value >= 0 else None

        return cls(
            input=count("input_tokens"),
            output=count("output_tokens"),
            cache_read=count("cache_read_input_tokens"),
            cache_write=count("cache_creation_input_tokens"),
        )

    @classmethod
    def from_model_usage(cls, model_usage: Mapping[str, Any] | None) -> ClaudeUsage | None:
        """The running total across every model, or None when the result has no per-model usage.

        ``modelUsage`` counts the main loop, Agent subagents and internal calls such as
        compaction. ``usage`` counts the main loop only.
        """
        if not isinstance(model_usage, Mapping) or not model_usage:
            return None
        total = cls()
        for entry in model_usage.values():
            if not isinstance(entry, Mapping):
                return None
            total += cls.from_sdk(
                {
                    "input_tokens": entry.get("inputTokens"),
                    "output_tokens": entry.get("outputTokens"),
                    "cache_read_input_tokens": entry.get("cacheReadInputTokens"),
                    "cache_creation_input_tokens": entry.get("cacheCreationInputTokens"),
                }
            )
        return total

    def __add__(self, other: ClaudeUsage) -> ClaudeUsage:
        def add(a: int | None, b: int | None) -> int | None:
            return b if a is None else a if b is None else a + b

        return ClaudeUsage(*map(add, astuple(self), astuple(other)))

    def since(self, baseline: ClaudeUsage) -> ClaudeUsage:
        """How much this running total grew from ``baseline``; a count that shrank grew by 0."""

        def growth(now: int | None, then: int | None) -> int | None:
            return None if now is None else max(now - (then or 0), 0)

        return ClaudeUsage(*map(growth, astuple(self), astuple(baseline)))

    def tokens(self) -> dict[str, Any] | None:
        """The bridge ``tokens`` shape, or None when no count is known."""
        cache = {"read": self.cache_read, "write": self.cache_write}
        tokens: dict[str, Any] = {
            "input": self.input,
            "output": self.output,
            "cache": {k: v for k, v in cache.items() if v is not None},
        }
        tokens = {k: v for k, v in tokens.items() if v not in (None, {})}
        return tokens or None


@dataclass
class ClaudeTurnState:
    message_id: str
    # None: no known running total to split the next result's cost from
    # earlier turns. Injected results advance it.
    cost_baseline: float | None
    texts: list[_MessageText] = field(default_factory=list)
    thoughts: list[_Thought] = field(default_factory=list)
    tool_names: dict[str, str] = field(default_factory=dict)
    tool_args: dict[str, dict[str, Any]] = field(default_factory=dict)
    assistant_messages: set[tuple[str | None, int]] = field(default_factory=set)
    emitted_error: bool = False
    step_id: str | None = None
    # Skip a session-injected turn until its result, not the prompt's result.
    injected: bool = False
    # Injected turns' spend and usage, charged to the prompt's result. The
    # cost survives conversation resets, which zero the running total.
    injected_cost: float = 0.0
    injected_usage: ClaudeUsage = ClaudeUsage()
    # The running token total the next result's usage is counted from, like
    # cost_baseline. None: unknown, so that result falls back to its own usage.
    usage_baseline: ClaudeUsage | None = ClaudeUsage()

    def entry_for(self, message_id: str | None) -> _MessageText:
        for entry in self.texts:
            if entry.message_id == message_id and message_id is not None:
                return entry
        if self.texts and self.texts[-1].message_id is None:
            self.texts[-1].message_id = message_id
            return self.texts[-1]
        entry = _MessageText(message_id)
        self.texts.append(entry)
        return entry


def _injected_origin(origin: MessageOrigin | None) -> MessageOrigin | None:
    """The origin when it names a turn the session started on its own."""
    if origin is None or origin.get("kind") == "human":
        return None
    return origin


def _result_usage(
    message: ResultMessage, baseline: ClaudeUsage | None
) -> tuple[ClaudeUsage, ClaudeUsage | None]:
    """A result's token usage, and the running total the next result counts from.

    The growth of ``model_usage`` includes Agent subagents. Without a running total
    on either side, fall back to ``usage``, which covers the main loop only.
    """
    total = ClaudeUsage.from_model_usage(message.model_usage)
    if total is None or baseline is None:
        return ClaudeUsage.from_sdk(message.usage), total
    return total.since(baseline), total


def _canonical_tool_name(name: str) -> str:
    """The runtime-neutral tool id a ``tool_call`` event carries."""
    if name == SUBAGENT_TOOL_NAME:
        return TASK_TOOL_NAME
    if name.startswith(OI_TOOL_PREFIX):
        return name[len(OI_TOOL_PREFIX) :]
    return name


class ClaudeTranslator:
    """Own SDK interpretation and conversation-lived translation state."""

    def __init__(self, clock: Callable[[], float] = time.time) -> None:
        self._clock = clock
        self.session_id: str | None = None
        self.cost_baseline: float | None = 0.0
        self.usage_baseline: ClaudeUsage | None = ClaudeUsage()
        self.init_info: dict[str, Any] | None = None
        # A conversation reset's next result carries the new resumable id.
        self._session_rotated = False
        self._observed_native_id: str | None = None
        # A reused client can deliver a task's terminal update on a later prompt.
        self._task_parents: dict[str, str] = {}
        # Running subagents by SDK task id, reported until a terminal status.
        self._subagents: dict[str, _Subagent] = {}

    def reset_tracking(self) -> None:
        """Clear correlation state without changing the running cost baseline."""
        self._observed_native_id = None
        self._task_parents.clear()
        self._subagents.clear()

    def finish_subagents(self, status: str = "stopped") -> list[BridgeEvent]:
        """End every tracked subagent, for a turn that failed without a result."""
        events = [self._finish_subagent(task_id, status) for task_id in list(self._subagents)]
        return [event for event in events if event is not None]

    def _track_subagent(
        self, state: ClaudeTurnState, message: TaskStartedMessage | TaskProgressMessage
    ) -> tuple[_Subagent | None, bool]:
        """The subagent a task message reports on, and whether it is new.

        A task is a subagent when the ``task`` tool started it. Its first message
        may be progress when the start was filtered with an injected turn.
        """
        if (subagent := self._subagents.get(message.task_id)) is not None:
            return subagent, False
        parent_id = self._task_parents.get(message.task_id)
        task_type = getattr(message, "task_type", None)
        if parent_id is None or (
            state.tool_names.get(parent_id) != TASK_TOOL_NAME
            and task_type not in SUBAGENT_TASK_TYPES
        ):
            return None, False
        args = state.tool_args.get(parent_id, {})
        subagent = _Subagent(
            task_call_id=parent_id,
            message_id=state.message_id,
            started_at=self._clock(),
            description=_bounded_text(args.get("description"))
            or _bounded_text(message.description),
            subagent_type=_bounded_text(args.get("subagent_type")),
            background=args.get("run_in_background") is True,
        )
        self._subagents[message.task_id] = subagent
        if len(self._subagents) > MAX_TRACKED_TASKS:
            self._subagents.pop(next(iter(self._subagents)))
        return subagent, True

    def _finish_subagent(
        self, task_id: str, status: str, duration_ms: int | None = None
    ) -> BridgeEvent | None:
        subagent = self._subagents.pop(task_id, None)
        if subagent is None:
            return None
        if duration_ms is None:
            duration_ms = max(int((self._clock() - subagent.started_at) * 1000), 0)
        return subagent.event("finished", status, duration_ms)

    def _finish_foreground_subagents(
        self, status: str, *, task_call_id: str | None = None, message_id: str | None = None
    ) -> list[BridgeEvent]:
        """End the subagents of a task call or turn that do not outlive their task call."""
        ending = [
            task_id
            for task_id, subagent in self._subagents.items()
            if not subagent.background
            and task_call_id in (None, subagent.task_call_id)
            and message_id in (None, subagent.message_id)
        ]
        events = [self._finish_subagent(task_id, status) for task_id in ending]
        return [event for event in events if event is not None]

    def _subagent_events(
        self, state: ClaudeTurnState, message: TaskStartedMessage | TaskProgressMessage
    ) -> list[BridgeEvent]:
        subagent, started = self._track_subagent(state, message)
        if subagent is None:
            return []
        if isinstance(message, TaskProgressMessage):
            usage = message.usage if isinstance(message.usage, Mapping) else {}
            if type(usage.get("tool_uses")) is int:
                subagent.tool_uses = usage["tool_uses"]
            if type(usage.get("total_tokens")) is int:
                subagent.total_tokens = usage["total_tokens"]
            if message.last_tool_name:
                subagent.last_tool_name = _canonical_tool_name(message.last_tool_name)
        now = self._clock()
        if not started and now - subagent.reported_at < SUBAGENT_PROGRESS_MIN_INTERVAL_SECONDS:
            return []
        subagent.reported_at = now
        return [subagent.event("started" if started else "progress")]

    def translate(
        self, state: ClaudeTurnState, message: Message, *, interrupted: bool
    ) -> ClaudeTranslation:
        translation = ClaudeTranslation(
            agent_session_id=self._observed_native_id or self.session_id
        )
        native_id = getattr(message, "session_id", None)
        if isinstance(message, SystemMessage):
            native_id = native_id or message.data.get("session_id")
        if isinstance(native_id, str) and native_id:
            if native_id != self._observed_native_id:
                self.reset_tracking()
                self._observed_native_id = native_id
            translation.agent_session_id = native_id

        if isinstance(message, ConversationResetMessage):
            # Resets affect the conversation even inside a filtered injected turn.
            # The next result, injected or not, supplies the new resumable session id.
            self.cost_baseline = 0.0
            state.cost_baseline = 0.0
            self.usage_baseline = ClaudeUsage()
            state.usage_baseline = ClaudeUsage()
            self._session_rotated = True
            self.reset_tracking()
            self._observed_native_id = message.session_id
            return translation

        if (
            isinstance(message, ResultMessage)
            and self._session_rotated
            and message.session_id
            and message.session_id != self.session_id
        ):
            translation.records.append(
                TrajectoryRecord(
                    "claude.session.rotated",
                    {
                        "agent_session_id": message.session_id,
                        "previous_session_id": self.session_id,
                    },
                )
            )
            self.session_id = message.session_id
            self._session_rotated = False

        if self._belongs_to_injected_turn(state, message, translation.records):
            if isinstance(message, ResultMessage):
                # Account before suppressing, so the prompt in flight is charged.
                result_usage, state.usage_baseline = _result_usage(message, state.usage_baseline)
                state.injected_usage += result_usage
                if message.total_cost_usd is not None:
                    if state.cost_baseline is not None:
                        state.injected_cost += max(
                            message.total_cost_usd - state.cost_baseline, 0.0
                        )
                    state.cost_baseline = message.total_cost_usd
            elif isinstance(message, (TaskNotificationMessage, TaskUpdatedMessage)):
                if message.status in TERMINAL_TASK_STATUSES:
                    self._task_parents.pop(message.task_id, None)
                    # A background subagent's end often arrives in an injected turn.
                    finished = self._finish_subagent(
                        message.task_id, SUBAGENT_FINISHED_STATUSES[message.status]
                    )
                    if finished is not None:
                        translation.events.append(finished)
            return translation

        events = translation.events
        records = translation.records
        # Task lifecycle messages subclass SystemMessage, so handle them first.
        if isinstance(message, (TaskStartedMessage, TaskProgressMessage, TaskNotificationMessage)):
            if message.tool_use_id:
                self._task_parents[message.task_id] = message.tool_use_id
            fields: dict[str, Any] = {
                "task_id": message.task_id,
                "parent_tool_use_id": self._task_parents.get(message.task_id),
            }
            if isinstance(message, TaskNotificationMessage):
                fields["parent_tool_use_id"] = self._task_parents.pop(message.task_id, None)
            if len(self._task_parents) > MAX_TRACKED_TASKS:
                self._task_parents.pop(next(iter(self._task_parents)))
            if isinstance(message, TaskStartedMessage):
                fields.update(description_preview=message.description, task_type=message.task_type)
            else:
                usage = message.usage
                if isinstance(usage, Mapping):
                    fields.update(
                        {
                            key: usage[key]
                            for key in ("total_tokens", "tool_uses", "duration_ms")
                            if key in usage and type(usage[key]) is int
                        }
                    )
                if isinstance(message, TaskNotificationMessage):
                    fields["status"] = message.status
                else:
                    fields["last_tool_name"] = message.last_tool_name
            # Omit task summaries, result text, progress descriptions and raw data.
            records.append(TrajectoryRecord("claude." + message.subtype.replace("_", "."), fields))
            if isinstance(message, TaskNotificationMessage):
                task_usage: Mapping[str, Any] = message.usage or {}
                duration = task_usage.get("duration_ms")
                finished = self._finish_subagent(
                    message.task_id,
                    SUBAGENT_FINISHED_STATUSES.get(message.status, "completed"),
                    duration if type(duration) is int else None,
                )
                if finished is not None:
                    events.append(finished)
            else:
                events.extend(self._subagent_events(state, message))
            return translation

        if isinstance(message, TaskUpdatedMessage):
            parent_id = (
                self._task_parents.pop(message.task_id, None)
                if message.status in TERMINAL_TASK_STATUSES
                else self._task_parents.get(message.task_id)
            )
            if message.status or message.patch.get("error"):
                records.append(
                    TrajectoryRecord(
                        "claude.task.updated",
                        {
                            "task_id": message.task_id,
                            "parent_tool_use_id": parent_id,
                            "status": message.status,
                            "error_preview": message.patch.get("error"),
                        },
                    )
                )
            if message.status in TERMINAL_TASK_STATUSES:
                finished = self._finish_subagent(
                    message.task_id, SUBAGENT_FINISHED_STATUSES[message.status]
                )
                if finished is not None:
                    events.append(finished)
            return translation

        if isinstance(message, SystemMessage):
            if message.subtype == "init":
                self.init_info = dict(message.data)
                records.append(
                    TrajectoryRecord(
                        "claude.init",
                        {
                            "model": message.data.get("model"),
                            "tool_count": len(message.data.get("tools") or []),
                        },
                    )
                )
            elif message.subtype == "compact_boundary":
                events.append({"type": "context_compacted", "messageId": state.message_id})
                metadata = message.data.get("compact_metadata")
                if not isinstance(metadata, Mapping):
                    metadata = {}
                records.append(
                    TrajectoryRecord(
                        "claude.context.compacted",
                        {
                            "trigger": metadata.get("trigger"),
                            "pre_tokens": metadata.get("pre_tokens"),
                        },
                    )
                )
            return translation

        if isinstance(message, StreamEvent):
            if message.parent_tool_use_id:
                return translation
            raw = message.event
            kind = raw.get("type")
            if kind == "message_start":
                message_id = (raw.get("message") or {}).get("id")
                state.texts.append(_MessageText(message_id))
                if state.step_id is None:
                    state.step_id = str(uuid.uuid4())
                    events.append(
                        {
                            "type": "step_start",
                            "messageId": state.message_id,
                            "stepId": state.step_id,
                        }
                    )
            elif kind == "content_block_delta":
                delta = raw.get("delta") or {}
                if delta.get("type") == "text_delta" and delta.get("text"):
                    entry = state.texts[-1] if state.texts else state.entry_for(None)
                    entry.text += str(delta["text"])
                    events.extend(self._token_event(state, entry))
                elif delta.get("type") == "thinking_delta" and delta.get("thinking"):
                    if not state.thoughts:
                        state.thoughts.append(_Thought())
                    thought = state.thoughts[-1]
                    thought.text += str(delta["thinking"])
                    events.extend(self._reasoning_event(state, thought))
            elif kind == "content_block_start":
                if (raw.get("content_block") or {}).get("type") == "thinking":
                    state.thoughts.append(_Thought())
            return translation

        if isinstance(message, AssistantMessage):
            final_text = ""
            if not message.parent_tool_use_id:
                if state.step_id is None:
                    state.step_id = str(uuid.uuid4())
                    events.append(
                        {
                            "type": "step_start",
                            "messageId": state.message_id,
                            "stepId": state.step_id,
                        }
                    )
                for block in message.content:
                    if isinstance(block, ThinkingBlock) and block.thinking:
                        events.extend(self._finish_thought(state, block.thinking))
                final_text = "".join(
                    block.text for block in message.content if isinstance(block, TextBlock)
                )
                if final_text:
                    entry = state.entry_for(message.message_id)
                    if len(final_text) > len(entry.text):
                        entry.text = final_text
                        events.extend(self._token_event(state, entry))
            for block in message.content:
                if isinstance(block, ToolUseBlock):
                    state.tool_names[block.id] = _canonical_tool_name(block.name)
                    state.tool_args[block.id] = dict(block.input)
                    events.append(
                        self._tool_event(
                            state,
                            records,
                            call_id=block.id,
                            status="running",
                            output="",
                            parent_tool_use_id=message.parent_tool_use_id,
                        )
                    )
            if message.error:
                events.extend(
                    self._error_events(
                        state,
                        message.error,
                        records,
                        parent_tool_use_id=message.parent_tool_use_id,
                    )
                )
            key = (message.message_id, hash(final_text))
            if final_text and key not in state.assistant_messages:
                state.assistant_messages.add(key)
                records.append(
                    TrajectoryRecord(
                        "claude.assistant.message",
                        {"assistant_message_id": message.message_id, "text_preview": final_text},
                    )
                )
            return translation

        if isinstance(message, UserMessage):
            if isinstance(message.content, str):
                return translation
            for block in message.content:
                if isinstance(block, ToolResultBlock):
                    events.append(
                        self._tool_event(
                            state,
                            records,
                            call_id=block.tool_use_id,
                            status="error" if block.is_error else "completed",
                            output=content_text(block.content),
                            parent_tool_use_id=message.parent_tool_use_id,
                        )
                    )
                    events.extend(
                        self._finish_foreground_subagents(
                            "failed" if block.is_error else "completed",
                            task_call_id=block.tool_use_id,
                        )
                    )
            return translation

        if isinstance(message, RateLimitEvent):
            info = message.rate_limit_info
            if info.status in ("allowed_warning", "rejected"):
                detail = f"Anthropic rate limit {info.status}"
                if info.rate_limit_type:
                    detail += f" ({info.rate_limit_type})"
                if info.resets_at:
                    detail += f"; resets at {info.resets_at}"
                events.append(
                    self._provider_event(
                        records, {"type": "warning", "scope": "provider", "message": detail}
                    )
                )
            return translation

        if isinstance(message, ResultMessage):
            total = message.total_cost_usd
            message_cost = state.injected_cost
            if total is None:
                # No total means no baseline for the next turn either.
                self.cost_baseline = None
                events.append(
                    self._provider_event(
                        records,
                        {
                            "type": "warning",
                            "scope": "provider",
                            "message": "The Claude agent reported no cost for this turn; it is recorded as 0.",
                        },
                    )
                )
            elif state.cost_baseline is None:
                # Neither turn can be charged when the previous share is unknowable.
                self.cost_baseline = total
                events.append(
                    self._provider_event(
                        records,
                        {
                            "type": "warning",
                            "scope": "provider",
                            "message": (
                                "The Claude agent's running cost before this turn is unknown, so "
                                "this turn's cost cannot be separated from it; it is recorded as 0."
                            ),
                        },
                    )
                )
            else:
                message_cost += max(total - state.cost_baseline, 0.0)
                self.cost_baseline = total
            finish: BridgeEvent = {
                "type": "step_finish",
                "messageId": state.message_id,
                "stepId": state.step_id or str(uuid.uuid4()),
                "cost": message_cost,
                "messageCostUsd": message_cost,
                "reason": message.subtype,
            }
            result_usage, self.usage_baseline = _result_usage(message, state.usage_baseline)
            tokens = (state.injected_usage + result_usage).tokens()
            if tokens:
                finish["tokens"] = tokens
            events.append(finish)
            translation.result = SdkTurnResult(
                status=message.subtype,
                is_error=message.is_error,
                duration_ms=message.duration_ms,
                duration_api_ms=message.duration_api_ms,
                num_turns=message.num_turns,
                total_cost_usd=message.total_cost_usd,
                tokens=tokens,
            )
            # The turn is over, so its foreground subagents are too.
            events.extend(
                self._finish_foreground_subagents(
                    "stopped" if interrupted or message.is_error else "completed",
                    message_id=state.message_id,
                )
            )
            if interrupted:
                translation.outcome = TurnOutcome(
                    success=False,
                    error="Task was cancelled",
                    cancelled=True,
                    message_cost_usd=message_cost,
                )
            elif message.is_error or message.subtype != "success":
                detail = message.result or "; ".join(message.errors or []) or message.subtype
                if not state.emitted_error:
                    events.append(
                        self._provider_event(
                            records,
                            {"type": "error", "error": str(detail), "messageId": state.message_id},
                        )
                    )
                translation.outcome = TurnOutcome.failed(str(detail), message_cost_usd=message_cost)
            else:
                translation.outcome = TurnOutcome.ok(message_cost_usd=message_cost)
            return translation

        return translation

    def _belongs_to_injected_turn(
        self, state: ClaudeTurnState, message: Message, records: list[TrajectoryRecord]
    ) -> bool:
        """Filter CLI-injected turns, whose opening user and usually closing result have origin.

        The messages between those boundaries have no origin, so a result
        without one inside an injected turn closes that turn, not the prompt.
        """
        if isinstance(message, UserMessage):
            if (origin := _injected_origin(message.origin)) is not None:
                state.injected = True
                records.append(
                    TrajectoryRecord(
                        "claude.injected_turn_started", {"origin_kind": origin["kind"]}
                    )
                )
            return state.injected
        if isinstance(message, ResultMessage):
            origin = _injected_origin(message.origin)
            injected = origin is not None or (state.injected and message.origin is None)
            state.injected = False
            if injected:
                records.append(
                    TrajectoryRecord(
                        "claude.injected_turn_ignored",
                        {"origin_kind": origin["kind"] if origin else None},
                    )
                )
            return injected
        return state.injected

    @staticmethod
    def _token_event(state: ClaudeTurnState, entry: _MessageText) -> list[BridgeEvent]:
        if not entry.text or entry.text == entry.sent_text:
            return []
        entry.sent_text = entry.text
        return [
            {
                "type": "token",
                "content": entry.text,
                "messageId": state.message_id,
                "partId": entry.part_id,
            }
        ]

    def _reasoning_event(
        self, state: ClaudeTurnState, thought: _Thought, *, final: bool = False
    ) -> list[BridgeEvent]:
        if not thought.text.strip() or thought.text == thought.sent_text:
            return []
        now = self._clock()
        if (
            not final
            and thought.sent_at is not None
            and now - thought.sent_at < REASONING_MIN_INTERVAL_SECONDS
        ):
            return []
        thought.sent_text = thought.text
        thought.sent_at = now
        return [
            {
                "type": "reasoning",
                "content": thought.text,
                "messageId": state.message_id,
                "partId": thought.part_id,
            }
        ]

    def _finish_thought(self, state: ClaudeTurnState, text: str) -> list[BridgeEvent]:
        """Report a completed thinking block, whether or not its deltas were streamed."""
        thought = next(
            (entry for entry in reversed(state.thoughts) if text.startswith(entry.text)), None
        )
        if thought is None:
            thought = _Thought()
            state.thoughts.append(thought)
        thought.text = text
        return self._reasoning_event(state, thought, final=True)

    def _tool_event(
        self,
        state: ClaudeTurnState,
        records: list[TrajectoryRecord],
        *,
        call_id: str,
        status: Literal["running", "completed", "error"],
        output: str,
        parent_tool_use_id: str | None,
    ) -> BridgeEvent:
        tool = state.tool_names.get(call_id, "tool")
        args = state.tool_args.get(call_id, {})
        event: BridgeEvent = {
            "type": "tool_call",
            "tool": tool,
            "args": args,
            "callId": call_id,
            "status": status,
            "output": output,
            "messageId": state.message_id,
        }
        if parent_tool_use_id:
            event["isSubtask"] = True
            event["taskCallId"] = parent_tool_use_id
        name = {"running": "started", "completed": "completed", "error": "failed"}[status]
        preview = {"args_preview": args} if status == "running" else {"output_preview": output}
        records.append(
            TrajectoryRecord(
                f"claude.tool.{name}",
                {
                    "tool": tool,
                    "call_id": call_id,
                    "status": status,
                    "parent_tool_use_id": parent_tool_use_id or None,
                    **preview,
                },
            )
        )
        return event

    def _provider_event(
        self,
        records: list[TrajectoryRecord],
        event: BridgeEvent,
        *,
        parent_tool_use_id: str | None = None,
    ) -> BridgeEvent:
        records.append(
            TrajectoryRecord(
                "claude.provider.warning",
                {
                    "status": event["type"],
                    "parent_tool_use_id": parent_tool_use_id,
                    "diagnostic_preview": event.get("message", event.get("error", "")),
                },
            )
        )
        return event

    def _error_events(
        self,
        state: ClaudeTurnState,
        error: str,
        records: list[TrajectoryRecord],
        *,
        parent_tool_use_id: str | None,
    ) -> list[BridgeEvent]:
        if error == "authentication_failed":
            if state.emitted_error:
                return []
            state.emitted_error = True
            # No account-state mutation here: the sandbox is not authoritative.
            return [
                self._provider_event(
                    records,
                    {
                        "type": "error",
                        "error": AUTHENTICATION_FAILED_MESSAGE,
                        "messageId": state.message_id,
                    },
                    parent_tool_use_id=parent_tool_use_id,
                )
            ]
        return [
            self._provider_event(
                records,
                {
                    "type": "warning",
                    "scope": "provider",
                    "message": f"Anthropic reported {error.replace('_', ' ')} on this turn.",
                },
                parent_tool_use_id=parent_tool_use_id,
            )
        ]
