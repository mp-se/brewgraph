# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""The yeast library and the one place that decides which yeast profile a batch has.

A batch carries its own profile (attenuation and temperature range, flocculation, type).
Anything that needs a strain's characteristics reads it through `resolve_yeast_profile`:
the batch's own profile when any of its fields is set, otherwise the library entry the
batch is linked to by `yeast_product_id`. The second case covers batches created before
the profile existed.
"""
import json
import logging
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from oss.schemas.yeast_strain import YeastStrainRead

logger = logging.getLogger(__name__)

_DATA_PATH = Path(__file__).parent.parent.parent / "data" / "yeast_strains.json"


@dataclass(frozen=True)
class YeastProfile:
    """The characteristics of a batch's yeast; any field may be unknown."""

    attenuation_min: Optional[float] = None
    attenuation_max: Optional[float] = None
    temp_min: Optional[float] = None
    temp_max: Optional[float] = None
    flocculation: Optional[str] = None
    type: Optional[str] = None

    def is_empty(self) -> bool:
        """True when no field has a value."""
        return all(value is None for value in vars(self).values())


def load_strains() -> list[YeastStrainRead]:
    """Read the static dataset from disk, returning an empty list if missing.

    Validated into schema objects once rather than per request: the dataset is
    static for the process's lifetime.
    """
    if not _DATA_PATH.exists():
        logger.warning("yeast_strains.json not found at %s — library is empty", _DATA_PATH)
        return []
    with open(_DATA_PATH, encoding="utf-8") as f:
        raw: list[dict[str, Any]] = json.load(f)
    strains = [YeastStrainRead.model_validate(s) for s in raw]
    logger.info("Loaded %d yeast strains from %s", len(strains), _DATA_PATH)
    return strains


@lru_cache(maxsize=1)
def _by_product_id() -> dict[str, YeastStrainRead]:
    return {
        strain.product_id.casefold(): strain for strain in load_strains() if strain.product_id
    }


@lru_cache(maxsize=1)
def _by_id() -> dict[str, YeastStrainRead]:
    return {strain.id.casefold(): strain for strain in load_strains()}


def find_strain(product_id: Optional[str]) -> Optional[YeastStrainRead]:
    """The library entry for a stored `yeast_product_id`.

    Matches the entry's `productId` without regard to case; falls back to the entry's
    `id` for values stored before `productId` was the key.
    """
    if not product_id:
        return None
    key = product_id.strip().casefold()
    return _by_product_id().get(key) or _by_id().get(key)


def resolve_yeast_profile(batch) -> Optional[YeastProfile]:
    """The profile that applies to `batch`, or None when nothing is known."""
    own = YeastProfile(
        attenuation_min=batch.yeast_attenuation_min,
        attenuation_max=batch.yeast_attenuation_max,
        temp_min=batch.yeast_temp_min,
        temp_max=batch.yeast_temp_max,
        flocculation=batch.yeast_flocculation,
        type=batch.yeast_type,
    )
    if not own.is_empty():
        return own
    strain = find_strain(batch.yeast_product_id)
    if strain is None:
        return None
    return YeastProfile(
        attenuation_min=strain.attenuation_min,
        attenuation_max=strain.attenuation_max,
        temp_min=strain.temp_min_c,
        temp_max=strain.temp_max_c,
        flocculation=strain.flocculation,
        type=strain.type,
    )
