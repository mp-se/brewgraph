# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""The glass size a KegMon reports with a pour event, applied to the tap the token names."""
from sqlalchemy.orm import object_session

from oss.precision import quantise


def apply_glass_size(tap, payload: dict) -> bool:
    """Overwrite `Tap.glass_size` with the event's `glassSize` (litres); return whether it changed.

    The schema has already dropped an unusable value; a stable-volume event (no `pour`) is ignored.
    """
    raw = payload.get("glassSize")
    if raw is None or payload.get("pour") is None:
        return False
    glass_size = quantise(float(raw), "volume")
    if glass_size <= 0 or glass_size == tap.glass_size:
        return False
    tap.glass_size = glass_size
    object_session(tap).commit()
    return True
