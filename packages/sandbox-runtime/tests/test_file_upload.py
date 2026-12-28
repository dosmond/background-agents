"""The upload-file tool: parts, retries and giving up."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING
from unittest.mock import MagicMock

import httpx
import pytest

from sandbox_runtime.harness import file_upload
from sandbox_runtime.harness.file_upload import upload_file
from sandbox_runtime.harness.tools import ControlPlaneToolClient, ToolServerConfig

if TYPE_CHECKING:
    from pathlib import Path


class FakeControlPlane:
    """Stores parts of four bytes; ``failures`` maps a path suffix to answers sent first."""

    def __init__(self) -> None:
        self.parts: dict[int, bytes] = {}
        self.completed: dict | None = None
        self.aborted = False
        self.requests: list[str] = []
        self.failures: dict[str, list[int | Exception]] = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix("/sessions/s1/files")
        self.requests.append(f"{request.method} {path}")
        assert request.headers["authorization"] == "Bearer tok"
        planned = self.failures.get(path)
        if planned:
            failure = planned.pop(0)
            if isinstance(failure, Exception):
                raise failure
            return httpx.Response(failure, json={"error": f"refused with {failure}"})
        if request.method == "DELETE":
            assert request.url.params["uploadId"] == "up/1"
            self.aborted = True
            return httpx.Response(204)
        if request.method == "PUT":
            assert request.url.params["uploadId"] == "up/1"
            number = int(path.rsplit("/", 1)[1])
            self.parts[number] = request.content
            return httpx.Response(200, json={"partNumber": number, "etag": f"e{number}"})
        if path.endswith("/complete"):
            self.completed = json.loads(request.content)
            return httpx.Response(201, json={"artifactId": "f1"})
        return httpx.Response(201, json={"artifactId": "f1", "uploadId": "up/1", "partBytes": 4})


@pytest.fixture
def control_plane(monkeypatch: pytest.MonkeyPatch) -> FakeControlPlane:
    monkeypatch.setattr(file_upload, "FILE_RETRY_DELAY_SECONDS", 0)
    return FakeControlPlane()


async def _upload(control_plane: FakeControlPlane, tmp_path: Path, args: dict):
    config = ToolServerConfig(
        control_plane_url="https://cp.example",
        session_id="s1",
        auth_token="tok",
        repo_manifest_path=tmp_path / "manifest.json",
        has_repository=False,
        slack_notify_enabled=False,
    )
    client = ControlPlaneToolClient(
        config, MagicMock(), httpx.AsyncClient(transport=httpx.MockTransport(control_plane))
    )
    try:
        return await upload_file(client, args)
    finally:
        await client.aclose()


@pytest.fixture
def video(tmp_path: Path) -> Path:
    path = tmp_path / "demo.mp4"
    path.write_bytes(b"aaaabbbbcc")
    return path


@pytest.mark.asyncio
async def test_sends_the_file_in_parts(control_plane, tmp_path: Path, video: Path) -> None:
    result = await _upload(control_plane, tmp_path, {"filePath": str(video), "caption": " Demo "})
    assert result.is_error is False
    assert "demo.mp4" in result.text
    assert control_plane.parts == {1: b"aaaa", 2: b"bbbb", 3: b"cc"}
    assert control_plane.completed == {
        "filename": "demo.mp4",
        "sizeBytes": 10,
        "caption": "Demo",
        "uploadId": "up/1",
        "parts": [{"partNumber": n, "etag": f"e{n}"} for n in (1, 2, 3)],
    }
    assert control_plane.aborted is False


@pytest.mark.asyncio
async def test_retries_a_part_and_the_completion(
    control_plane, tmp_path: Path, video: Path
) -> None:
    control_plane.failures = {
        "/f1/parts/2": [500, httpx.ConnectError("lost")],
        "/f1/complete": [httpx.ReadTimeout("lost")],
    }
    result = await _upload(control_plane, tmp_path, {"filePath": str(video)})
    assert result.is_error is False
    assert control_plane.requests.count("PUT /f1/parts/2") == 3
    assert control_plane.requests.count("POST /f1/complete") == 2


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "path,answers,problem",
    [
        ("/f1/parts/2", [500] * 4, "refused with 500"),
        ("/f1/parts/1", [413], "refused with 413"),
        ("/f1/complete", [409], "refused with 409"),
    ],
)
async def test_aborts_an_upload_that_cannot_finish(
    control_plane, tmp_path: Path, video: Path, path, answers, problem
) -> None:
    control_plane.failures = {path: list(answers)}
    result = await _upload(control_plane, tmp_path, {"filePath": str(video)})
    assert result.is_error is True
    assert problem in result.text
    assert control_plane.requests.count(f"PUT {path}") + control_plane.requests.count(
        f"POST {path}"
    ) == len(answers)
    assert control_plane.aborted is True


@pytest.mark.asyncio
async def test_reports_a_refused_start_without_sending_bytes(
    control_plane, tmp_path: Path, video: Path
) -> None:
    control_plane.failures = {"": [429]}
    result = await _upload(control_plane, tmp_path, {"filePath": str(video)})
    assert result.is_error is True
    assert "refused with 429" in result.text
    assert control_plane.requests == ["POST "]


@pytest.mark.asyncio
async def test_gives_up_after_its_deadline(
    control_plane, tmp_path: Path, video: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(file_upload, "FILE_UPLOAD_TIMEOUT_SECONDS", 0.05)
    monkeypatch.setattr(file_upload, "FILE_RETRY_DELAY_SECONDS", 60)
    control_plane.failures = {"/f1/parts/1": [500]}
    result = await _upload(control_plane, tmp_path, {"filePath": str(video)})
    assert result.is_error is True
    assert "took longer than" in result.text
    assert control_plane.aborted is True


@pytest.mark.asyncio
async def test_refuses_what_is_not_a_file_with_content(control_plane, tmp_path: Path) -> None:
    empty = tmp_path / "empty.bin"
    empty.touch()
    for path, problem in ((tmp_path, "requires a path to a file"), (empty, "is empty")):
        result = await _upload(control_plane, tmp_path, {"filePath": str(path)})
        assert result.is_error is True
        assert problem in result.text
    assert control_plane.requests == []
