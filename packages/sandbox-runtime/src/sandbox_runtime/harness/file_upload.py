"""The ``upload-file`` tool: hand the user a file of any type, up to gigabytes long.

A Worker takes at most 100 MB in one request, so the file travels in parts. The control plane
says how long a part is; every part but the last has exactly that length.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final
from urllib.parse import quote

import httpx

from .tool_results import ToolResult, error_result, error_text, text_result

if TYPE_CHECKING:
    from collections.abc import Mapping

    from .tools import ControlPlaneToolClient

UPLOAD_FILE_TOOL_NAME: Final = "upload-file"
# Inside the silence budget of the Claude harness, which hears nothing from a running tool.
FILE_UPLOAD_TIMEOUT_SECONDS: Final = 600.0
FILE_PART_TIMEOUT_SECONDS: Final = 120.0
FILE_PART_CONCURRENCY: Final = 4
FILE_REQUEST_ATTEMPTS: Final = 4
FILE_RETRY_DELAY_SECONDS: Final = 1.0


class _UploadError(Exception):
    """An upload that cannot go on, in words for the agent."""


async def upload_file(client: ControlPlaneToolClient, args: Mapping[str, Any]) -> ToolResult:
    raw_path = str(args.get("filePath") or "")
    path = Path(raw_path).expanduser()
    if not path.is_file():
        return error_result(
            f"{UPLOAD_FILE_TOOL_NAME} requires a path to a file (got {raw_path!r}). "
            "Archive a directory first."
        )
    details: dict[str, Any] = {"filename": path.name, "sizeBytes": path.stat().st_size}
    if details["sizeBytes"] == 0:
        return error_result(f"{path} is empty.")
    caption = str(args.get("caption") or "").strip()
    if caption:
        details["caption"] = caption
    try:
        async with asyncio.timeout(FILE_UPLOAD_TIMEOUT_SECONDS):
            await _upload(client, path, details)
    except TimeoutError:
        return error_result(
            f"Failed to upload {path.name}: it took longer than "
            f"{FILE_UPLOAD_TIMEOUT_SECONDS:.0f} seconds. Try a smaller file."
        )
    except (_UploadError, httpx.HTTPError, OSError) as error:
        return error_result(f"Failed to upload {path.name}: {error or type(error).__name__}")
    return text_result(
        f"Uploaded {path.name} ({details['sizeBytes']} bytes). The user sees it in this session "
        "with a download button, on the web and in the phone app."
    )


async def _upload(client: ControlPlaneToolClient, path: Path, details: dict[str, Any]) -> None:
    started = await client.request("POST", "/files", json_body=details)
    if started.status_code >= 400:
        raise _UploadError(error_text(started))
    upload = started.json()
    upload_id = str(upload["uploadId"])
    file_path = f"/files/{quote(str(upload['artifactId']), safe='')}"
    try:
        parts = await _send_parts(
            client,
            path,
            f"{file_path}/parts",
            upload_id,
            size_bytes=details["sizeBytes"],
            part_bytes=int(upload["partBytes"]),
        )
        await _request_with_retries(
            client,
            "POST",
            f"{file_path}/complete",
            json_body={**details, "uploadId": upload_id, "parts": parts},
        )
    except (Exception, asyncio.CancelledError):
        # Storage drops an unfinished upload by itself in time; this only frees it sooner.
        await _abort(client, file_path, upload_id)
        raise


async def _send_parts(
    client: ControlPlaneToolClient,
    path: Path,
    parts_path: str,
    upload_id: str,
    *,
    size_bytes: int,
    part_bytes: int,
) -> list[dict[str, Any]]:
    slots = asyncio.Semaphore(FILE_PART_CONCURRENCY)

    async def send(number: int, offset: int) -> dict[str, Any]:
        length = min(part_bytes, size_bytes - offset)
        async with slots:
            content = await asyncio.to_thread(_read_part, path, offset, length)
            if len(content) != length:
                raise _UploadError("the file changed while it was being uploaded")
            response = await _request_with_retries(
                client,
                "PUT",
                f"{parts_path}/{number}?uploadId={quote(upload_id, safe='')}",
                content=content,
                timeout_seconds=FILE_PART_TIMEOUT_SECONDS,
            )
        return {"partNumber": number, "etag": response.json()["etag"]}

    try:
        async with asyncio.TaskGroup() as group:
            tasks = [
                group.create_task(send(index + 1, offset))
                for index, offset in enumerate(range(0, size_bytes, part_bytes))
            ]
    except ExceptionGroup as failures:
        # The first failure cancels the other parts, so it is the one worth reporting.
        raise failures.exceptions[0] from failures
    return [task.result() for task in tasks]


def _read_part(path: Path, offset: int, length: int) -> bytes:
    with path.open("rb") as file:
        file.seek(offset)
        return file.read(length)


async def _request_with_retries(
    client: ControlPlaneToolClient, method: str, path: str, **options: Any
) -> httpx.Response:
    """Send a request that is safe to repeat, again after a transport or server failure."""
    for attempt in range(1, FILE_REQUEST_ATTEMPTS + 1):
        last = attempt == FILE_REQUEST_ATTEMPTS
        try:
            response = await client.request(method, path, **options)
        except httpx.HTTPError:
            if last:
                raise
        else:
            if response.status_code < 400:
                return response
            if last or response.status_code < 500:
                raise _UploadError(error_text(response))
        await asyncio.sleep(FILE_RETRY_DELAY_SECONDS * attempt)
    raise AssertionError("unreachable")


async def _abort(client: ControlPlaneToolClient, file_path: str, upload_id: str) -> None:
    try:
        await client.request("DELETE", f"{file_path}?uploadId={quote(upload_id, safe='')}")
    except httpx.HTTPError as error:
        client.log.warn("tools.file_upload_abort_failed", error=str(error))
