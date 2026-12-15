"""Modal functions for Budget's advisor and Budget's own agents.

``api_start_budget_advisor_turn`` is the control plane's way in: it checks the control plane's
signed token, where the runner is to call back and which run it is for, then spawns
``run_budget_advisor_turn`` and returns at once. The runner has no secrets attached: everything
it needs comes from Budget's runner routes with the run's own token.
"""

from __future__ import annotations

import re
from typing import Annotated

from fastapi import Header, HTTPException
from modal import fastapi_endpoint
from pydantic import BaseModel, ConfigDict, Field

from ..app import app, function_image, internal_api_secret, validate_control_plane_url
from ..log_config import get_logger
from ..web_api import _parse_request, require_auth
from .runner import TURN_TIME_LIMIT_SECONDS, run_turn

log = get_logger("budget_advisor")

# Pinned with sandbox-runtime's: the wheel bundles the `claude` binary the runner starts.
CLAUDE_AGENT_SDK_REQUIREMENT = "claude-agent-sdk==0.2.168"
# Room for the runner to report its own timeout and close the turn.
RUNNER_TIMEOUT_SECONDS = int(TURN_TIME_LIMIT_SECONDS) + 60

advisor_image = function_image.pip_install(CLAUDE_AGENT_SDK_REQUIREMENT)

NonEmptyString = Annotated[str, Field(min_length=1, max_length=512)]


# The runner routes it may call: an advisor turn's or an agent run's, and nothing else.
RUN_PATH_PATTERN = re.compile(r"/budget/(?:advisor/turns|agent-runs)/[A-Za-z0-9-]{1,64}")
RUN_ID_PATTERN = re.compile(r"[A-Za-z0-9-]{1,64}")


class StartTurnRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True)

    run_path: NonEmptyString | None = None
    # What a control plane from before agent runs sends: an advisor turn's id.
    turn_id: NonEmptyString | None = None
    turn_token: NonEmptyString
    api_base_url: NonEmptyString

    def resolved_run_path(self) -> str:
        if self.run_path is not None:
            if not RUN_PATH_PATTERN.fullmatch(self.run_path):
                raise HTTPException(status_code=400, detail="run_path is not a runner path")
            return self.run_path
        if self.turn_id is not None and RUN_ID_PATTERN.fullmatch(self.turn_id):
            return f"/budget/advisor/turns/{self.turn_id}"
        raise HTTPException(status_code=400, detail="run_path is required")


@app.function(image=advisor_image, timeout=RUNNER_TIMEOUT_SECONDS)
async def run_budget_advisor_turn(api_base_url: str, run_path: str, turn_token: str) -> str:
    return await run_turn(
        api_base_url=api_base_url,
        run_path=run_path,
        turn_token=turn_token,
        log=lambda event, fields: log.info(event, **fields),
    )


async def spawn_runner(*, api_base_url: str, run_path: str, turn_token: str) -> None:
    await run_budget_advisor_turn.spawn.aio(
        api_base_url=api_base_url, run_path=run_path, turn_token=turn_token
    )


async def start_turn(request: dict[str, object], authorization: str | None) -> dict[str, object]:
    """Checks a start request and spawns the runner for it."""
    require_auth(authorization)
    parsed = _parse_request(StartTurnRequest, request)
    if not parsed.api_base_url.startswith("https://") and not parsed.api_base_url.startswith(
        "http://localhost"
    ):
        raise HTTPException(status_code=400, detail="api_base_url must be https")
    if not validate_control_plane_url(parsed.api_base_url):
        raise HTTPException(status_code=400, detail="api_base_url is not an allowed host")
    run_path = parsed.resolved_run_path()
    await spawn_runner(
        api_base_url=parsed.api_base_url, run_path=run_path, turn_token=parsed.turn_token
    )
    log.info("budget_advisor.turn_started", run_path=run_path)
    return {"success": True}


@app.function(image=function_image, secrets=[internal_api_secret])
@fastapi_endpoint(method="POST")
async def api_start_budget_advisor_turn(
    request: dict[str, object], authorization: str | None = Header(None)
) -> dict[str, object]:
    """POST body: {"run_path": "/budget/...", "turn_token": "...", "api_base_url": "https://..."}."""
    return await start_turn(request, authorization)
