# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Number checks for untrusted JSON values."""
import math
from typing import Any


def finite_float(value: Any) -> float | None:
    """The value as a float when it is a finite int or float, else None.

    A bool is not a number here, and an integer too large for a float counts as not finite:
    `float()` and `math.isfinite()` raise `OverflowError` on it instead of returning infinity.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if math.isfinite(number) else None


def celsius_from_fahrenheit(value: float) -> float | None:
    """The Celsius value of a Fahrenheit temperature, or None when the conversion overflows."""
    celsius = (value - 32) * 5 / 9
    return celsius if math.isfinite(celsius) else None
