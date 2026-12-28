"""Vendor-neutral Open Inspect tool registry and handlers for every harness.

The tools talk to the control plane's side channels (``/sessions/:id/children``,
``/pr``, ``/slack-notify``, ``/media``, ``/files``, ``/canvas``, ``/sandbox-memory``). Claude
and Codex run them inside the bridge process, so they see the bridge's environment
rather than the child's clean one, and no credential has to reach the agent
process. OpenCode reaches them through ``oi_mcp_server``, a subprocess of the
OpenCode server.
"""

from __future__ import annotations

import functools
import json
import mimetypes
import os
import subprocess
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final
from urllib.parse import quote, urlencode

import httpx

from ..memory_contract import MEMORY_TOOL_SPECS
from ..paths import scratch_dir
from ..repo_config import load_repo_manifest
from ..secret_refresh import (
    BASH_ENV_VAR,
    RefreshOutcome,
    shell_hook_path,
    write_refreshed_secrets,
)
from .child_status_format import (
    child_status_detail_output,
    child_status_list_output,
    format_stored_files,
)
from .file_upload import UPLOAD_FILE_TOOL_NAME, upload_file
from .memory_tools import MemoryTools
from .tool_results import ToolResult, error_result, error_text, text_result

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from ..log_config import StructuredLogger

OI_TOOL_SERVER_NAME: Final = "oi"
TOOL_REQUEST_TIMEOUT_SECONDS: Final = 30.0
MEDIA_UPLOAD_TIMEOUT_SECONDS: Final = 120.0
# ``POST /pr`` waits synchronously for the sandbox push; the control plane
# gives that push 360 seconds before it reports a timeout of its own. The tool
# must outlast the server so a slow push is reported once, by the server.
PULL_REQUEST_TIMEOUT_SECONDS: Final = 390.0
ASK_USER_TOOL_NAME: Final = "ask-user"
REFRESH_SECRETS_TOOL_NAME: Final = "refresh-secrets"
# The question card's limits, mirrored by the web and mobile cards that render it.
ASK_USER_MAX_QUESTIONS: Final = 4
ASK_USER_MIN_OPTIONS: Final = 2
ASK_USER_MAX_OPTIONS: Final = 6
# The design canvas tools, under the names packages/shared/src/canvas/tools.ts gives them for
# the cards that render their calls.
SAVE_CANVAS_BOARD_TOOL_NAME: Final = "save-canvas-board"
GET_CANVAS_TOOL_NAME: Final = "get-canvas"
REMOVE_CANVAS_BOARD_TOOL_NAME: Final = "remove-canvas-board"
# The twin of CANVAS_BOARD_HTML_MAX_BYTES in packages/shared/src/canvas/schema.ts, kept here so
# an oversized board file is refused before it is uploaded.
CANVAS_BOARD_HTML_MAX_BYTES: Final = 400_000
# The directory for board files inside the runtime's scratch space.
CANVAS_SCRATCH_DIR_NAME: Final = "canvas"

_STATUS_LABELS: Final = {
    "created": "PENDING",
    "active": "RUNNING",
    "completed": "DONE",
    "failed": "FAILED",
    "cancelled": "CANCELLED",
    "archived": "DONE",
}

_SLACK_REASON_GUIDANCE: Final = {
    "feature_unavailable": "The deployment is not configured to send agent notifications. Tell the user this is unavailable.",
    "feature_disabled": "Agent notifications are disabled for this repository. Ask the user to enable them in integration settings.",
    "session_scope_denied": "This session cannot post to this channel because of its visibility or team ownership. Do not retry in another channel without the user's permission.",
    "channel_not_found_or_forbidden": "The channel was not found, is archived, or the bot is not in it. If the channel name is correct and not archived, ask the user to invite the bot.",
    "empty_message_after_sanitization": "The message body was empty after sanitization. Try again with non-empty content.",
    "rate_limited": "Slack rate-limited the request. Wait before retrying.",
    "slack_api_error": "Slack returned an unexpected error. The post did not go through.",
    "delivery_unknown": "Slack may have posted the notification, but confirmation timed out. Do not retry automatically; check the channel first to avoid posting it twice.",
    "invalid_input": "The notification arguments were invalid; correct them and retry.",
    "bridge_error": "Could not reach the control plane to post the notification.",
}
_SLACK_STATUS_FALLBACK: Final = {
    400: "invalid_input",
    403: "feature_disabled",
    404: "channel_not_found_or_forbidden",
    422: "empty_message_after_sanitization",
    429: "rate_limited",
    503: "feature_unavailable",
}

_MEDIA_MIME_TYPES: Final = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".mp4": "video/mp4",
}


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    input_schema: dict[str, Any]
    handler: Callable[[Mapping[str, Any]], Awaitable[ToolResult]]


@dataclass(frozen=True)
class ToolServerConfig:
    control_plane_url: str
    session_id: str
    auth_token: str
    repo_manifest_path: Path
    has_repository: bool
    slack_notify_enabled: bool


class ControlPlaneToolClient:
    """Authenticated session-scoped requests, the Python twin of ``_bridge-client.js``."""

    def __init__(
        self,
        config: ToolServerConfig,
        log: StructuredLogger,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.config = config
        self.log = log
        self._http_client = http_client

    def _client(self) -> httpx.AsyncClient:
        if self._http_client is None:
            self._http_client = httpx.AsyncClient(timeout=TOOL_REQUEST_TIMEOUT_SECONDS)
        return self._http_client

    async def aclose(self) -> None:
        if self._http_client is not None:
            await self._http_client.aclose()
            self._http_client = None

    def url(self, path: str) -> str:
        base = self.config.control_plane_url.rstrip("/")
        return f"{base}/sessions/{quote(self.config.session_id, safe='')}{path}"

    async def request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any | None = None,
        files: Mapping[str, Any] | None = None,
        data: Mapping[str, Any] | None = None,
        content: bytes | None = None,
        timeout_seconds: float = TOOL_REQUEST_TIMEOUT_SECONDS,
    ) -> httpx.Response:
        headers = {"Authorization": f"Bearer {self.config.auth_token}"}
        return await self._client().request(
            method,
            self.url(path),
            headers=headers,
            json=json_body,
            files=files,
            data=data,
            content=content,
            timeout=timeout_seconds,
        )


def _format_status(status: str) -> str:
    return _STATUS_LABELS.get(status, status.upper())


def _format_timestamp(value: Any) -> str:
    if not value:
        return "n/a"
    try:
        return (
            datetime.fromtimestamp(float(value) / 1000, tz=UTC).isoformat().replace("+00:00", "Z")
        )
    except (TypeError, ValueError, OSError):
        return str(value)


def _pull_request_failure(message: str) -> str:
    return json.dumps({"kind": "failure", "message": message, "agentMessage": message})


def _pull_request_success(result: Mapping[str, Any]) -> str:
    state = "draft" if result.get("state") == "draft" else "open"
    head, base = result.get("headBranch"), result.get("baseBranch")
    branches = f" ({head} -> {base})" if head and base else ""
    number, url = result.get("prNumber"), result.get("prUrl")
    if result.get("updated"):
        agent_message = (
            f"Pull request updated with your latest commits.\n\nPR #{number}{branches}: {url}"
        )
    else:
        status = (
            "The pull request is in draft mode."
            if state == "draft"
            else "The pull request is now ready for review."
        )
        agent_message = (
            f"Pull request created successfully!\n\nPR #{number}{branches}: {url}\n\n{status}"
        )
    return json.dumps(
        {
            "kind": "updated" if result.get("updated") else "created",
            "prNumber": number,
            "prUrl": url,
            "state": state,
            "headBranch": head,
            "baseBranch": base,
            "agentMessage": agent_message,
        }
    )


CHILD_KINDS = ("owned", "handoff")


def _format_child_owner(kind: Any) -> str:
    """Whom a child works for, as the parent agent reads it."""
    if kind == "handoff":
        return "the user (handoff; results are not sent to you)"
    # Children listed by a control plane that predates kinds were all owned.
    return "you (owned; results arrive on their own)"


def _manual_pull_request(create_pr_url: str) -> str:
    agent_message = (
        "Branch pushed successfully.\n\nCreate the pull request in GitHub:\n"
        f"{create_pr_url}\n\nUse your logged-in GitHub account to finish creating the PR."
    )
    return json.dumps(
        {"kind": "manual", "createPrUrl": create_pr_url, "agentMessage": agent_message}
    )


def _current_branch(repo_path: Path | None) -> str | None:
    args = [
        "git",
        *(["-C", str(repo_path)] if repo_path else []),
        "rev-parse",
        "--abbrev-ref",
        "HEAD",
    ]
    try:
        output = subprocess.run(args, capture_output=True, text=True, timeout=5, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    branch = output.strip()
    return branch if branch and branch != "HEAD" else None


def _dimensions_field(value: Any) -> str:
    """A ``{width, height}`` object as the JSON string the media endpoint parses."""
    if isinstance(value, Mapping):
        return json.dumps({"width": value.get("width"), "height": value.get("height")})
    return str(value)


def _slack_failure(reason: str, message: str | None = None, retry_after: Any = None) -> str:
    guidance = _SLACK_REASON_GUIDANCE.get(reason, _SLACK_REASON_GUIDANCE["slack_api_error"])
    detail = f"{guidance} ({message})" if message else guidance
    envelope: dict[str, Any] = {"ok": False, "reason": reason, "agentMessage": detail}
    if isinstance(retry_after, int | float) and not isinstance(retry_after, bool):
        envelope["retryAfterSeconds"] = retry_after
    return json.dumps(envelope)


def canvas_scratch_dir() -> Path:
    """Where the agent writes board files: outside every checkout, so none is ever committed."""
    return scratch_dir() / CANVAS_SCRATCH_DIR_NAME


def _read_board_html(raw_path: Any) -> str | ToolResult:
    """A board file's HTML, or the refusal the agent gets when the file cannot be sent."""
    if not isinstance(raw_path, str) or not raw_path.strip():
        return error_result(f"{SAVE_CANVAS_BOARD_TOOL_NAME} requires path: the board's HTML file.")
    path = Path(raw_path).expanduser()
    if not path.is_absolute():
        # The tool server's working directory differs between harnesses and from the agent's.
        path = canvas_scratch_dir() / path
    if not path.is_file():
        return error_result(
            f"No board file at {path}. Write the board's HTML there, then save it again."
        )
    try:
        # One byte past the limit is enough to know the file is over it, whatever its size.
        with path.open("rb") as file:
            content = file.read(CANVAS_BOARD_HTML_MAX_BYTES + 1)
    except OSError as error:
        return error_result(f"Could not read the board file {path}: {error}")
    if len(content) > CANVAS_BOARD_HTML_MAX_BYTES:
        return error_result(
            f"The board file {path} is over the {CANVAS_BOARD_HTML_MAX_BYTES:,} bytes a board "
            "holds. Split the screen into more boards."
        )
    try:
        html = content.decode("utf-8")
    except UnicodeDecodeError:
        return error_result(f"The board file {path} is not UTF-8 text. Write it as UTF-8 HTML.")
    if not html.strip():
        return error_result(f"The board file {path} is empty. Write the board's HTML into it.")
    return html


def _refresh_secrets_summary(outcome: RefreshOutcome, withheld: list[str]) -> str:
    """What a refresh changed, by name: the agent never sees a value."""

    def names(values: list[str]) -> str:
        return ", ".join(values) if values else "none"

    lines = [
        "Refreshed the session's secrets. Every new shell command sees the current values. "
        "Processes already running (dev servers, watchers, background jobs) keep the values "
        "they started with until you restart them.",
        f"Added: {names(outcome.added)}",
        f"Updated: {names(outcome.updated)}",
        f"Removed: {names(outcome.removed)}",
        f"Unchanged: {len(outcome.unchanged)}",
    ]
    if withheld:
        lines.append(
            f"Not refreshed: {names(withheld)}. These are model provider settings, which the "
            "session reads once; a new session picks up their changes."
        )
    if outcome.skipped:
        lines.append(
            f"Skipped: {names(outcome.skipped)}. The sandbox reserves these names for itself."
        )
    return "\n".join(lines)


def _json_object(response: httpx.Response) -> Mapping[str, Any]:
    """A response's JSON object, or an empty one when its body is anything else."""
    try:
        body = response.json()
    except ValueError:
        return {}
    return body if isinstance(body, Mapping) else {}


def _canvas_board(response: httpx.Response) -> Mapping[str, Any] | None:
    """The board a canvas route answered with, bare or under ``board``, or ``None`` without one."""
    body = _json_object(response)
    nested = body.get("board")
    board: Mapping[str, Any] = nested if isinstance(nested, Mapping) else body
    return board if board.get("id") else None


def _unknown_canvas_board(board_id: str) -> str:
    return (
        f'Board "{board_id}" is not on this canvas. Use {GET_CANVAS_TOOL_NAME} to list its boards.'
    )


def _canvas_px(value: Any) -> float:
    """A board measurement for sorting; a board that lacks one sorts as zero."""
    return value if isinstance(value, int | float) and not isinstance(value, bool) else 0


def _format_canvas_px(value: Any) -> str:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return "?"
    return str(int(value)) if float(value).is_integer() else str(value)


def _canvas_frame(board: Mapping[str, Any]) -> str:
    """A board's size and its place on the canvas, in pixels."""
    width, height, x, y = (
        _format_canvas_px(board.get(key)) for key in ("width", "height", "x", "y")
    )
    return f"{width}x{height} at ({x}, {y})"


def _canvas_reading_order(boards: list[Mapping[str, Any]]) -> list[Mapping[str, Any]]:
    """Rows top to bottom, then left to right: the twin of ``readingOrder`` in the shared schema."""

    def across(board: Mapping[str, Any]) -> tuple[float, str]:
        return _canvas_px(board.get("x")), str(board.get("id") or "")

    rows: list[list[Mapping[str, Any]]] = []
    for board in sorted(boards, key=lambda board: (_canvas_px(board.get("y")), *across(board))):
        top = rows[-1][0] if rows else None
        # A board starts a new row once its top is below the middle of the row's first board.
        if top is not None and _canvas_px(board.get("y")) < (
            _canvas_px(top.get("y")) + _canvas_px(top.get("height")) / 2
        ):
            rows[-1].append(board)
        else:
            rows.append([board])
    return [board for row in rows for board in sorted(row, key=across)]


def _format_canvas_board(board: Mapping[str, Any], indent: str = "") -> list[str]:
    lines = [
        f"{indent}[{board.get('id')}] {board.get('name') or '(unnamed)'}",
        f"{indent}  Size: {_canvas_frame(board)}",
        f"{indent}  Version: {board.get('version')}",
    ]
    starts = [
        f"{start.get('name')} ({start['hash']})" if start.get("hash") else str(start.get("name"))
        for start in board.get("starts") or []
        if isinstance(start, Mapping)
    ]
    if starts:
        lines.append(f"{indent}  Start points: {'; '.join(starts)}")
    return lines


def _canvas_comment_spot(anchor: Any) -> str:
    """Where on its board a comment sits, in the words the comment's own message uses."""
    area = anchor.get("area") if isinstance(anchor, Mapping) else None
    selector = anchor.get("selector") if isinstance(anchor, Mapping) else None
    if not isinstance(area, Mapping):
        return f"the element at {selector}" if selector else "the whole board"
    place = f"x {_format_canvas_px(area.get('x'))}, y {_format_canvas_px(area.get('y'))}"
    size = f"{_format_canvas_px(area.get('w'))} by {_format_canvas_px(area.get('h'))} px"
    if selector:
        return f"the element at {selector}, {place}, {size}"
    if _canvas_px(area.get("w")) > 0 or _canvas_px(area.get("h")) > 0:
        return f"the area at {place}, {size}"
    return f"the point at {place}"


def _format_canvas_comment(comment: Mapping[str, Any]) -> list[str]:
    body = str(comment.get("body") or "").strip()
    return [
        f"  - On board {comment.get('boardId')} (version {comment.get('boardVersion')}), "
        f"{_canvas_comment_spot(comment.get('anchor'))}:",
        *(f"      {line}" for line in body.split("\n")),
    ]


def _save_canvas_board_description(canvas_dir: Path) -> str:
    """The drawing guide, naming the directory this runtime's agent writes board files in."""
    return (
        "Draw a board on the session's design canvas, or change one you drew. The canvas is where "
        "the user reviews mockups beside the conversation, clicks through them and comments on "
        "them before any product code is written. Draw on it only when the user asks for a mockup "
        "or a visual exploration, or after you offered one and they accepted. Write the board as "
        "an HTML file and pass the file's path: the HTML is read from the file, never from this "
        "call. Returns the board's id and version.\n"
        "\n"
        f"- Write board files in {canvas_dir} (create it if it is missing), never in the "
        "repository, so they are never committed.\n"
        "- A board is one self-contained HTML page shown in a frame of the board's size. Desktop "
        "screens are 1440 wide; phone screens are 390 by 844.\n"
        "- Match the product being designed: read the repository's own tokens, fonts and component "
        "styles and write them into the page. Inline everything: the frame loads nothing over the "
        "network, so images must be data: URLs or inline SVG, and a font must be a system font or "
        "a data: URL.\n"
        "- The page starts with a small reset, and the class 'dark' is set on the root element "
        "when the viewer uses a dark theme, so a board can support both themes.\n"
        "- Use real words from the work, never placeholder text.\n"
        "- A clickable board is a small prototype in plain inline JavaScript. Give it named start "
        "points (starts) whose hash the page reads on load. A link may go to a hash in the page "
        '(href="#payment"); a link to anywhere else does nothing.\n'
        "- One board per screen or state, named for what it shows. Put boards meant to be compared "
        "in one row.\n"
        f"- A board's HTML is at most {CANVAS_BOARD_HTML_MAX_BYTES:,} bytes; split a bigger screen "
        "into more boards.\n"
        "- To change a board, edit its file and save it again with the board's id. Read the board "
        f"with {GET_CANVAS_TOOL_NAME} first: the user can undo your last change without telling "
        "you, which shows as a version you did not save."
    )


class OpenInspectTools:
    """Session-scoped handlers returning vendor-neutral text and error results."""

    def __init__(self, client: ControlPlaneToolClient) -> None:
        self.client = client
        self.log = client.log
        self.config = client.config

    # --- secrets ----------------------------------------------------------

    async def refresh_secrets(self, _args: Mapping[str, Any]) -> ToolResult:
        if os.environ.get(BASH_ENV_VAR) != str(shell_hook_path()):
            return error_result(
                "This sandbox cannot apply refreshed secrets to shell commands. Ask the user to "
                "start a new session to pick up the changed secrets."
            )
        try:
            response = await self.client.request("POST", "/sandbox-secrets")
        except httpx.HTTPError as error:
            return error_result(f"Failed to refresh secrets: {error}")
        if response.status_code >= 400:
            return error_result(
                f"Failed to refresh secrets: {error_text(response)} (HTTP {response.status_code})"
            )
        body = _json_object(response)
        secrets = body.get("secrets")
        if not isinstance(secrets, Mapping):
            return error_result("Failed to refresh secrets: the control plane sent none.")
        raw_withheld = body.get("withheld")
        withheld = (
            [name for name in raw_withheld if isinstance(name, str)]
            if isinstance(raw_withheld, list)
            else []
        )
        try:
            outcome = write_refreshed_secrets(
                {name: value for name, value in secrets.items() if isinstance(name, str)}
            )
        except OSError as error:
            return error_result(f"Failed to write the refreshed secrets: {error}")
        self.log.info(
            "tools.secrets_refreshed",
            added=len(outcome.added),
            updated=len(outcome.updated),
            removed=len(outcome.removed),
            skipped=len(outcome.skipped),
        )
        return text_result(_refresh_secrets_summary(outcome, withheld))

    # --- child sessions -------------------------------------------------

    async def spawn_child(self, args: Mapping[str, Any]) -> ToolResult:
        kind = args.get("kind")
        if kind not in CHILD_KINDS:
            return error_result(
                'spawn-child requires kind: "owned" (works for you; its result comes back to you) '
                'or "handoff" (the user\'s own session from the start; nothing comes back).'
            )
        body: dict[str, Any] = {
            "title": args.get("title"),
            "prompt": args.get("prompt"),
            "kind": kind,
        }
        if args.get("model"):
            body["model"] = args["model"]
        if args.get("reasoning") is not None:
            body["reasoningEffort"] = args["reasoning"]
        try:
            response = await self.client.request("POST", "/children", json_body=body)
        except httpx.HTTPError as error:
            return error_result(f"Failed to spawn child: {error}")
        if response.status_code >= 400:
            message = error_text(response)
            if response.status_code == 403:
                return error_result(
                    f"Cannot spawn child: {message}. This may be a depth limit or repository restriction."
                )
            if response.status_code == 429:
                return error_result(
                    f"Rate limited: {message}. Wait a moment before spawning another child."
                )
            return error_result(f"Failed to spawn child: {message} (HTTP {response.status_code})")
        result = response.json()
        next_step = (
            "Its result arrives on its own as your next message when the child finishes a run; "
            "do not poll. Use get-child-status only to check progress."
            if kind == "owned"
            else "It belongs to the user and appears in their session list; nothing is reported "
            "back to you. Use get-child-status if you need to know how it went."
        )
        return text_result(
            "\n".join(
                [
                    "Child spawned successfully.",
                    "",
                    f"  Child ID: {result.get('sessionId')}",
                    f"  Kind:    {str(result.get('kind') or kind).upper()}",
                    "  Status:  PENDING",
                    "",
                    next_step,
                ]
            )
        )

    async def send_child_prompt(self, args: Mapping[str, Any]) -> ToolResult:
        child_id = str(args.get("childId") or "")
        encoded = quote(child_id, safe="")
        body: dict[str, Any] = {"content": args.get("prompt")}
        if args.get("interrupt"):
            body["interrupt"] = True
        try:
            response = await self.client.request(
                "POST", f"/children/{encoded}/prompt", json_body=body
            )
        except httpx.HTTPError as error:
            return error_result(f"Failed to prompt child: {error}")
        if response.status_code >= 400:
            message = error_text(response)
            if response.status_code == 404:
                return error_result(
                    f'Child "{child_id}" not found. Use get-child-status to list direct children.'
                )
            if response.status_code == 409:
                return error_result(f'Cannot prompt child "{child_id}": {message}')
            if response.status_code == 429:
                return error_result(
                    f'Cannot queue another prompt for child "{child_id}": {message}'
                )
            return error_result(f"Failed to prompt child: {message} (HTTP {response.status_code})")
        result = response.json()
        when = (
            "The child's current work was stopped and this prompt runs next."
            if result.get("interrupted")
            else "The prompt runs after any current child work."
        )
        return text_result(
            "\n".join(
                [
                    f'Follow-up durably queued for child "{child_id}".',
                    f"Message ID: {result.get('messageId')}",
                    f"{when} An owned child's result arrives on its own when that run ends; "
                    "do not poll.",
                ]
            )
        )

    async def cancel_child(self, args: Mapping[str, Any]) -> ToolResult:
        child_id = str(args.get("childId") or "")
        encoded = quote(child_id, safe="")
        cancel_nested = args.get("cancelNested", True)
        body: dict[str, Any] = {"cancelNested": bool(cancel_nested)}
        if args.get("force"):
            body["force"] = True
        try:
            response = await self.client.request(
                "POST", f"/children/{encoded}/cancel", json_body=body
            )
        except httpx.HTTPError as error:
            return error_result(f"Failed to cancel child: {error}")
        if response.status_code >= 400:
            if response.status_code == 404:
                return error_result(
                    f'Child "{child_id}" not found. Use get-child-status to list available children.'
                )
            message = error_text(response)
            if response.status_code == 409:
                return error_result(f"Cannot cancel: {message}")
            return error_result(f"Failed to cancel child: {message} (HTTP {response.status_code})")
        result = response.json()
        nested = result.get("cancelledDescendantIds")
        nested_count = len(nested) if isinstance(nested, list) else 0
        nested_note = (
            f" Also cancelled {nested_count} nested child session(s)." if nested_count else ""
        )
        status = str(result.get("status") or "cancelled").upper()
        return text_result(
            f'Child "{child_id}" cancelled successfully.{nested_note} Status: {status}'
        )

    async def release_child(self, args: Mapping[str, Any]) -> ToolResult:
        child_id = str(args.get("childId") or "")
        encoded = quote(child_id, safe="")
        try:
            response = await self.client.request("POST", f"/children/{encoded}/release")
        except httpx.HTTPError as error:
            return error_result(f"Failed to release child: {error}")
        if response.status_code == 404:
            return error_result(
                f'Child "{child_id}" not found. Use get-child-status to list direct children.'
            )
        if response.status_code >= 400:
            return error_result(
                f"Failed to release child: {error_text(response)} (HTTP {response.status_code})"
            )
        changed = bool(response.json().get("changed"))
        if not changed:
            return text_result(f'Child "{child_id}" already belongs to the user.')
        return text_result(
            f'Child "{child_id}" now belongs to the user. It appears in their session list, and '
            "its results no longer come back to you."
        )

    # --- questions for the user ---------------------------------------------

    async def ask_user(self, args: Mapping[str, Any]) -> ToolResult:
        """Validate the questions; the card itself is rendered from this call's arguments."""
        problem = _ask_user_problem(args.get("questions"))
        if problem:
            return error_result(f"{ASK_USER_TOOL_NAME} was not shown: {problem}")
        return text_result(
            "The user now sees your questions as a card with your options and a box for their "
            "own answer. End your turn now: do not call more tools or keep working. Their answer "
            "arrives as your next message."
        )

    # --- messages between sessions ---------------------------------------

    async def send_message(self, args: Mapping[str, Any]) -> ToolResult:
        target = str(args.get("sessionId") or "").strip()
        text = args.get("text")
        if not target:
            return error_result("send-message requires sessionId: the session to message.")
        if not isinstance(text, str) or not text.strip():
            return error_result("send-message requires text: the message to send.")
        # The id makes a retry deliver once; a caller retrying after a lost answer passes it back.
        message_id = str(args.get("messageId") or uuid.uuid4().hex)
        body: dict[str, Any] = {
            "targetSessionId": target,
            "content": text,
            "messageId": message_id,
        }
        if args.get("urgent"):
            body["urgent"] = True
        try:
            response = await self.client.request("POST", "/send-message", json_body=body)
        except httpx.HTTPError as error:
            return error_result(
                f"Could not reach the control plane to send the message: {error}. It may or may "
                f'not have been delivered; to retry safely, call send-message again with messageId "{message_id}".'
            )
        if response.status_code >= 400:
            return error_result(
                f"Message not sent: {error_text(response)} (HTTP {response.status_code})"
            )
        result = response.json()
        recipient = result.get("recipient") or {}
        title = recipient.get("title") or "Untitled session"
        name = f'"{title}" ({recipient.get("id") or target})'
        if result.get("deduplicated"):
            first = f"This message was already delivered to {name}; nothing new was sent."
        elif result.get("delivery") == "queued":
            first = f"Message queued for {name}. It is busy, so the message runs after its current work."
        else:
            first = f"Message delivered to {name}; it started that session's next turn."
        return text_result(
            "\n".join(
                [
                    first,
                    f"Message ID: {message_id}",
                    "Do not wait for a reply: carry on with your own work. If the other session "
                    "replies, its reply arrives on its own as a message to you.",
                ]
            )
        )

    async def get_child_status(self, args: Mapping[str, Any]) -> ToolResult:
        try:
            if args.get("childId"):
                return await self._child_detail(str(args["childId"]), args)
            return await self._list_children()
        except httpx.HTTPError as error:
            return error_result(f"Failed to get child status: {error}")

    async def _list_children(self) -> ToolResult:
        response = await self.client.request("GET", "/children")
        if response.status_code >= 400:
            return error_result(
                f"Failed to list children: {error_text(response)} (HTTP {response.status_code})"
            )
        children = response.json().get("children") or []
        if not children:
            return text_result(child_status_list_output([], "No child sessions found."))
        counts = {"pending": 0, "running": 0, "done": 0, "failed": 0}
        lines: list[str] = []
        for child in children:
            label = _format_status(str(child.get("status") or ""))
            key = {"PENDING": "pending", "RUNNING": "running", "FAILED": "failed"}.get(
                label, "done"
            )
            counts[key] += 1
            lines.extend(
                [
                    f"  [{label}] {child.get('id')}",
                    f"    Title: {child.get('title') or '(untitled)'}",
                    f"    Owner: {_format_child_owner(child.get('childKind'))}",
                    f"    Created: {_format_timestamp(child.get('createdAt'))}",
                    "",
                ]
            )
        header = (
            f"{len(children)} child session(s): {counts['running']} running, "
            f"{counts['pending']} pending, {counts['done']} done, {counts['failed']} failed"
        )
        return text_result(child_status_list_output(children, "\n".join([header, "", *lines])))

    async def _child_detail(self, child_id: str, args: Mapping[str, Any]) -> ToolResult:
        include: list[str] = []
        include_trajectory = bool(args.get("includeTrajectory") or args.get("includeEventData"))
        if args.get("includeResponse"):
            include.append("result")
        if include_trajectory:
            include.append("trajectory")
        params: dict[str, str] = {}
        if include:
            params["include"] = ",".join(include)
        if include_trajectory and args.get("trajectoryLimit"):
            params["trajectoryLimit"] = str(args["trajectoryLimit"])
        if include_trajectory and args.get("trajectoryCursor"):
            params["trajectoryCursor"] = str(args["trajectoryCursor"])
        query = f"?{urlencode(params)}" if params else ""
        response = await self.client.request("GET", f"/children/{quote(child_id, safe='')}{query}")
        if response.status_code == 404:
            return error_result(
                f'Child "{child_id}" not found. Use get-child-status without a childId '
                "to list all child sessions."
            )
        if response.status_code >= 400:
            return error_result(
                f"Failed to get child: {error_text(response)} (HTTP {response.status_code})"
            )
        detail = response.json()
        return text_result(
            child_status_detail_output(
                detail,
                child_id,
                self._format_child_detail(detail, child_id, args, include_response_text=False),
            )
        )

    @staticmethod
    def _format_child_detail(
        detail: Mapping[str, Any],
        child_id: str,
        args: Mapping[str, Any],
        *,
        include_response_text: bool = True,
    ) -> str:
        # ``ChildSessionDetail``: the session row sits under ``session``;
        # sandbox, artifacts, responses and events sit beside it.
        session = detail.get("session") or {}
        status = _format_status(str(session.get("status") or ""))
        lines = [
            f"Child {session.get('id') or child_id}",
            f"  Status: {status}",
            f"  Title: {session.get('title') or '(untitled)'}",
            f"  Owner: {_format_child_owner(session.get('kind'))}",
            f"  Model: {session.get('model') or 'default'}",
            f"  Repo: {session.get('repoOwner') or ''}/{session.get('repoName') or ''}",
            f"  Branch: {session.get('branchName') or '(none)'}",
            f"  Created: {_format_timestamp(session.get('createdAt'))}",
            f"  Updated: {_format_timestamp(session.get('updatedAt'))}",
        ]
        sandbox = detail.get("sandbox")
        if sandbox:
            lines.append(f"  Sandbox: {sandbox.get('status')}")
        artifacts = detail.get("artifacts") or []
        if artifacts:
            lines.extend(["", "  Artifacts:"])
            for artifact in artifacts:
                kind = artifact.get("type")
                label = (
                    f"PR: {artifact.get('url')}"
                    if kind == "pr"
                    else f"{kind}: {artifact.get('url')}"
                )
                lines.append(f"    - {label}")
        lines.extend(format_stored_files(detail.get("fileArtifacts") or []))
        final = detail.get("finalResponse")
        if final:
            unfinished = bool(detail.get("hasUnfinishedPrompt"))
            label = (
                "  Latest completed response (newer prompt queued or running):"
                if unfinished
                else "  Final response:"
            )
            lines.extend(["", label, f"    Success: {'yes' if final.get('success') else 'no'}"])
            if final.get("error"):
                lines.append(f"    Error: {final['error']}")
            lines.append("    Text:")
            # The envelope carries the response body once in finalResponse.textContent.
            text = (
                str(final.get("textContent") or "(empty)")
                if include_response_text
                else "(see finalResponse.textContent)"
            )
            lines.extend(f"      {line}" for line in text.split("\n"))
            calls = final.get("toolCalls") or []
            if calls:
                lines.extend(["", "    Tool summary:"])
                lines.extend(f"      - {call.get('summary') or call.get('tool')}" for call in calls)
            files = final.get("fileArtifacts")
            if files is None:
                files = final.get("mediaArtifacts") or []
            lines.extend(format_stored_files(files, "    "))
        elif args.get("includeResponse"):
            lines.extend(["", "  Final response: not available yet"])
        trajectory = detail.get("trajectory")
        if trajectory:
            events = trajectory.get("events") or []
            suffix = " (more available)" if trajectory.get("hasMore") else ""
            lines.extend(["", f"  Trajectory ({len(events)} events{suffix}):"])
            for event in events:
                lines.append(
                    f"    - [{_format_timestamp(event.get('createdAt'))}] {event.get('type')}"
                )
                if args.get("includeEventData") and "data" in event:
                    lines.append(f"      {json.dumps(event.get('data'))}")
            if trajectory.get("hasMore") and trajectory.get("cursor"):
                lines.append(
                    f'    More events available. Re-run with trajectoryCursor="{trajectory["cursor"]}".'
                )
        recent = detail.get("recentEvents") or []
        if recent:
            lines.extend(["", "  Recent events:"])
            for event in recent:
                data = event.get("data") if isinstance(event.get("data"), Mapping) else None
                raw = (
                    (data or {}).get("message") or (data or {}).get("content") or event.get("type")
                )
                summary = raw if isinstance(raw, str) else json.dumps(raw)
                lines.append(
                    f"    [{_format_timestamp(event.get('createdAt'))}] {event.get('type')}: "
                    f"{summary[:120]}"
                )
        return "\n".join(lines)

    # --- pull requests --------------------------------------------------

    async def create_pull_request(self, args: Mapping[str, Any]) -> ToolResult:
        title = args.get("title") or "Changes from Claude Agent session"
        body = args.get("body") or "Automated PR created via create-pull-request tool"
        repositories = load_repo_manifest(self.config.repo_manifest_path)
        valid_values = ", ".join(f"{repo.owner}/{repo.name}" for repo in repositories)
        repo_owner = repo_name = None
        repo_path: Path | None = None
        requested = str(args.get("repo") or "").strip()
        if requested:
            lowered = requested.lower()
            target = next(
                (r for r in repositories if f"{r.owner}/{r.name}".lower() == lowered), None
            )
            if target is None and repositories:
                return error_result(
                    _pull_request_failure(
                        f"Failed to create pull request: {requested} is not part of this session. "
                        f"Valid values: {valid_values}."
                    )
                )
            if target is None:
                separator = requested.rfind("/")
                if separator <= 0 or separator == len(requested) - 1:
                    return error_result(
                        _pull_request_failure(
                            'Failed to create pull request: repo must be "owner/name".'
                        )
                    )
                repo_owner, repo_name = requested[:separator], requested[separator + 1 :]
            else:
                repo_owner, repo_name, repo_path = target.owner, target.name, target.path
        elif len(repositories) > 1:
            return error_result(
                _pull_request_failure(
                    "Failed to create pull request: this session spans multiple repositories "
                    f"— pass repo with one of: {valid_values}."
                )
            )
        elif repositories:
            # The bridge runs from the workspace root, one level above the
            # checkout; the branch must be read from the repository itself.
            repo_path = repositories[0].path
        head_branch = _current_branch(repo_path)
        # Absent optionals stay absent: the route accepts an omitted field but
        # rejects JSON null, and ``draft`` omitted means "the repository's default".
        payload: dict[str, Any] = {
            "title": title,
            "body": body,
            "timestamp": int(datetime.now(tz=UTC).timestamp() * 1000),
        }
        for key, value in (
            ("baseBranch", args.get("baseBranch")),
            ("headBranch", head_branch),
            ("repoOwner", repo_owner),
            ("repoName", repo_name),
            ("draft", args.get("draft")),
        ):
            if value is not None:
                payload[key] = value
        try:
            response = await self.client.request(
                "POST", "/pr", json_body=payload, timeout_seconds=PULL_REQUEST_TIMEOUT_SECONDS
            )
        except httpx.HTTPError as error:
            return error_result(_pull_request_failure(f"Failed to create pull request: {error}"))
        if response.status_code >= 400:
            message = error_text(response)
            user_message = f"Failed to create pull request: {message}"
            if response.status_code == 401:
                user_message = (
                    f"Authentication failed: {message}. The GitHub token may have expired - "
                    "please re-authenticate."
                )
            elif response.status_code == 404:
                user_message = f"Session not found: {message}. The session may have been deleted or the ID is incorrect."
            elif response.status_code == 409:
                user_message = (
                    f"Conflict: {message} To open an additional pull request, create a new branch "
                    "('git checkout -b'), commit, and call this tool again."
                )
            return error_result(_pull_request_failure(user_message))
        result = response.json()
        if result.get("status") == "manual" and result.get("createPrUrl"):
            return text_result(_manual_pull_request(str(result["createPrUrl"])))
        return text_result(_pull_request_success(result))

    # --- slack ------------------------------------------------------------

    async def slack_notify(self, args: Mapping[str, Any]) -> ToolResult:
        try:
            response = await self.client.request(
                "POST",
                "/slack-notify",
                json_body={
                    "channel": args.get("channel"),
                    "text": args.get("text"),
                    "thread_ts": args.get("thread_ts"),
                    "reason": args.get("reason"),
                },
            )
        except httpx.HTTPError as error:
            return error_result(_slack_failure("bridge_error", str(error)))
        if response.status_code < 400:
            try:
                return text_result(json.dumps(response.json()))
            except ValueError as error:
                return error_result(
                    _slack_failure(
                        "slack_api_error",
                        f"Control plane returned a non-JSON 2xx response: {error}",
                    )
                )
        reason = message = retry_after = None
        try:
            body = response.json()
            if isinstance(body, dict):
                reason = body.get("error") if isinstance(body.get("error"), str) else None
                message = body.get("message") if isinstance(body.get("message"), str) else None
                retry_after = body.get("retryAfter")
        except ValueError:
            message = response.text or None
        fallback = _SLACK_STATUS_FALLBACK.get(response.status_code, "slack_api_error")
        final_reason = reason if reason in _SLACK_REASON_GUIDANCE else fallback
        return error_result(_slack_failure(final_reason, message, retry_after))

    # --- media --------------------------------------------------------------

    async def upload_media(self, args: Mapping[str, Any]) -> ToolResult:
        raw_path = str(args.get("filePath") or "")
        path = Path(raw_path).expanduser()
        if not path.is_file():
            return error_result(f"upload-media requires a path to a file (got {raw_path!r}).")
        mime = _MEDIA_MIME_TYPES.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0]
        if mime not in _MEDIA_MIME_TYPES.values():
            return error_result(
                "upload-media only supports .png, .jpg, .jpeg, .webp, and .mp4 files."
            )
        artifact_type = str(args.get("artifactType") or "screenshot")
        if mime == "video/mp4" and artifact_type != "video":
            return error_result("MP4 files must be uploaded with artifactType 'video'.")
        data: dict[str, Any] = {"artifactType": artifact_type}
        for key in ("caption", "sourceUrl", "endUrl"):
            if args.get(key):
                data[key] = str(args[key])
        # Sizes travel as JSON object strings; that is what the endpoint parses.
        if args.get("viewport") is not None:
            data["viewport"] = _dimensions_field(args["viewport"])
        for key in ("fullPage", "annotated"):
            if args.get(key):
                data[key] = "true"
        if artifact_type == "video":
            for key in ("caption", "durationMs", "recordingStartedAt", "recordingEndedAt"):
                if not args.get(key):
                    return error_result(f"Video uploads require {key}.")
            if args.get("dimensions") is None:
                return error_result("Video uploads require dimensions.")
            for key in ("durationMs", "recordingStartedAt", "recordingEndedAt"):
                data[key] = str(args[key])
            data["dimensions"] = _dimensions_field(args["dimensions"])
            data["truncated"] = "true" if args.get("truncated") else "false"
            # The endpoint rejects audio tracks; refuse here so the agent gets a
            # clear message instead of a 400 after uploading the whole file.
            if args.get("hasAudio") is True:
                return error_result("Video uploads do not support audio (hasAudio must be false).")
            data["hasAudio"] = "false"
        try:
            response = await self.client.request(
                "POST",
                "/media",
                files={"file": (path.name, path.read_bytes(), mime)},
                data=data,
                timeout_seconds=MEDIA_UPLOAD_TIMEOUT_SECONDS,
            )
        except (httpx.HTTPError, OSError) as error:
            return error_result(f"Failed to upload media: {error}")
        if response.status_code >= 400:
            return error_result(f"Failed to upload media: {error_text(response)}")
        return text_result(json.dumps(response.json(), indent=2))

    async def upload_file(self, args: Mapping[str, Any]) -> ToolResult:
        return await upload_file(self.client, args)

    # --- design canvas ------------------------------------------------------

    async def save_canvas_board(self, args: Mapping[str, Any]) -> ToolResult:
        board_id = str(args.get("board") or "").strip()
        name = args["name"].strip() if isinstance(args.get("name"), str) else ""
        if not board_id and not name:
            return error_result(
                f"{SAVE_CANVAS_BOARD_TOOL_NAME} requires name for a new board: what the board "
                "shows. To change a board instead, pass its id as board."
            )
        html = _read_board_html(args.get("path"))
        if isinstance(html, ToolResult):
            return html
        # Absent optionals stay absent: the routes take a strict object and reject JSON null.
        body: dict[str, Any] = {"html": html}
        if name:
            body["name"] = name
        for key in ("width", "height", "x", "y", "starts"):
            if args.get(key) is not None:
                body[key] = args[key]
        try:
            if board_id:
                response = await self.client.request(
                    "PUT", f"/canvas/boards/{quote(board_id, safe='')}", json_body=body
                )
            else:
                response = await self.client.request("POST", "/canvas/boards", json_body=body)
        except httpx.HTTPError as error:
            return error_result(f"Failed to save the board: {error}")
        if response.status_code >= 400:
            if board_id and response.status_code == 404:
                return error_result(
                    f"{_unknown_canvas_board(board_id)} To draw a new board, save without board."
                )
            message = error_text(response)
            if not board_id and response.status_code == 409:
                return error_result(
                    f"The canvas has no room for another board ({message}). Remove one with "
                    f"{REMOVE_CANVAS_BOARD_TOOL_NAME}, then save this board again."
                )
            return error_result(
                f"Failed to save the board: {message} (HTTP {response.status_code})"
            )
        board = _canvas_board(response)
        version = board.get("version") if board else None
        if board is None or isinstance(version, bool) or not isinstance(version, int):
            return error_result(
                "The canvas took the board, but its answer could not be read. Check the board "
                f"with {GET_CANVAS_TOOL_NAME} before saving it again."
            )
        # The session's cards read the board from this first line (``parseSavedCanvasBoard`` in
        # packages/shared/src/canvas/tools.ts), so a name with line breaks is put on one line.
        saved_name = " ".join(str(board.get("name") or name).split()) or "(unnamed)"
        return text_result(
            f"Saved board {board['id']} (version {version}): {saved_name}\n"
            f"Shown {_canvas_frame(board)} on the canvas."
        )

    async def get_canvas(self, args: Mapping[str, Any]) -> ToolResult:
        board_id = str(args.get("board") or "").strip()
        include_html = bool(args.get("include_html"))
        try:
            if board_id:
                return await self._canvas_board_detail(board_id, include_html)
            return await self._canvas_overview(include_html)
        except httpx.HTTPError as error:
            return error_result(f"Failed to read the canvas: {error}")

    async def _canvas_overview(self, include_html: bool) -> ToolResult:
        response = await self.client.request("GET", "/canvas")
        if response.status_code >= 400:
            return error_result(
                f"Failed to read the canvas: {error_text(response)} (HTTP {response.status_code})"
            )
        state = _json_object(response)
        listed = state.get("boards")
        if not isinstance(listed, list):
            return error_result("The canvas's answer could not be read as a list of boards.")
        boards = _canvas_reading_order([board for board in listed if isinstance(board, Mapping)])
        if not boards:
            return text_result(
                f"The canvas has no boards. Draw one with {SAVE_CANVAS_BOARD_TOOL_NAME}."
            )
        lines = [
            f"{len(boards)} board(s) on the canvas, in reading order (rows top to bottom, then "
            "left to right):",
            "",
        ]
        for board in boards:
            lines.extend(_format_canvas_board(board, "  "))
        comments = [
            comment for comment in state.get("comments") or [] if isinstance(comment, Mapping)
        ]
        lines.append("")
        if comments:
            lines.append(f"{len(comments)} comment(s) on the boards' current versions:")
            for comment in comments:
                lines.extend(_format_canvas_comment(comment))
        else:
            lines.append("No comments on the boards' current versions.")
        if include_html:
            lines.extend(["", "HTML is read one board at a time: pass board with include_html."])
        return text_result("\n".join(lines))

    async def _canvas_board_detail(self, board_id: str, include_html: bool) -> ToolResult:
        response = await self.client.request("GET", f"/canvas/boards/{quote(board_id, safe='')}")
        if response.status_code == 404:
            return error_result(_unknown_canvas_board(board_id))
        if response.status_code >= 400:
            return error_result(
                f"Failed to read the board: {error_text(response)} (HTTP {response.status_code})"
            )
        board = _canvas_board(response)
        if board is None:
            return error_result("The canvas's answer could not be read as a board.")
        lines = _format_canvas_board(board)
        if include_html:
            lines.extend(["", "HTML:", str(board.get("html") or "")])
        else:
            lines.extend(["", "Pass include_html to read the board's HTML."])
        return text_result("\n".join(lines))

    async def remove_canvas_board(self, args: Mapping[str, Any]) -> ToolResult:
        board_id = str(args.get("board") or "").strip()
        if not board_id:
            return error_result(
                f"{REMOVE_CANVAS_BOARD_TOOL_NAME} requires board: the id of the board to remove."
            )
        try:
            response = await self.client.request(
                "DELETE", f"/canvas/boards/{quote(board_id, safe='')}"
            )
        except httpx.HTTPError as error:
            return error_result(f"Failed to remove the board: {error}")
        if response.status_code == 404:
            return error_result(_unknown_canvas_board(board_id))
        if response.status_code >= 400:
            return error_result(
                f"Failed to remove the board: {error_text(response)} (HTTP {response.status_code})"
            )
        return text_result(f'Removed board "{board_id}" and its comments from the canvas.')


def _ask_user_problem(questions: Any) -> str | None:
    """What is wrong with ``ask-user``'s questions, or ``None`` when the card can show them."""
    if not isinstance(questions, list) or not questions:
        return "questions must be a non-empty list."
    if len(questions) > ASK_USER_MAX_QUESTIONS:
        return f"ask at most {ASK_USER_MAX_QUESTIONS} questions at once."
    for number, question in enumerate(questions, start=1):
        if not isinstance(question, Mapping):
            return f"question {number} must be an object."
        text = question.get("question")
        if not isinstance(text, str) or not text.strip():
            return f"question {number} needs its question text."
        options = question.get("options")
        if (
            not isinstance(options, list)
            or not ASK_USER_MIN_OPTIONS <= len(options) <= ASK_USER_MAX_OPTIONS
        ):
            return (
                f"question {number} needs {ASK_USER_MIN_OPTIONS} to {ASK_USER_MAX_OPTIONS} options; "
                "the user can always type their own answer instead."
            )
        for option in options:
            label = option.get("label") if isinstance(option, Mapping) else None
            if not isinstance(label, str) or not label.strip():
                return f"every option of question {number} needs a label."
        multi_select = question.get("multiSelect")
        if multi_select is not None and not isinstance(multi_select, bool):
            return f"question {number}'s multiSelect must be true or false."
    return None


def build_tools(client: ControlPlaneToolClient) -> list[ToolDefinition]:
    """Shared definitions, gated on the session's repository and notification settings."""
    handlers = OpenInspectTools(client)
    config = client.config
    tools: list[ToolDefinition] = []

    tools.append(
        ToolDefinition(
            "spawn-child",
            "Start a child session: a separate agent session that works in the background in its own "
            "checkout of the repository, so it never touches your files and you never wait for it. "
            "Use it when the user asks for work to be delegated to other sessions, whatever they call "
            "them: child sessions, subsessions, background, delegate or worktree sessions, or asking "
            "you to be an orchestrator. That request covers the whole task: spawn, follow up and "
            "replace children as the work needs without asking again. Never start one the user has "
            "not asked for, and merely mentioning, comparing, or rejecting child sessions is not "
            "asking. DO NOT use it for 'sub-agent', 'subagent' or 'subtask' requests; use the Agent "
            "tool for those in-process delegations instead. The child inherits the repository's base "
            "branch and where you run (on the user's computer if you do), not your uncommitted work "
            "or conversation context. After spawning, tell the user what you started and end your "
            "turn: do not sleep, wait, or run anything long, so you can answer the user at any time "
            "while the children work. Archiving this session archives its owned children. Choose the "
            "child's kind: 'owned' when the "
            "child does work for you (its final reply arrives as your next message when it finishes "
            "a run, and it is listed under this session), or 'handoff' when the user asked for "
            "separate work of their own (it appears in their session list and nothing comes back). "
            "Returns a child ID; do not poll for an owned child's result.",
            {
                "type": "object",
                "properties": {
                    "title": {
                        "type": "string",
                        "description": "Short title describing the child session (shown in the UI).",
                    },
                    "prompt": {
                        "type": "string",
                        "description": "Detailed instructions for the child agent. Be specific — the child has no context beyond what you provide here.",
                    },
                    "model": {
                        "type": "string",
                        "description": "Override the LLM model for the child, in 'provider/model' format. Defaults to the parent's model. The child runs on the parent's harness, so only models that harness supports are accepted.",
                    },
                    "reasoning": {
                        "type": "string",
                        "description": "Override the reasoning effort for the child ('none', 'low', 'medium', 'high', 'xhigh', 'max'; use 'xhigh', not 'x-high'). Defaults to the parent's.",
                    },
                    "kind": {
                        "type": "string",
                        "enum": list(CHILD_KINDS),
                        "description": "'owned': works for you and its result is sent back to you automatically. 'handoff': belongs to the user from the start and reports nothing back.",
                    },
                },
                "required": ["title", "prompt", "kind"],
            },
            handlers.spawn_child,
        )
    )
    tools.append(
        ToolDefinition(
            "send-child-prompt",
            "Send a prompt to a direct child session you spawned earlier: a correction, an answer, or "
            "its next step. It runs after the child's current work; set interrupt to stop that work "
            "and take over now. An owned child's result arrives on its own when that run ends.",
            {
                "type": "object",
                "properties": {
                    "childId": {
                        "type": "string",
                        "description": "The child ID (from spawn-child or get-child-status).",
                    },
                    "prompt": {
                        "type": "string",
                        "description": "The follow-up instructions for the child.",
                    },
                    "interrupt": {
                        "type": "boolean",
                        "description": "Stop what the child is doing and run this prompt next. Its checkout and conversation are kept. Use it when the child is going the wrong way; omit it to let the current work finish.",
                    },
                },
                "required": ["childId", "prompt"],
            },
            handlers.send_child_prompt,
        )
    )
    tools.append(
        ToolDefinition(
            "cancel-child",
            "Cancel a running child session only when the user requests it or the work is clearly "
            "obsolete. Do not cancel because a child is slow, the parent is finished, or as cleanup. "
            "Nested children are cancelled by default, deepest first. The child's sandbox will be "
            "stopped and its status set to cancelled. If the child still has owned children running, "
            "the cancel is refused until you confirm with force.",
            {
                "type": "object",
                "properties": {
                    "childId": {
                        "type": "string",
                        "description": "The child ID to cancel (from spawn-child or get-child-status).",
                    },
                    "cancelNested": {
                        "type": "boolean",
                        "description": "Whether to also cancel all nested child sessions. Defaults to true.",
                    },
                    "force": {
                        "type": "boolean",
                        "description": "Confirm cancelling a child whose own owned children are still running. Set only after a cancel was refused for that reason.",
                    },
                },
                "required": ["childId"],
            },
            handlers.cancel_child,
        )
    )
    tools.append(
        ToolDefinition(
            "release-child",
            "Hand an owned child session to the user: it becomes their own session, appears in their "
            "session list, and its results stop coming back to you. Use it when the user wants to "
            "continue the child's work themselves, or the work turned out to be theirs rather than "
            "a step of your task.",
            {
                "type": "object",
                "properties": {
                    "childId": {
                        "type": "string",
                        "description": "The child ID to release (from spawn-child or get-child-status).",
                    },
                },
                "required": ["childId"],
            },
            handlers.release_child,
        )
    )
    tools.append(
        ToolDefinition(
            "get-child-status",
            "Check on child sessions' progress. An owned child's result already arrives on its own as "
            "a message when it finishes a run, so do not poll for it. Without a childId, lists all "
            "child sessions with summary counts and owner. With a childId, returns details. Set "
            "includeResponse to read the child's full final response (for example when a forwarded "
            "result was cut). Set includeTrajectory for a paginated persisted event trajectory.",
            {
                "type": "object",
                "properties": {
                    "childId": {
                        "type": "string",
                        "description": "Specific child ID to get details for. Omit to list all child sessions.",
                    },
                    "includeResponse": {
                        "type": "boolean",
                        "description": "Include the child's final assistant response when available.",
                    },
                    "includeTrajectory": {
                        "type": "boolean",
                        "description": "Include a persisted child event trajectory page.",
                    },
                    "trajectoryLimit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 1000,
                        "description": "Maximum trajectory events to retrieve when includeTrajectory is true.",
                    },
                    "trajectoryCursor": {
                        "type": "string",
                        "description": "Cursor returned by a previous trajectory page.",
                    },
                    "includeEventData": {
                        "type": "boolean",
                        "description": "Include raw JSON payloads for each trajectory event.",
                    },
                },
            },
            handlers.get_child_status,
        )
    )
    tools.append(
        ToolDefinition(
            ASK_USER_TOOL_NAME,
            "Ask the user multiple-choice questions when you need their decision to continue well: "
            "choosing between approaches, a requirement you cannot infer, or a confirmation before "
            "something hard to undo. Do not ask what you can find out from the code or tools. The "
            "user sees a card, answers with a click or types their own answer, and does not see "
            "your other output until they look for it, so make each question self-contained. "
            "After calling this, end your turn immediately; the answer arrives as your next "
            "message.",
            {
                "type": "object",
                "properties": {
                    "questions": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": ASK_USER_MAX_QUESTIONS,
                        "description": "The questions, asked together and answered together.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "question": {
                                    "type": "string",
                                    "description": "The complete question, ending with a question mark.",
                                },
                                "options": {
                                    "type": "array",
                                    "minItems": ASK_USER_MIN_OPTIONS,
                                    "maxItems": ASK_USER_MAX_OPTIONS,
                                    "description": "The choices. Do not add an 'Other' option: the user can always type their own answer.",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "label": {
                                                "type": "string",
                                                "description": "The choice in a few words.",
                                            },
                                            "description": {
                                                "type": "string",
                                                "description": "What choosing it means, or its trade-off.",
                                            },
                                        },
                                        "required": ["label"],
                                    },
                                },
                                "multiSelect": {
                                    "type": "boolean",
                                    "description": "Allow choosing several options. Defaults to false.",
                                },
                            },
                            "required": ["question", "options"],
                        },
                    },
                },
                "required": ["questions"],
            },
            handlers.ask_user,
        )
    )
    tools.append(
        ToolDefinition(
            "send-message",
            "Send a short message to another ongoing session, addressed by its session id (a "
            "message you received names its sender's id; the user may give you others). Delivery "
            "is automatic: the message waits in that session's queue while its agent is busy and "
            "starts its next turn when it is idle. Never wait or poll for a reply; carry on with "
            "your own work, and a reply, if any, arrives on its own as a message to you. Use it to "
            "share information another session needs, not to hand out new work. If you are an "
            "owned child session, do not message your parent: your final reply reaches it "
            "automatically at the end of each run (set urgent only if it must know something "
            "before you finish, such as a question that blocks you; address it as 'parent'). "
            "Messages between the same two sessions are capped per hour; if a "
            "send is refused for that, stop and ask the user.",
            {
                "type": "object",
                "properties": {
                    "sessionId": {
                        "type": "string",
                        "description": "The id of the session to message, as a received message or the user gave it, or 'parent' for the session that spawned this one.",
                    },
                    "text": {
                        "type": "string",
                        "description": "The message, as plain text, at most 16 KiB. The recipient has none of your context, so say what it needs to know.",
                    },
                    "urgent": {
                        "type": "boolean",
                        "description": "Only for an owned child messaging its own parent before its run ends. Omit otherwise.",
                    },
                    "messageId": {
                        "type": "string",
                        "description": "Only when retrying a send whose result was lost: the Message ID that attempt reported, so it is delivered once.",
                    },
                },
                "required": ["sessionId", "text"],
            },
            handlers.send_message,
        )
    )
    if config.has_repository:
        tools.append(
            ToolDefinition(
                "create-pull-request",
                "Create a pull request for the committed changes. DO NOT use 'gh' CLI - use this tool "
                "instead. It handles git push and PR creation automatically with pre-configured "
                "authentication. You MUST provide a descriptive title and body that explain what changes "
                "were made. Call this after committing your changes. Calling it again from the same "
                "branch updates that branch's open pull request with your latest commits. To open a "
                "separate, additional pull request (including stacked PRs), create a new branch with "
                "'git checkout -b', commit, and call this tool again.",
                {
                    "type": "object",
                    "properties": {
                        "title": {
                            "type": "string",
                            "description": "Title of the pull request. Should be concise and descriptive of the changes made.",
                        },
                        "body": {
                            "type": "string",
                            "description": "Body/description of the pull request. Explain what changes were made and why. Use markdown formatting for clarity.",
                        },
                        "baseBranch": {
                            "type": "string",
                            "description": "Target branch to merge into. Defaults to the session's base branch. For a stacked pull request, pass the head branch of the pull request you are stacking on.",
                        },
                        "repo": {
                            "type": "string",
                            "description": 'Target repository as "owner/name". Required when the session spans multiple repositories; may be omitted for single-repository sessions.',
                        },
                        "draft": {
                            "type": "boolean",
                            "description": "Whether to open the pull request as a draft. Set to true only when the user explicitly asks for a draft; otherwise omit this field.",
                        },
                    },
                    "required": ["title", "body"],
                },
                handlers.create_pull_request,
            )
        )
    if config.slack_notify_enabled:
        tools.append(
            ToolDefinition(
                "slack-notify",
                "Post a message to a Slack channel that the user has authorized. Use this only when the "
                "user has explicitly asked you to notify Slack — this is an externally-visible action that "
                "other humans will see. The user must tell you which channel; do not guess. The bot must "
                "already be invited to the channel; if you get channel_not_found_or_forbidden, ask the user "
                "to invite the bot. Plain text + Slack mrkdwn formatting only. The server attaches the "
                "attribution footer and View Session button — do not fabricate them.",
                {
                    "type": "object",
                    "properties": {
                        "channel": {
                            "type": "string",
                            "description": "Target channel as either a channel ID (e.g. C01ABC) or the channel name as the user said it (e.g. ops or #ops).",
                        },
                        "text": {
                            "type": "string",
                            "description": "Message body. Plain text + Slack mrkdwn. No interactive elements.",
                        },
                        "thread_ts": {
                            "type": "string",
                            "description": "Optional Slack thread timestamp to reply within an existing thread.",
                        },
                        "reason": {
                            "type": "string",
                            "description": "Optional short note explaining why you are posting. Recorded server-side for audit; not shown in Slack.",
                        },
                    },
                    "required": ["channel", "text"],
                },
                handlers.slack_notify,
            )
        )
    tools.append(
        ToolDefinition(
            "upload-media",
            "Upload a screenshot (.png, .jpg, .jpeg, .webp) or a screen recording (.mp4, with "
            "artifactType 'video') from the sandbox filesystem so it appears in the session timeline. "
            "Use it after capturing media you want the user to see. For anything else, including a "
            f"video that is long or has sound, use {UPLOAD_FILE_TOOL_NAME}.",
            {
                "type": "object",
                "properties": {
                    "filePath": {
                        "type": "string",
                        "description": "Absolute path of the file to upload.",
                    },
                    "artifactType": {
                        "type": "string",
                        "enum": ["screenshot", "video"],
                        "description": "Defaults to screenshot; .mp4 files require video.",
                    },
                    "caption": {
                        "type": "string",
                        "description": "Caption shown with the media (required for video).",
                    },
                    "sourceUrl": {
                        "type": "string",
                        "description": "URL the media was captured from, if any.",
                    },
                    "endUrl": {
                        "type": "string",
                        "description": "URL at the end of a recording, if any.",
                    },
                    "fullPage": {"type": "boolean"},
                    "annotated": {"type": "boolean"},
                    "viewport": {
                        "type": "object",
                        "description": "Viewport size of a screenshot, in pixels.",
                        "properties": {
                            "width": {"type": "integer"},
                            "height": {"type": "integer"},
                        },
                        "required": ["width", "height"],
                    },
                    "durationMs": {"type": "integer", "description": "Video only (required)."},
                    "recordingStartedAt": {
                        "type": "integer",
                        "description": "Video only (required): epoch milliseconds.",
                    },
                    "recordingEndedAt": {
                        "type": "integer",
                        "description": "Video only (required): epoch milliseconds.",
                    },
                    "dimensions": {
                        "type": "object",
                        "description": "Video only (required): frame size in pixels.",
                        "properties": {
                            "width": {"type": "integer"},
                            "height": {"type": "integer"},
                        },
                        "required": ["width", "height"],
                    },
                    "truncated": {"type": "boolean", "description": "Video only."},
                    "hasAudio": {
                        "type": "boolean",
                        "enum": [False],
                        "description": "Video only. Audio tracks are not supported.",
                    },
                },
                "required": ["filePath"],
            },
            handlers.upload_media,
        )
    )
    tools.append(
        ToolDefinition(
            UPLOAD_FILE_TOOL_NAME,
            "Give the user a file from the sandbox to download on any device, including their phone. "
            "It takes any type of file up to 2 GB: a video with sound, an archive, a PDF, an app "
            "build. Use it when the user asks for a file or a deliverable is not something to "
            "commit. It appears in the session with a download button; the sandbox's own files are "
            "not reachable otherwise. Upload only finished files, once each. For a phone, encode "
            "video as H.264 MP4.",
            {
                "type": "object",
                "properties": {
                    "filePath": {
                        "type": "string",
                        "description": "Absolute path of the file. Its name is the name the user downloads.",
                    },
                    "caption": {
                        "type": "string",
                        "description": "Short note on what the file is, shown with it.",
                    },
                },
                "required": ["filePath"],
            },
            handlers.upload_file,
        )
    )
    canvas_dir = canvas_scratch_dir()
    tools.append(
        ToolDefinition(
            SAVE_CANVAS_BOARD_TOOL_NAME,
            _save_canvas_board_description(canvas_dir),
            {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": f"Path of the board's HTML file. A relative path is taken from {canvas_dir}.",
                    },
                    "name": {
                        "type": "string",
                        "description": "What the board shows, for example 'Settings · Empty state'. Required for a new board; when changing a board, pass it only to rename the board.",
                    },
                    "board": {
                        "type": "string",
                        "description": f"Id of the board to change, from an earlier save or {GET_CANVAS_TOOL_NAME}. Omit to draw a new board.",
                    },
                    "width": {
                        "type": "integer",
                        "description": "Width of the board's frame in pixels. A new board without one gets a desktop screen's; a changed board keeps its own.",
                    },
                    "height": {
                        "type": "integer",
                        "description": "Height of the board's frame in pixels. A new board without one gets a desktop screen's; a changed board keeps its own.",
                    },
                    "x": {
                        "type": "integer",
                        "description": "Left edge of the board on the canvas, in pixels. Omit x and y for a new board to place it beside the others.",
                    },
                    "y": {
                        "type": "integer",
                        "description": "Top edge of the board on the canvas, in pixels. Boards with the same y form a row.",
                    },
                    "starts": {
                        "type": "array",
                        "description": "Named start points of a clickable board. The user picks one to play the board from; the board opens with that start point's hash.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "name": {
                                    "type": "string",
                                    "description": "The start point in a few words, for example 'Signed out'.",
                                },
                                "hash": {
                                    "type": "string",
                                    "description": "The URL hash the page reads on load, for example '#signed-out'. Omit to start the page as it loads.",
                                },
                            },
                            "required": ["name"],
                        },
                    },
                },
                "required": ["path"],
            },
            handlers.save_canvas_board,
        )
    )
    tools.append(
        ToolDefinition(
            GET_CANVAS_TOOL_NAME,
            "Read the session's design canvas: its boards in reading order (rows top to bottom, "
            "then left to right) with id, name, size, position, version and start points, and the "
            "comments people left on the boards' current versions. Pass board to read one board, "
            "and include_html to read that board's current HTML as well. Use it to find a board's "
            "id, to read the board a comment names, and to check a board's version before "
            "changing it.",
            {
                "type": "object",
                "properties": {
                    "board": {
                        "type": "string",
                        "description": "Id of one board to read. Omit to list every board and the comments.",
                    },
                    "include_html": {
                        "type": "boolean",
                        "description": "With board, also return that board's current HTML. Defaults to false.",
                    },
                },
            },
            handlers.get_canvas,
        )
    )
    tools.append(
        ToolDefinition(
            REMOVE_CANVAS_BOARD_TOOL_NAME,
            "Remove a board and its comments from the session's design canvas. Use it for a board "
            "the user no longer wants, or to make room when the canvas is full. A removed board "
            "cannot be brought back.",
            {
                "type": "object",
                "properties": {
                    "board": {
                        "type": "string",
                        "description": f"Id of the board to remove, from an earlier save or {GET_CANVAS_TOOL_NAME}.",
                    },
                },
                "required": ["board"],
            },
            handlers.remove_canvas_board,
        )
    )
    tools.append(
        ToolDefinition(
            REFRESH_SECRETS_TOOL_NAME,
            "Reload the session's secrets (the environment variables configured in Settings for "
            "the workspace, team, repository or environment) into this sandbox without "
            "restarting it. Use it when the user says they added or changed a secret, or when a "
            "command fails because a secret it needs is missing or out of date. Afterwards every "
            "new shell command sees the current values; processes already running keep theirs "
            "until restarted. The result lists names only, never values.",
            {"type": "object", "properties": {}},
            handlers.refresh_secrets,
        )
    )
    memory = MemoryTools(client)
    tools.extend(
        ToolDefinition(
            spec["name"],
            spec["description"],
            spec["inputSchema"],
            functools.partial(memory.execute, spec),
        )
        for spec in MEMORY_TOOL_SPECS
    )
    return tools
