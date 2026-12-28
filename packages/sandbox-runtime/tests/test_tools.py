"""Shared sandbox tool definitions and vendor-neutral handlers."""

import json
import re
from pathlib import Path
from unittest.mock import MagicMock

import httpx
import pytest
from jsonschema import ValidationError, validate

from sandbox_runtime.event_size import MAX_EVENT_BYTES, event_size_bytes
from sandbox_runtime.harness.tool_results import ToolResult
from sandbox_runtime.harness.tools import (
    CANVAS_BOARD_HTML_MAX_BYTES,
    GET_CANVAS_TOOL_NAME,
    PULL_REQUEST_TIMEOUT_SECONDS,
    REMOVE_CANVAS_BOARD_TOOL_NAME,
    SAVE_CANVAS_BOARD_TOOL_NAME,
    ControlPlaneToolClient,
    OpenInspectTools,
    ToolServerConfig,
    build_tools,
)
from sandbox_runtime.paths import LOCAL_SANDBOX_ENV_VAR, STATE_DIR_ENV_VAR
from tests.event_forwarder_fakes import make_forwarder, open_ws, sent_events
from tests.noop_models import NOOP_MODEL_REF


def _tools(tmp_path: Path, handler, **config_overrides):
    seen: list[httpx.Request] = []

    def transport_handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    manifest = tmp_path / "manifest.json"
    manifest.write_text(
        json.dumps(
            {
                "repositories": [
                    {"owner": "acme", "name": "web", "path": str(tmp_path / "web")},
                ]
            }
        )
    )
    config = ToolServerConfig(
        control_plane_url="https://cp.example",
        session_id="s1",
        auth_token="tok",
        repo_manifest_path=manifest,
        has_repository=config_overrides.get("has_repository", True),
        slack_notify_enabled=config_overrides.get("slack_notify_enabled", False),
    )
    client = ControlPlaneToolClient(
        config, MagicMock(), httpx.AsyncClient(transport=httpx.MockTransport(transport_handler))
    )
    return OpenInspectTools(client), seen


def _text(result: ToolResult) -> str:
    return result.text


@pytest.mark.asyncio
async def test_spawn_child_posts_to_children_with_the_sandbox_token(tmp_path: Path) -> None:
    tools, seen = _tools(
        tmp_path,
        lambda _r: httpx.Response(201, json={"sessionId": "child-1", "kind": "owned"}),
    )
    result = await tools.spawn_child(
        {"title": "t", "prompt": "p", "reasoning": "high", "kind": "owned"}
    )

    request = seen[0]
    assert str(request.url) == "https://cp.example/sessions/s1/children"
    assert request.headers["Authorization"] == "Bearer tok"
    assert json.loads(request.content) == {
        "title": "t",
        "prompt": "p",
        "kind": "owned",
        "reasoningEffort": "high",
    }
    text = _text(result)
    assert "Child ID: child-1" in text
    assert "Kind:    OWNED" in text
    assert "arrives on its own" in text


@pytest.mark.asyncio
async def test_spawn_child_tells_the_agent_a_handoff_reports_nothing_back(tmp_path: Path) -> None:
    tools, seen = _tools(
        tmp_path,
        lambda _r: httpx.Response(201, json={"sessionId": "child-1", "kind": "handoff"}),
    )
    text = _text(await tools.spawn_child({"title": "t", "prompt": "p", "kind": "handoff"}))
    assert json.loads(seen[0].content)["kind"] == "handoff"
    assert "Kind:    HANDOFF" in text
    assert "nothing is reported back" in text


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", [None, "", "mine"])
async def test_spawn_child_requires_a_kind(tmp_path: Path, kind) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(201, json={"sessionId": "c"}))
    args = {"title": "t", "prompt": "p"} | ({} if kind is None else {"kind": kind})
    result = await tools.spawn_child(args)
    assert result.is_error is True
    assert "requires kind" in _text(result)
    assert seen == []


@pytest.mark.asyncio
async def test_spawn_child_explains_a_depth_limit(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(403, json={"error": "depth exceeded"}))
    result = await tools.spawn_child({"title": "t", "prompt": "p", "kind": "owned"})
    assert "depth exceeded" in _text(result)


@pytest.mark.asyncio
@pytest.mark.parametrize("interrupted", [True, False])
async def test_send_child_prompt_can_interrupt_the_child(tmp_path: Path, interrupted: bool) -> None:
    tools, seen = _tools(
        tmp_path,
        lambda _r: httpx.Response(200, json={"messageId": "m-1", "interrupted": interrupted}),
    )
    result = await tools.send_child_prompt({"childId": "c", "prompt": "Stop", "interrupt": True})
    assert json.loads(seen[0].content) == {"content": "Stop", "interrupt": True}
    assert ("current work was stopped" in _text(result)) is interrupted

    await tools.send_child_prompt({"childId": "c", "prompt": "Next"})
    assert json.loads(seen[1].content) == {"content": "Next"}


@pytest.mark.asyncio
async def test_release_child_posts_to_the_release_route(tmp_path: Path) -> None:
    tools, seen = _tools(
        tmp_path,
        lambda _r: httpx.Response(
            200, json={"sessionId": "c 1", "childKind": "handoff", "changed": True}
        ),
    )
    result = await tools.release_child({"childId": "c 1"})
    assert seen[0].method == "POST"
    assert seen[0].url.raw_path == b"/sessions/s1/children/c%201/release"
    assert "now belongs to the user" in _text(result)


@pytest.mark.asyncio
async def test_release_child_reports_an_already_released_child(tmp_path: Path) -> None:
    tools, _ = _tools(
        tmp_path,
        lambda _r: httpx.Response(
            200, json={"sessionId": "c", "childKind": "handoff", "changed": False}
        ),
    )
    assert "already belongs to the user" in _text(await tools.release_child({"childId": "c"}))


def _receipt(delivery: str = "started", deduplicated: bool = False) -> dict:
    return {
        "messageId": "recipient-msg",
        "delivery": delivery,
        "deduplicated": deduplicated,
        "recipient": {"id": "s2", "title": "Fix the API"},
    }


@pytest.mark.asyncio
async def test_send_message_posts_from_its_own_session_with_a_fresh_id(tmp_path: Path) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json=_receipt()))
    result = await tools.send_message({"sessionId": "s2", "text": "Schema changed."})

    request = seen[0]
    assert str(request.url) == "https://cp.example/sessions/s1/send-message"
    assert request.headers["Authorization"] == "Bearer tok"
    body = json.loads(request.content)
    assert body["targetSessionId"] == "s2"
    assert body["content"] == "Schema changed."
    assert len(body["messageId"]) == 32
    assert "urgent" not in body
    text = _text(result)
    assert 'Message delivered to "Fix the API" (s2)' in text
    assert f"Message ID: {body['messageId']}" in text
    assert "Do not wait for a reply" in text


@pytest.mark.asyncio
async def test_send_message_reports_queued_and_repeated_deliveries(tmp_path: Path) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json=_receipt("queued")))
    queued = await tools.send_message(
        {"sessionId": "s2", "text": "hi", "urgent": True, "messageId": "m-1"}
    )
    assert "Message queued for" in _text(queued)
    assert json.loads(seen[0].content) == {
        "targetSessionId": "s2",
        "content": "hi",
        "messageId": "m-1",
        "urgent": True,
    }

    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200, json=_receipt(deduplicated=True)))
    repeated = await tools.send_message({"sessionId": "s2", "text": "hi", "messageId": "m-1"})
    assert "already delivered" in _text(repeated)


@pytest.mark.asyncio
async def test_send_message_relays_a_refusal_and_offers_a_safe_retry(tmp_path: Path) -> None:
    tools, _ = _tools(
        tmp_path,
        lambda _r: httpx.Response(
            409,
            json={
                "error": "You are an owned child of that session",
                "code": "session_message_owned_child_to_parent",
            },
        ),
    )
    refused = await tools.send_message({"sessionId": "parent", "text": "done"})
    assert refused.is_error is True
    assert "owned child" in _text(refused)

    def unreachable(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    tools, _ = _tools(tmp_path, unreachable)
    lost = await tools.send_message({"sessionId": "s2", "text": "hi", "messageId": "m-9"})
    assert lost.is_error is True
    assert 'messageId "m-9"' in _text(lost)


@pytest.mark.asyncio
async def test_send_message_requires_a_target_and_text(tmp_path: Path) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json=_receipt()))
    assert (await tools.send_message({"text": "hi"})).is_error is True
    assert (await tools.send_message({"sessionId": "s2", "text": "  "})).is_error is True
    assert seen == []


@pytest.mark.asyncio
async def test_release_child_explains_an_unknown_child(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(404, json={"error": "nope"}))
    result = await tools.release_child({"childId": "c"})
    assert result.is_error is True
    assert "not found" in _text(result)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "args,body",
    [
        ({"childId": "c"}, {"cancelNested": True}),
        ({"childId": "c", "force": True}, {"cancelNested": True, "force": True}),
    ],
)
async def test_cancel_child_sends_force_only_when_confirmed(tmp_path: Path, args, body) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={"status": "cancelled"}))
    await tools.cancel_child(args)
    assert json.loads(seen[0].content) == body


@pytest.mark.asyncio
async def test_get_child_status_lists_children(tmp_path: Path) -> None:
    tools, _ = _tools(
        tmp_path,
        lambda _r: httpx.Response(
            200,
            json={
                "children": [
                    {"id": "c1", "status": "active", "title": "one", "createdAt": 0},
                    {"id": "c2", "status": "completed", "title": None, "createdAt": 0},
                ]
            },
        ),
    )
    envelope = json.loads(_text(await tools.get_child_status({})))
    assert envelope["version"] == 1
    assert envelope["kind"] == "list"
    assert [child["id"] for child in envelope["children"]] == ["c1", "c2"]
    text = envelope["agentMessage"]
    assert text.startswith("2 child session(s): 1 running, 0 pending, 1 done, 0 failed")
    assert "[RUNNING] c1" in text
    assert "(untitled)" in text


@pytest.mark.asyncio
async def test_get_child_status_detail_builds_the_include_query(tmp_path: Path) -> None:
    tools, seen = _tools(
        tmp_path,
        # The ``ChildSessionDetail`` envelope the control plane returns.
        lambda _r: httpx.Response(
            200,
            json={
                "session": {
                    "id": "c 1",
                    "title": "one",
                    "status": "completed",
                    "repoOwner": "acme",
                    "repoName": "web",
                    "branchName": "feature/x",
                    "model": NOOP_MODEL_REF,
                    "createdAt": 1_700_000_000_000,
                    "updatedAt": 1_700_000_060_000,
                },
                "sandbox": {"status": "stopped"},
                "artifacts": [{"type": "pr", "url": "https://gh/pr/7", "metadata": None}],
                "recentEvents": [
                    {"type": "token", "data": {"content": "hello"}, "createdAt": 1_700_000_000_000}
                ],
                "finalResponse": {"success": True, "textContent": "done"},
                "trajectory": {"events": [], "hasMore": True, "cursor": "abc"},
            },
        ),
    )
    text = _text(
        await tools.get_child_status(
            {
                "childId": "c 1",
                "includeResponse": True,
                "includeTrajectory": True,
                "trajectoryLimit": 5,
            }
        )
    )
    envelope = json.loads(text)
    assert envelope["version"] == 1
    assert envelope["kind"] == "detail"
    assert envelope["session"]["repoOwner"] == "acme"
    assert envelope["finalResponse"] == {"success": True, "textContent": "done"}
    assert envelope["hasUnfinishedPrompt"] is False
    text = envelope["agentMessage"]
    assert seen[0].url.raw_path.startswith(b"/sessions/s1/children/c%201")
    assert seen[0].url.params["include"] == "result,trajectory"
    assert seen[0].url.params["trajectoryLimit"] == "5"
    assert "  Status: DONE" in text
    assert "  Title: one" in text
    assert "  Branch: feature/x" in text
    assert "  Sandbox: stopped" in text
    assert "PR: https://gh/pr/7" in text
    assert "Final response:" in text
    assert "(see finalResponse.textContent)" in text
    assert "Recent events:" in text and "token: hello" in text
    assert 'Re-run with trajectoryCursor="abc"' in text


@pytest.mark.asyncio
async def test_get_child_status_detail_forwards_the_cursor_and_ends_when_none_remains(
    tmp_path: Path,
) -> None:
    tools, seen = _tools(
        tmp_path,
        lambda _r: httpx.Response(
            200,
            json={
                "session": {"id": "c1", "status": "active"},
                "artifacts": [],
                "recentEvents": [],
                "trajectory": {"events": [{"type": "tool_call", "createdAt": 0}], "hasMore": False},
            },
        ),
    )
    text = _text(
        await tools.get_child_status(
            {"childId": "c1", "includeTrajectory": True, "trajectoryCursor": "abc"}
        )
    )
    assert seen[0].url.params["trajectoryCursor"] == "abc"
    assert "Trajectory (1 events):" in json.loads(text)["agentMessage"]
    assert "trajectoryCursor=" not in text


@pytest.mark.asyncio
async def test_create_pull_request_targets_the_manifest_repository(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setattr("sandbox_runtime.harness.tools._current_branch", lambda _p: "feature/x")
    tools, seen = _tools(
        tmp_path,
        lambda _r: httpx.Response(
            200,
            json={
                "prNumber": 7,
                "prUrl": "https://gh/pr/7",
                "headBranch": "feature/x",
                "baseBranch": "main",
            },
        ),
    )
    result = json.loads(
        _text(await tools.create_pull_request({"title": "T", "body": "B", "repo": "ACME/web"}))
    )
    body = json.loads(seen[0].content)
    assert seen[0].url.path == "/sessions/s1/pr"
    assert body["repoOwner"] == "acme" and body["repoName"] == "web"
    assert body["headBranch"] == "feature/x"
    assert result["kind"] == "created" and result["prNumber"] == 7


@pytest.mark.asyncio
async def test_create_pull_request_reads_the_branch_from_the_sole_checkout(
    tmp_path: Path, monkeypatch
) -> None:
    asked: list[Path | None] = []

    def current_branch(path: Path | None) -> str:
        asked.append(path)
        return "feature/y"

    monkeypatch.setattr("sandbox_runtime.harness.tools._current_branch", current_branch)
    tools, seen = _tools(
        tmp_path, lambda _r: httpx.Response(200, json={"prNumber": 1, "prUrl": "u"})
    )
    await tools.create_pull_request({"title": "T", "body": "B"})

    # The bridge's own cwd is the workspace root, not the checkout.
    assert asked == [tmp_path / "web"]
    body = json.loads(seen[0].content)
    assert body["headBranch"] == "feature/y"
    # Absent optionals are absent, never JSON null: the route rejects null.
    assert set(body) == {"title", "body", "headBranch", "timestamp"}
    # A pull request waits for the push; the tool must outlast the server's budget.
    assert seen[0].extensions["timeout"]["read"] == PULL_REQUEST_TIMEOUT_SECONDS
    assert PULL_REQUEST_TIMEOUT_SECONDS > 360


@pytest.mark.asyncio
async def test_create_pull_request_forwards_explicit_optionals(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr("sandbox_runtime.harness.tools._current_branch", lambda _p: None)
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={"prNumber": 1}))
    await tools.create_pull_request(
        {"title": "T", "body": "B", "baseBranch": "develop", "draft": False}
    )
    body = json.loads(seen[0].content)
    assert body["baseBranch"] == "develop" and body["draft"] is False
    assert "headBranch" not in body


@pytest.mark.asyncio
async def test_create_pull_request_rejects_an_unknown_repo(tmp_path: Path) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={}))
    result = json.loads(
        _text(await tools.create_pull_request({"title": "T", "body": "B", "repo": "x/y"}))
    )
    assert result["kind"] == "failure"
    assert "not part of this session" in result["message"]
    assert seen == []


@pytest.mark.asyncio
async def test_slack_notify_maps_status_to_reason(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(404, json={"message": "no channel"}))
    envelope = json.loads(_text(await tools.slack_notify({"channel": "ops", "text": "hi"})))
    assert envelope["ok"] is False
    assert envelope["reason"] == "channel_not_found_or_forbidden"
    assert "no channel" in envelope["agentMessage"]


@pytest.mark.asyncio
async def test_upload_media_posts_multipart(tmp_path: Path) -> None:
    shot = tmp_path / "shot.png"
    shot.write_bytes(b"\x89PNG")
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={"artifactId": "a1"}))
    text = _text(await tools.upload_media({"filePath": str(shot), "caption": "c"}))
    assert seen[0].url.path == "/sessions/s1/media"
    assert seen[0].headers["content-type"].startswith("multipart/form-data")
    assert b'name="artifactType"' in seen[0].content
    assert "a1" in text


def _multipart_fields(request: httpx.Request) -> dict[str, str]:
    boundary = request.headers["content-type"].split("boundary=")[1].encode()
    fields: dict[str, str] = {}
    for part in request.content.split(b"--" + boundary)[1:-1]:
        head, _, value = part.strip(b"\r\n").partition(b"\r\n\r\n")
        if b"filename=" in head:
            continue
        name = head.split(b'name="')[1].split(b'"')[0].decode()
        fields[name] = value.decode()
    return fields


@pytest.mark.asyncio
async def test_upload_media_sends_sizes_as_json_objects(tmp_path: Path) -> None:
    shot = tmp_path / "shot.png"
    shot.write_bytes(b"\x89PNG")
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={"artifactId": "a1"}))
    await tools.upload_media(
        {"filePath": str(shot), "viewport": {"width": 1280, "height": 720}, "fullPage": True}
    )
    fields = _multipart_fields(seen[0])
    assert json.loads(fields["viewport"]) == {"width": 1280, "height": 720}
    assert fields["fullPage"] == "true"


@pytest.mark.asyncio
async def test_upload_media_video_carries_every_required_field(tmp_path: Path) -> None:
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"\x00\x00\x00\x18ftyp")
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={"artifactId": "v1"}))
    video = {
        "filePath": str(clip),
        "artifactType": "video",
        "caption": "Checkout flow",
        "durationMs": 4200,
        "recordingStartedAt": 1_700_000_000_000,
        "recordingEndedAt": 1_700_000_004_200,
        "dimensions": {"width": 1280, "height": 720},
    }
    text = _text(await tools.upload_media(video))
    fields = _multipart_fields(seen[0])
    assert fields["caption"] == "Checkout flow"
    assert fields["durationMs"] == "4200"
    assert json.loads(fields["dimensions"]) == {"width": 1280, "height": 720}
    assert fields["truncated"] == "false" and fields["hasAudio"] == "false"
    assert "v1" in text

    for missing in (
        "caption",
        "durationMs",
        "recordingStartedAt",
        "recordingEndedAt",
        "dimensions",
    ):
        seen.clear()
        args = {key: value for key, value in video.items() if key != missing}
        assert f"require {missing}" in _text(await tools.upload_media(args))
        assert seen == []

    seen.clear()
    text = _text(await tools.upload_media({**video, "hasAudio": True}))
    assert "do not support audio" in text
    assert seen == []


@pytest.mark.asyncio
async def test_upload_media_rejects_unsupported_files(tmp_path: Path) -> None:
    doc = tmp_path / "notes.txt"
    doc.write_text("x")
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={}))
    assert "only supports" in _text(await tools.upload_media({"filePath": str(doc)}))
    assert seen == []


_BOARD = {
    "id": "b1",
    "name": "Settings · Empty state",
    "x": 0,
    "y": 0,
    "width": 1440,
    "height": 900,
    "version": 1,
    "hasPrevious": False,
    "starts": [],
    "createdAt": 1_700_000_000_000,
    "updatedAt": 1_700_000_000_000,
}
_BOARD_HTML = "<main>Réglages</main>"
_SHARED_CANVAS_DIR = Path(__file__).parents[2] / "shared" / "src" / "canvas"


def _saved_board_line() -> re.Pattern[str]:
    """The pattern the session's cards read a saved board with (``parseSavedCanvasBoard``)."""
    source = (_SHARED_CANVAS_DIR / "tools.ts").read_text()
    pattern = re.search(r"const SAVED_BOARD_LINE = /(.+)/;", source)
    assert pattern, f"no SAVED_BOARD_LINE in {_SHARED_CANVAS_DIR / 'tools.ts'}"
    return re.compile(pattern.group(1))


def test_canvas_contracts_match_the_shared_package() -> None:
    limit = re.search(
        r"export const CANVAS_BOARD_HTML_MAX_BYTES = ([\d_]+);",
        (_SHARED_CANVAS_DIR / "schema.ts").read_text(),
    )
    assert limit, f"no CANVAS_BOARD_HTML_MAX_BYTES in {_SHARED_CANVAS_DIR / 'schema.ts'}"
    assert int(limit.group(1).replace("_", "")) == CANVAS_BOARD_HTML_MAX_BYTES
    names = re.findall(
        r'export const (\w+_TOOL_NAME) = "([^"]+)";', (_SHARED_CANVAS_DIR / "tools.ts").read_text()
    )
    assert dict(names) == {
        "SAVE_CANVAS_BOARD_TOOL_NAME": SAVE_CANVAS_BOARD_TOOL_NAME,
        "GET_CANVAS_TOOL_NAME": GET_CANVAS_TOOL_NAME,
        "REMOVE_CANVAS_BOARD_TOOL_NAME": REMOVE_CANVAS_BOARD_TOOL_NAME,
    }


def _board_file(tmp_path: Path, content: bytes = _BOARD_HTML.encode()) -> Path:
    path = tmp_path / "settings.html"
    path.write_bytes(content)
    return path


@pytest.mark.asyncio
async def test_save_canvas_board_creates_a_board_from_the_file(tmp_path: Path) -> None:
    tools, seen = _tools(
        tmp_path, lambda _r: httpx.Response(201, json={**_BOARD, "html": _BOARD_HTML})
    )
    starts = [{"name": "Signed out", "hash": "#signed-out"}, {"name": "Home"}]
    result = await tools.save_canvas_board(
        {
            "path": str(_board_file(tmp_path)),
            "name": " Settings · Empty state ",
            "width": 390,
            "height": 844,
            "starts": starts,
        }
    )

    request = seen[0]
    assert request.method == "POST"
    assert str(request.url) == "https://cp.example/sessions/s1/canvas/boards"
    assert request.headers["Authorization"] == "Bearer tok"
    # Absent optionals are absent: the route takes a strict object.
    assert json.loads(request.content) == {
        "name": "Settings · Empty state",
        "html": _BOARD_HTML,
        "width": 390,
        "height": 844,
        "starts": starts,
    }
    assert result.is_error is False
    first_line = result.text.split("\n", 1)[0]
    assert first_line == "Saved board b1 (version 1): Settings · Empty state"
    assert _saved_board_line().fullmatch(first_line)
    # The HTML stays out of the result, which is stored with the session's events.
    assert "Réglages" not in result.text


@pytest.mark.asyncio
async def test_save_canvas_board_changes_a_board_by_its_id(tmp_path: Path) -> None:
    saved = {**_BOARD, "id": "b/1", "version": 3, "name": "Settings\nFilled", "x": 1520}
    # A board under ``board`` reads the same as a bare one.
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json={"board": saved}))
    result = await tools.save_canvas_board(
        {"path": str(_board_file(tmp_path)), "board": "b/1", "x": 1520, "y": 0}
    )

    assert seen[0].method == "PUT"
    assert seen[0].url.raw_path == b"/sessions/s1/canvas/boards/b%2F1"
    assert json.loads(seen[0].content) == {"html": _BOARD_HTML, "x": 1520, "y": 0}
    assert result.is_error is False
    lines = result.text.split("\n")
    # The cards read only the first line, so the whole name is on it.
    assert lines[0] == "Saved board b/1 (version 3): Settings Filled"
    assert _saved_board_line().fullmatch(lines[0])
    assert lines[1] == "Shown 1440x900 at (1520, 0) on the canvas."


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "content,problem",
    [
        (None, "No board file at"),
        (b"\xff\xfe<main>", "is not UTF-8"),
        (b"x" * (CANVAS_BOARD_HTML_MAX_BYTES + 1), "Split the screen into more boards"),
        (b" \n", "is empty"),
    ],
)
async def test_save_canvas_board_refuses_a_file_it_cannot_send(
    tmp_path: Path, content, problem
) -> None:
    path = tmp_path / "settings.html"
    if content is not None:
        path.write_bytes(content)
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(201, json=_BOARD))
    result = await tools.save_canvas_board({"path": str(path), "name": "Settings"})
    assert result.is_error is True
    assert problem in result.text
    assert str(path) in result.text
    assert seen == []


@pytest.mark.asyncio
async def test_save_canvas_board_sends_a_file_at_the_limit(tmp_path: Path) -> None:
    path = _board_file(tmp_path, b"x" * CANVAS_BOARD_HTML_MAX_BYTES)
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(201, json=_BOARD))
    result = await tools.save_canvas_board({"path": str(path), "name": "Settings"})
    assert result.is_error is False
    assert len(seen) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "args,problem",
    [
        ({}, "requires name"),
        ({"name": "  "}, "requires name"),
        ({"name": "Settings", "path": ""}, "requires path"),
        ({"name": "Settings", "path": None}, "requires path"),
    ],
)
async def test_save_canvas_board_requires_a_name_for_a_new_board_and_a_path(
    tmp_path: Path, args, problem
) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(201, json=_BOARD))
    result = await tools.save_canvas_board({"path": str(_board_file(tmp_path)), **args})
    assert result.is_error is True
    assert problem in result.text
    assert seen == []


@pytest.mark.asyncio
async def test_save_canvas_board_explains_an_unknown_board_and_a_full_canvas(
    tmp_path: Path,
) -> None:
    path = str(_board_file(tmp_path))
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(404, json={"error": "Board not found"}))
    unknown = await tools.save_canvas_board({"path": path, "board": "gone"})
    assert unknown.is_error is True
    assert 'Board "gone" is not on this canvas' in unknown.text
    assert "get-canvas" in unknown.text

    tools, _ = _tools(
        tmp_path, lambda _r: httpx.Response(409, json={"error": "A canvas holds at most 2 boards"})
    )
    full = await tools.save_canvas_board({"path": path, "name": "One more"})
    assert full.is_error is True
    assert "at most 2 boards" in full.text
    assert "remove-canvas-board" in full.text

    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(400, json={"error": "width: Too big"}))
    invalid = await tools.save_canvas_board({"path": path, "name": "Wide", "width": 99_999})
    assert invalid.is_error is True
    assert "width: Too big (HTTP 400)" in invalid.text


@pytest.mark.asyncio
async def test_save_canvas_board_does_not_invent_a_board_it_cannot_read(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(201, json={"ok": True}))
    result = await tools.save_canvas_board({"path": str(_board_file(tmp_path)), "name": "Settings"})
    assert result.is_error is True
    assert not result.text.startswith("Saved board")
    assert "get-canvas" in result.text


@pytest.mark.asyncio
async def test_canvas_board_files_live_in_the_runtime_scratch_directory(
    tmp_path: Path, monkeypatch
) -> None:
    # A person's computer keeps scratch files in the session's state folder, not /tmp.
    monkeypatch.setenv(LOCAL_SANDBOX_ENV_VAR, "true")
    monkeypatch.setenv(STATE_DIR_ENV_VAR, str(tmp_path / "state"))
    canvas_dir = tmp_path / "state" / "canvas"
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(201, json=_BOARD))
    save = {tool.name: tool for tool in build_tools(tools.client)}["save-canvas-board"]
    assert str(canvas_dir) in save.description
    assert str(canvas_dir) in save.input_schema["properties"]["path"]["description"]

    # A relative path means the same file to every harness, whatever its working directory.
    canvas_dir.mkdir(parents=True)
    (canvas_dir / "settings.html").write_text(_BOARD_HTML, encoding="utf-8")
    result = await save.handler({"path": "settings.html", "name": "Settings"})
    assert result.is_error is False
    assert json.loads(seen[0].content)["html"] == _BOARD_HTML

    missing = await save.handler({"path": "missing.html", "name": "Settings"})
    assert str(canvas_dir / "missing.html") in missing.text


def test_canvas_tool_schemas_take_whole_pixels(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200))
    schemas = {tool.name: tool.input_schema for tool in build_tools(tools.client)}
    save = schemas["save-canvas-board"]
    args = {
        "path": "/tmp/canvas/settings.html",
        "name": "Settings",
        "width": 390,
        "height": 844,
        "x": -80,
        "y": 0,
        "starts": [{"name": "Signed out", "hash": "#signed-out"}, {"name": "Home"}],
    }
    # The Codex harness checks a call against the schema before the handler runs.
    validate(args, save)
    validate({"path": "settings.html", "board": "b1"}, save)
    for invalid in (
        {**args, "width": 390.5},
        {**args, "x": "0"},
        {**args, "starts": [{"hash": "#signed-out"}]},
        {"name": "Settings"},
    ):
        with pytest.raises(ValidationError):
            validate(invalid, save)
    validate({}, schemas["get-canvas"])
    validate({"board": "b1", "include_html": True}, schemas["get-canvas"])
    validate({"board": "b1"}, schemas["remove-canvas-board"])
    with pytest.raises(ValidationError):
        validate({}, schemas["remove-canvas-board"])


_CANVAS = {
    "boards": [
        {**_BOARD, "id": "b3", "name": "Billing", "y": 1020},
        {
            **_BOARD,
            "id": "b2",
            "name": "Settings · Filled",
            "x": 1520,
            "y": -40,
            "version": 2,
            "hasPrevious": True,
            "starts": [{"name": "Signed out", "hash": "#signed-out"}, {"name": "Home"}],
        },
        _BOARD,
    ],
    "comments": [
        {
            "id": "c1",
            "boardId": "b2",
            "boardVersion": 2,
            "anchor": {
                "selector": "main:nth-of-type(1) > button:nth-of-type(2)",
                "area": {"x": 10, "y": 20, "w": 120, "h": 40},
            },
            "body": "Make this the primary action.\nIt is too quiet.",
            "authorId": "p1",
            "messageId": "m1",
            "createdAt": 1_700_000_001_000,
        },
        {
            "id": "c2",
            "boardId": "b1",
            "boardVersion": 1,
            "anchor": {"area": {"x": 5, "y": 6, "w": 0, "h": 0}},
            "body": "What goes here?",
            "authorId": "p1",
            "messageId": "m2",
            "createdAt": 1_700_000_002_000,
        },
        {
            "id": "c3",
            "boardId": "b3",
            "boardVersion": 1,
            "anchor": {"area": {"x": 0, "y": 100, "w": 300, "h": 200}},
            "body": "Too dense.",
            "authorId": "p2",
            "messageId": "m3",
            "createdAt": 1_700_000_003_000,
        },
        {
            "id": "c4",
            "boardId": "b3",
            "boardVersion": 1,
            "anchor": {},
            "body": "Looks right otherwise.",
            "authorId": "p2",
            "messageId": "m4",
            "createdAt": 1_700_000_004_000,
        },
    ],
}


@pytest.mark.asyncio
async def test_get_canvas_lists_boards_in_reading_order_with_their_comments(
    tmp_path: Path,
) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json=_CANVAS))
    result = await tools.get_canvas({})
    text = _text(result)

    assert seen[0].method == "GET"
    assert str(seen[0].url) == "https://cp.example/sessions/s1/canvas"
    assert result.is_error is False
    assert text.startswith("3 board(s) on the canvas, in reading order")
    # b2 sits a little higher than b1 but in its row, to its right; b3 starts the next row.
    assert text.index("[b1]") < text.index("[b2]") < text.index("[b3]")
    assert "  [b2] Settings · Filled" in text
    assert "    Size: 1440x900 at (1520, -40)" in text
    assert "    Version: 2" in text
    assert "    Start points: Signed out (#signed-out); Home" in text
    assert "4 comment(s) on the boards' current versions:" in text
    assert (
        "On board b2 (version 2), the element at main:nth-of-type(1) > button:nth-of-type(2), "
        "x 10, y 20, 120 by 40 px:" in text
    )
    assert "      Make this the primary action.\n      It is too quiet." in text
    assert "On board b1 (version 1), the point at x 5, y 6:" in text
    assert "On board b3 (version 1), the area at x 0, y 100, 300 by 200 px:" in text
    assert "On board b3 (version 1), the whole board:" in text


@pytest.mark.asyncio
async def test_get_canvas_reports_an_empty_canvas(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200, json={"boards": [], "comments": []}))
    result = await tools.get_canvas({})
    assert result.is_error is False
    assert "The canvas has no boards" in result.text

    # An answer without a board list is not an empty canvas.
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200, text="ok"))
    assert (await tools.get_canvas({})).is_error is True


@pytest.mark.asyncio
async def test_get_canvas_returns_html_only_for_one_board_and_only_when_asked(
    tmp_path: Path,
) -> None:
    tools, seen = _tools(
        tmp_path, lambda _r: httpx.Response(200, json={**_BOARD, "html": _BOARD_HTML})
    )
    plain = _text(await tools.get_canvas({"board": "b/1"}))
    assert seen[0].method == "GET"
    assert seen[0].url.raw_path == b"/sessions/s1/canvas/boards/b%2F1"
    assert plain.startswith("[b1] Settings · Empty state\n  Size: 1440x900 at (0, 0)\n  Version: 1")
    assert _BOARD_HTML not in plain

    with_html = _text(await tools.get_canvas({"board": "b1", "include_html": True}))
    assert with_html.startswith("[b1] Settings · Empty state")
    assert with_html.endswith(f"HTML:\n{_BOARD_HTML}")

    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(200, json=_CANVAS))
    listed = _text(await tools.get_canvas({"include_html": True}))
    assert [request.url.path for request in seen] == ["/sessions/s1/canvas"]
    assert "one board at a time" in listed


@pytest.mark.asyncio
async def test_get_canvas_explains_an_unknown_board(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(404, json={"error": "Board not found"}))
    result = await tools.get_canvas({"board": "gone"})
    assert result.is_error is True
    assert 'Board "gone" is not on this canvas' in result.text


@pytest.mark.asyncio
async def test_remove_canvas_board_deletes_the_board(tmp_path: Path) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(204))
    result = await tools.remove_canvas_board({"board": "b/1"})
    assert seen[0].method == "DELETE"
    assert seen[0].url.raw_path == b"/sessions/s1/canvas/boards/b%2F1"
    assert seen[0].headers["Authorization"] == "Bearer tok"
    assert result.is_error is False
    assert 'Removed board "b/1"' in result.text

    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(404, json={"error": "Board not found"}))
    unknown = await tools.remove_canvas_board({"board": "gone"})
    assert unknown.is_error is True
    assert 'Board "gone" is not on this canvas' in unknown.text


@pytest.mark.asyncio
async def test_remove_canvas_board_requires_a_board(tmp_path: Path) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(204))
    result = await tools.remove_canvas_board({"board": " "})
    assert result.is_error is True
    assert "requires board" in result.text
    assert seen == []


def test_build_tools_registers_the_gated_tools(tmp_path: Path) -> None:
    def names(**overrides) -> set[str]:
        tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200), **overrides)
        return {tool.name for tool in build_tools(tools.client)}

    everything = names(has_repository=True, slack_notify_enabled=True)
    assert {
        "spawn-child",
        "send-child-prompt",
        "cancel-child",
        "release-child",
        "get-child-status",
        "send-message",
        "ask-user",
    } <= everything
    assert {"create-pull-request", "slack-notify", "upload-media", "upload-file"} <= everything
    canvas = {"save-canvas-board", "get-canvas", "remove-canvas-board"}
    assert canvas <= everything
    minimal = names(has_repository=False, slack_notify_enabled=False)
    assert canvas <= minimal
    assert "create-pull-request" not in minimal
    assert "slack-notify" not in minimal
    assert "ask-user" in minimal


_QUESTION = {
    "question": "Which database should the cache use?",
    "options": [
        {"label": "Postgres", "description": "Already deployed"},
        {"label": "Redis"},
    ],
}


@pytest.mark.asyncio
async def test_ask_user_accepts_questions_and_tells_the_agent_to_end_its_turn(
    tmp_path: Path,
) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(500))
    result = await tools.ask_user({"questions": [_QUESTION, {**_QUESTION, "multiSelect": True}]})
    assert result.is_error is False
    assert "End your turn now" in result.text
    # The card renders from the call's own arguments; nothing goes to the control plane.
    assert seen == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "questions,problem",
    [
        (None, "non-empty list"),
        ([], "non-empty list"),
        ([_QUESTION] * 5, "at most 4"),
        (["Which?"], "must be an object"),
        ([{**_QUESTION, "question": " "}], "question text"),
        ([{**_QUESTION, "options": [{"label": "Only"}]}], "2 to 6 options"),
        ([{**_QUESTION, "options": [{"label": str(n)} for n in range(7)]}], "2 to 6 options"),
        ([{**_QUESTION, "options": [{"label": "A"}, {"description": "no label"}]}], "label"),
        ([{**_QUESTION, "multiSelect": "yes"}], "multiSelect"),
    ],
)
async def test_ask_user_explains_questions_the_card_cannot_show(
    tmp_path: Path, questions, problem
) -> None:
    tools, seen = _tools(tmp_path, lambda _r: httpx.Response(500))
    result = await tools.ask_user({"questions": questions})
    assert result.is_error is True
    assert problem in result.text
    assert seen == []


@pytest.mark.parametrize(
    "name,args",
    [
        ("spawn-child", {"title": "t", "prompt": "p", "kind": "owned"}),
        ("send-child-prompt", {"childId": "child", "prompt": "p"}),
        ("cancel-child", {"childId": "child"}),
        ("release-child", {"childId": "child"}),
        ("send-message", {"sessionId": "s2", "text": "hi"}),
        ("get-child-status", {}),
        ("get-child-status", {"childId": "child"}),
        ("create-pull-request", {"title": "T", "body": "B"}),
        ("slack-notify", {"channel": "ops", "text": "hi"}),
        ("upload-media", {"filePath": "shot.png"}),
        ("upload-file", {"filePath": "shot.png"}),
        ("save-canvas-board", {"path": "board.html", "name": "Settings"}),
        ("save-canvas-board", {"path": "board.html", "board": "b1"}),
        ("get-canvas", {}),
        ("get-canvas", {"board": "b1", "include_html": True}),
        ("remove-canvas-board", {"board": "b1"}),
        ("memory_read", {"memoryId": "mem"}),
        ("memory_search", {"query": "deploy"}),
        (
            "memory_write",
            {
                "memoryType": "fact",
                "title": "t",
                "description": "d",
                "content": "c",
                "scopeType": "personal",
            },
        ),
    ],
)
@pytest.mark.parametrize("unavailable", [False, True])
async def test_shared_handlers_flag_http_and_transport_failures(tmp_path, name, args, unavailable):
    def handle(request):
        if unavailable:
            raise httpx.ConnectError("unavailable", request=request)
        return httpx.Response(403, json={"error": "forbidden"})

    (tmp_path / "shot.png").write_bytes(b"\x89PNG")
    if name in {"upload-media", "upload-file"}:
        args = {"filePath": str(tmp_path / "shot.png")}
    (tmp_path / "board.html").write_text("<main>Settings</main>")
    if name == "save-canvas-board":
        args = {**args, "path": str(tmp_path / "board.html")}
    handlers, seen = _tools(tmp_path, handle, slack_notify_enabled=True)
    try:
        tools = {tool.name: tool for tool in build_tools(handlers.client)}
        result = await tools[name].handler(args)
    finally:
        await handlers.client.aclose()
    assert isinstance(result, ToolResult)
    assert result.is_error is True
    assert result.text
    assert len(seen) == 1


@pytest.mark.parametrize("collection", ["fileArtifacts", "mediaArtifacts"])
def test_child_formatter_renders_protected_completion_references(collection):
    files = [
        {"id": "shot-1", "type": "screenshot", "caption": "Dashboard"},
        {"id": "video-1", "type": "video", "caption": "Walkthrough"},
        {
            "id": "csv-1",
            "type": "file",
            "available": True,
            "metadata": {
                "filename": "report.csv",
                "caption": "Revenue",
                "objectKey": "sessions/private/files/csv-1",
            },
        },
        {"id": "missing-1", "type": "file", "available": False},
    ]
    output = OpenInspectTools._format_child_detail(
        {"finalResponse": {"success": True, collection: files}}, "c1", {"includeResponse": True}
    )
    for text in [
        "shot-1",
        "screenshot",
        "Dashboard",
        "video-1",
        "Walkthrough",
        "csv-1",
        "report.csv",
        "Revenue",
        "missing-1",
        "unavailable",
    ]:
        assert text in output
    assert "sessions/private" not in output


def test_child_formatter_prefers_empty_canonical_collection():
    output = OpenInspectTools._format_child_detail(
        {
            "finalResponse": {
                "fileArtifacts": [],
                "mediaArtifacts": [{"id": "shot-1", "type": "screenshot"}],
            }
        },
        "c1",
        {"includeResponse": True},
    )
    assert "shot-1" not in output


def test_child_formatter_renders_ordinary_output_summary():
    output = OpenInspectTools._format_child_detail(
        {
            "fileArtifacts": [
                {"id": "shot-1", "type": "screenshot", "caption": "Dashboard"},
                {"id": "csv-1", "type": "file", "filename": "report.csv", "available": True},
            ]
        },
        "c1",
        {},
    )
    for text in ["shot-1", "screenshot", "Dashboard", "csv-1", "report.csv"]:
        assert text in output


@pytest.mark.asyncio
async def test_child_status_envelope_omits_private_metadata(tmp_path: Path) -> None:
    detail = {
        "session": {"id": "c1", "status": "active", "secret": "private"},
        "hasUnfinishedPrompt": True,
        "finalResponse": {
            "success": False,
            "textContent": "## Result",
            "error": "Tests failed",
            "eventCount": 1000,
            "eventLimitReached": True,
            "fileArtifacts": [
                {
                    "id": "f1",
                    "type": "file",
                    "available": True,
                    "metadata": {"filename": "result.csv", "objectKey": "sessions/private/output"},
                }
            ],
        },
    }
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200, json=detail))
    raw = _text(await tools.get_child_status({"childId": "c1", "includeResponse": True}))
    envelope = json.loads(raw)
    assert envelope["hasUnfinishedPrompt"] is True
    assert envelope["finalResponse"] == {
        "success": False,
        "textContent": "## Result",
        "error": "Tests failed",
        "eventCount": 1000,
        "eventLimitReached": True,
    }
    assert "Latest completed response" in envelope["agentMessage"]
    assert "result.csv" in envelope["agentMessage"]
    assert "objectKey" not in raw and "sessions/private" not in raw and "secret" not in raw


@pytest.mark.asyncio
async def test_child_status_empty_list_and_error_fallback(tmp_path: Path) -> None:
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200, json={"children": []}))
    assert json.loads(_text(await tools.get_child_status({}))) == {
        "version": 1,
        "kind": "list",
        "children": [],
        "agentMessage": "No child sessions found.",
    }
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(404, json={"error": "not found"}))
    result = await tools.get_child_status({"childId": "missing"})
    assert result.is_error
    assert 'Child "missing" not found' in result.text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("response_char", "response_chars"),
    [("x", MAX_EVENT_BYTES // 2), ("x", MAX_EVENT_BYTES - 20_000), ("🚀", 75_000)],
)
async def test_child_status_near_limit_response_survives_forwarding(
    tmp_path: Path, response_char: str, response_chars: int
) -> None:
    text = response_char * response_chars
    detail = {
        "session": {"id": "c1", "title": "Large response", "status": "completed"},
        "finalResponse": {"success": True, "textContent": text},
    }
    args = {"childId": "c1", "includeResponse": True}
    tools, _ = _tools(tmp_path, lambda _r: httpx.Response(200, json=detail))
    output = _text(await tools.get_child_status(args))
    legacy_output = tools._format_child_detail(detail, "c1", args)

    event = {
        "type": "tool_call",
        "tool": "get-child-status",
        "args": args,
        "messageId": "m1",
        "callId": "call-1",
        "status": "completed",
        "output": output,
    }
    assert event_size_bytes({**event, "output": legacy_output}) < MAX_EVENT_BYTES
    assert event_size_bytes(event) < MAX_EVENT_BYTES
    envelope = json.loads(output)
    assert envelope["finalResponse"]["textContent"] == text
    assert text not in envelope["agentMessage"]

    forwarder = make_forwarder()
    ws = open_ws()
    await forwarder.bind(ws)
    assert await forwarder.send(event)
    forwarded = sent_events(ws)[0]
    assert "truncated" not in forwarded
    assert json.loads(forwarded["output"])["finalResponse"]["textContent"] == text


@pytest.mark.asyncio
async def test_child_status_list_keeps_unicode_unescaped(tmp_path: Path) -> None:
    title = "日本語 🧪"
    tools, _ = _tools(
        tmp_path,
        lambda _r: httpx.Response(
            200, json={"children": [{"id": "c1", "title": title, "status": "active"}]}
        ),
    )
    output = _text(await tools.get_child_status({}))
    assert title in output
    assert json.loads(output)["children"][0]["title"] == title
