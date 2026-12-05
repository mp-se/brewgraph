# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Brewer's Friend brew sessions, read with the key set in the server configuration.

The key is ``BREWERS_FRIEND_API_KEY`` and never reaches the client; the app's own API key
authenticates the request as on every other route.
"""
from fastapi import Depends, Path, Query
from fastapi.routing import APIRouter

from core.errors import ApiError
from core.openapi_tags import INTEGRATIONS
from core.schemas.errors import error_responses
from oss.extensions.auth import oss_auth_provider as api_key_auth
from oss.services import brewers_friend as service

router = APIRouter(
    prefix="/api/integrations/brewers-friend",
    tags=[INTEGRATIONS],
    dependencies=[Depends(api_key_auth)],
)

_UPSTREAM_ERRORS = {
    **error_responses(404, 429),
    424: {"description": "No Brewer's Friend key is configured on the server"},
    502: {"description": "Brewer's Friend failed or rejected the key"},
    504: {"description": "Brewer's Friend did not answer in time"},
}


def brewers_friend_key() -> str:
    """The Brewer's Friend key the routes call upstream with: ``BREWERS_FRIEND_API_KEY``.

    The key source is a dependency so a deployment can supply it differently, through
    ``app.dependency_overrides[brewers_friend_key]``. Without a configured key the answer is a
    424 ``brewersfriend_not_configured``.
    """
    key = service.configured_key()
    if key is None:
        raise ApiError(
            424,
            "brewersfriend_not_configured",
            "The Brewer's Friend key is not configured, unable to fetch data.",
        )
    return key


@router.get(
    "/brew-sessions",
    response_model=service.BrewSessionList,
    responses=_UPSTREAM_ERRORS,
)
async def list_brew_sessions(
    key: str = Depends(brewers_friend_key),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
) -> service.BrewSessionList:
    """List the key holder's Brewer's Friend brew sessions, one page."""
    return await service.list_brew_sessions(key, limit, offset)


@router.get(
    "/brew-sessions/{session_id}",
    response_model=service.BrewSessionResponse,
    responses=_UPSTREAM_ERRORS,
)
async def get_brew_session(
    session_id: str = Path(pattern=r"^[0-9]{1,18}$"),
    key: str = Depends(brewers_friend_key),
) -> service.BrewSessionResponse:
    """Read one Brewer's Friend brew session with the recipe it was brewed from."""
    return await service.get_brew_session(key, session_id)
