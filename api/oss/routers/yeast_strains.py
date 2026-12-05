# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Yeast strain library endpoint — serves the static community dataset."""
from fastapi.routing import APIRouter

from oss.schemas.yeast_strain import YeastStrainRead
from oss.services.yeast_profile import load_strains

# No auth dependency since this is a static public dataset
router = APIRouter(prefix="/api/yeast-strains", tags=["yeast"])

_strains: list[YeastStrainRead] = load_strains()


@router.get("", response_model=list[YeastStrainRead])
async def list_yeast_strains():
    """Return all yeast strains in the community dataset."""
    return _strains
