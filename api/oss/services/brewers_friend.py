# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Read-only proxy to the brew sessions of a Brewer's Friend account.

Brewer's Friend's API sends no CORS headers, so the web app asks this server to make the call. The
API key the caller supplies is forwarded in the ``X-API-KEY`` header of one outbound request and
is then dropped: it is never stored, logged, echoed or put in a URL.

The destination is fixed: host ``api.brewersfriend.com`` over verified HTTPS, paths
``/v1/brewsessions`` and ``/v1/brewsessions/{id}``, and only ``limit`` and ``offset`` as query.
Redirects are not followed and environment proxy settings are ignored. The call has a 3 second
connect limit, a 10 second total limit and a 1 MiB body cap. Only an allowlist of fields is passed
on; everything else Brewer's Friend sends (account and personal identifiers in particular) is
dropped.
"""
import asyncio
import json
import logging
import re
import time
from typing import Any, Optional, Union

import httpx
from pydantic import BaseModel, ConfigDict

from core.config import get_settings
from core.errors import ApiError, register_error
from core.utils import to_camel

logger = logging.getLogger(__name__)

for _code, _status in (
    ("brewersfriend_not_configured", 424),
    ("brewersfriend_key_rejected", 502),
    ("brewersfriend_not_found", 404),
    ("brewersfriend_unavailable", 502),
    ("brewersfriend_rate_limited", 429),
):
    register_error(_code, _status)

UPSTREAM_HOST = "api.brewersfriend.com"
_SESSIONS_URL = f"https://{UPSTREAM_HOST}/v1/brewsessions"
_KEY_HEADER = "X-API-KEY"
_KEY_PATTERN = re.compile(r"[\x20-\x7e]{1,256}")
_CONNECT_TIMEOUT = 3.0
_TOTAL_TIMEOUT = 10.0
_MAX_BODY_BYTES = 1024 * 1024
_RETRY_AFTER = re.compile(r"\d{1,6}")

Scalar = Union[str, int, float, None]

IMPORT_MARKER_PREFIX = "Imported from Brewer's Friend session "
_IMPORT_MARKER_LINE = re.compile(re.escape(IMPORT_MARKER_PREFIX) + r"([0-9]+)")


def import_marker(session_id: str) -> str:
    """The notes line that marks a batch as imported from this Brewer's Friend session."""
    return IMPORT_MARKER_PREFIX + session_id


def session_id_from_notes(notes: Optional[str]) -> Optional[str]:
    """The session id of the first import marker line in the notes, or None.

    Only a line that is exactly the marker with a numeric id counts.
    """
    for line in (notes or "").splitlines():
        match = _IMPORT_MARKER_LINE.fullmatch(line.strip())
        if match:
            return match.group(1)
    return None


class _CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class BrewSessionSummary(_CamelModel):
    """One row of the brew session list."""

    id: Scalar = None
    recipe_title: Scalar = None
    batch_code: Scalar = None
    user_date: Scalar = None
    phase: Scalar = None
    total_water: Scalar = None
    mash_water_unit: Scalar = None


class SessionRecipe(_CamelModel):
    """The recipe a brew session was brewed from."""

    title: Scalar = None
    style_name: Scalar = None
    batch_size: Scalar = None
    display_units: Scalar = None
    srm_ecb_morey: Scalar = None
    ibu_tinseth: Scalar = None
    og: Scalar = None
    fg: Scalar = None


class BrewSessionDetail(BrewSessionSummary):
    """A brew session with the recipe it was brewed from."""

    recipe: SessionRecipe = SessionRecipe()


class BrewSessionList(_CamelModel):
    """Response of the list route."""

    count: int
    brew_sessions: list[BrewSessionSummary]


class BrewSessionResponse(_CamelModel):
    """Response of the single session route."""

    brew_session: BrewSessionDetail


# Upstream field name -> response field name, per allowlisted object.
_SUMMARY_FIELDS = {
    "id": "id",
    "recipe_title": "recipe_title",
    "batchcode": "batch_code",
    "userdate": "user_date",
    "phase": "phase",
    "totalwater": "total_water",
    "mash_water_unit": "mash_water_unit",
}
_RECIPE_FIELDS = {
    "title": "title",
    "stylename": "style_name",
    "batchsize": "batch_size",
    "displayunits": "display_units",
    "srmecbmorey": "srm_ecb_morey",
    "ibutinseth": "ibu_tinseth",
    "og": "og",
    "fg": "fg",
}


def is_usable_key(value: Optional[str]) -> bool:
    """Whether ``value`` is 1 to 256 printable ASCII characters and not all whitespace."""
    return value is not None and _KEY_PATTERN.fullmatch(value) is not None and bool(value.strip())


def validate_key(value: Optional[str]) -> str:
    """The key when it is 1 to 256 printable ASCII characters, else a 422.

    Validated by hand rather than by a FastAPI constraint: a constraint failure is logged together
    with the rejected input, which here would be the key.
    """
    if value is None or not is_usable_key(value):
        raise ApiError(422, "validation_error", "Invalid Brewer's Friend key")
    return value


def configured_key() -> Optional[str]:
    """The server-configured ``BREWERS_FRIEND_API_KEY``, or None when unset or not a usable key."""
    value = get_settings().brewers_friend_api_key.get_secret_value().strip()
    return value if is_usable_key(value) else None


def _fail(status: int, code: str, message: str, headers: Optional[dict] = None) -> ApiError:
    return ApiError(status, code, message, headers=headers)


def _unavailable(status: int = 502) -> ApiError:
    return _fail(status, "brewersfriend_unavailable", "Brewer's Friend did not answer")


def _scalar(value: Any) -> Scalar:
    """The value when it is a string or a number; anything else (object, list, boolean) is None."""
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return None
    return value


def _project(source: Any, fields: dict[str, str]) -> dict[str, Scalar]:
    """The allowlisted fields of ``source``, a listed field it lacks as None."""
    source = source if isinstance(source, dict) else {}
    return {target: _scalar(source.get(upstream)) for upstream, target in fields.items()}


def _read_status_error(status: int, headers: httpx.Headers, *, single: bool) -> Optional[ApiError]:
    """The error an upstream status maps to, or None for ``200``."""
    if status == 200:
        return None
    if status in (401, 403):
        return _fail(
            502, "brewersfriend_key_rejected", "Brewer's Friend did not accept the key"
        )
    if status == 404 and single:
        return _fail(404, "brewersfriend_not_found", "Brewer's Friend has no such brew session")
    if status == 429:
        retry_after = headers.get("retry-after", "")
        return _fail(
            429,
            "brewersfriend_rate_limited",
            "Brewer's Friend is rate limiting requests",
            {"Retry-After": retry_after} if _RETRY_AFTER.fullmatch(retry_after) else None,
        )
    return _unavailable()


async def _read_capped(response: httpx.Response) -> bytes:
    """The response body, or an upstream failure when it exceeds the size cap."""
    declared = response.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > _MAX_BODY_BYTES:
        raise _unavailable()
    body = bytearray()
    async for chunk in response.aiter_bytes():
        body.extend(chunk)
        if len(body) > _MAX_BODY_BYTES:
            raise _unavailable()
    return bytes(body)


async def _get(
    route: str, suffix: str, key: str, params: Optional[dict[str, int]], *, single: bool
) -> Optional[dict]:
    """One bounded GET to Brewer's Friend; the parsed JSON object, or None for an empty list.

    ``None`` is returned only for a ``404`` on the list, which Brewer's Friend answers for an
    account with no sessions or a page past the last one.
    """
    started = time.monotonic()
    status: Optional[int] = None
    try:
        async with asyncio.timeout(_TOTAL_TIMEOUT):
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(_TOTAL_TIMEOUT, connect=_CONNECT_TIMEOUT),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                async with client.stream(
                    "GET", _SESSIONS_URL + suffix, params=params, headers={_KEY_HEADER: key}
                ) as response:
                    status = response.status_code
                    if status == 404 and not single:
                        return None
                    error = _read_status_error(status, response.headers, single=single)
                    if error is not None:
                        raise error
                    body = await _read_capped(response)
    except (TimeoutError, httpx.TimeoutException):
        raise _unavailable(504) from None
    except ApiError:
        raise
    except Exception:
        # Whatever else goes wrong in the outbound call is reported without its own text or
        # traceback: the request carries the brewer's key, and a running server logs the full
        # traceback of an unhandled exception.
        raise _unavailable() from None
    finally:
        logger.info(
            "Brewer's Friend GET %s upstream_status=%s duration_ms=%d",
            route, status, (time.monotonic() - started) * 1000,
        )
    try:
        parsed = json.loads(body)
    except ValueError:
        raise _unavailable() from None
    if not isinstance(parsed, dict):
        raise _unavailable()
    return parsed


def _sessions(parsed: dict) -> list:
    """The ``brewsessions`` list of a response, or an upstream failure when it is not one.

    A response that names no list but states a count of zero is an empty list.
    """
    sessions = parsed.get("brewsessions")
    if sessions is None and parsed.get("count") == 0:
        return []
    if not isinstance(sessions, list):
        raise _unavailable()
    return sessions


async def list_brew_sessions(key: str, limit: int, offset: int) -> BrewSessionList:
    """One page of the key holder's brew sessions."""
    parsed = await _get(
        "brew-sessions", "", key, {"limit": limit, "offset": offset}, single=False
    )
    sessions = _sessions(parsed) if parsed is not None else []
    rows = [BrewSessionSummary(**_project(item, _SUMMARY_FIELDS)) for item in sessions]
    return BrewSessionList(count=len(rows), brew_sessions=rows)


async def get_brew_session(key: str, session_id: str) -> BrewSessionResponse:
    """One brew session with the recipe it was brewed from."""
    parsed = await _get("brew-sessions/{session_id}", f"/{session_id}", key, None, single=True)
    sessions = _sessions(parsed or {})
    if not sessions or not isinstance(sessions[0], dict):
        raise _fail(404, "brewersfriend_not_found", "Brewer's Friend has no such brew session")
    item = sessions[0]
    return BrewSessionResponse(
        brew_session=BrewSessionDetail(
            **_project(item, _SUMMARY_FIELDS),
            recipe=SessionRecipe(**_project(item.get("recipe"), _RECIPE_FIELDS)),
        )
    )
