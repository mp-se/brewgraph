# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Clients read `lastSeenAt`; the API never sends `lastSeen` or `last_seen`."""

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
STALE = re.compile(r"\blast_seen\b|\blastSeen\b(?!At)")
SUFFIXES = {".vue", ".ts", ".js"}


def test_clients_do_not_read_stale_last_seen():
    """No web or display source mentions the stale field names."""
    offenders = []
    for root in ("web/src", "web/e2e", "display/src"):
        base = REPO_ROOT / root
        if not base.exists():
            continue
        for path in base.rglob("*"):
            if path.suffix in SUFFIXES and path.is_file():
                for no, line in enumerate(path.read_text().splitlines(), 1):
                    if STALE.search(line):
                        offenders.append(f"{path.relative_to(REPO_ROOT)}:{no}")
    assert not offenders, offenders
