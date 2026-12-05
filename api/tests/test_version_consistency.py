# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""The release version is the same in the API package, the API settings and the web package."""
import json
import tomllib
from pathlib import Path

from core.config import Settings

ROOT = Path(__file__).resolve().parents[2]


def test_release_version_is_the_same_everywhere():
    """pyproject.toml, the API settings default and web/package.json carry one version."""
    pyproject = tomllib.loads((ROOT / "api" / "pyproject.toml").read_text(encoding="utf-8"))
    web = json.loads((ROOT / "web" / "package.json").read_text(encoding="utf-8"))
    versions = {
        "api/pyproject.toml": pyproject["project"]["version"],
        "api/core/config.py": Settings.model_fields.get("version").default,
        "web/package.json": web["version"],
    }
    assert len(set(versions.values())) == 1, versions
