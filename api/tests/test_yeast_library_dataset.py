# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Invariants of the bundled yeast library that lookups by `productId` rely on."""
import json
from collections import Counter
from pathlib import Path

DATASET = Path(__file__).resolve().parents[1] / "data" / "yeast_strains.json"


def _entries() -> list[dict]:
    return json.loads(DATASET.read_text(encoding="utf-8"))


def test_product_id_is_unique_without_regard_to_case():
    """A `yeast_product_id` resolves to exactly one entry."""
    counts = Counter(e["product_id"].casefold() for e in _entries() if e.get("product_id"))
    assert [pid for pid, n in counts.items() if n > 1] == []


def test_every_entry_has_a_product_id():
    """The library key is present on every entry."""
    assert [e["id"] for e in _entries() if not e.get("product_id")] == []


def test_id_is_unique():
    """The dataset's own key is unique."""
    counts = Counter(e["id"] for e in _entries())
    assert [key for key, n in counts.items() if n > 1] == []


def test_type_and_flocculation_use_the_batch_vocabulary():
    """A strain's values can be copied into a batch profile without being refused."""
    types = {
        "ale", "lager", "wheat", "kveik", "brett", "lactic", "mixed", "wine", "champagne", "other"
    }
    flocculations = {"low", "medium", "high", "very_high"}
    for entry in _entries():
        assert entry.get("type") is None or entry["type"] in types, entry["id"]
        floc = entry.get("flocculation")
        assert floc is None or floc in flocculations, entry["id"]
