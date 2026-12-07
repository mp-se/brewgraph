# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""The beer a storage vessel holds: the one place that decides batch versus own fields.

While a live batch is linked the batch is the single source and the vessel's own
`beer_*` fields are ignored (they are kept, not cleared). Without a live batch the
vessel's own fields apply. Every reader of a vessel's beer calls `resolve_vessel_beer`.
"""
from dataclasses import dataclass
from typing import Iterable, Literal, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from core.models.registry import resolve_model
from oss.schemas.batch import abv_from_gravity

BeerSource = Literal["batch", "vessel", "none"]
OWN_FIELDS = ("beer_name", "beer_style", "beer_abv", "beer_ibu", "beer_ebc")


@dataclass(frozen=True)
class VesselBeer:
    """The effective beer of a vessel and where it came from."""

    name: Optional[str]
    style: Optional[str]
    abv: Optional[float]
    ibu: Optional[float]
    ebc: Optional[float]
    source: BeerSource


def batch_abv(batch) -> Optional[float]:
    """Measured ABV when both measured gravities exist, else the planned one."""
    measured = abv_from_gravity(batch.og_measured, batch.fg_measured)
    return measured if measured is not None else batch.abv


def resolve_vessel_beer(vessel, batch) -> VesselBeer:
    """Effective beer of `vessel`; `batch` is its live linked batch, or None.

    A vessel without a batch and without an own beer name resolves to source `none`
    with every value empty.
    """
    if batch is not None:
        return VesselBeer(batch.name or None, batch.style, batch_abv(batch),
                          batch.ibu, batch.ebc, "batch")
    if vessel is not None and vessel.beer_name:
        return VesselBeer(vessel.beer_name, vessel.beer_style, vessel.beer_abv,
                          vessel.beer_ibu, vessel.beer_ebc, "vessel")
    return VesselBeer(None, None, None, None, None, "none")


def live_batches_by_id(db_session: Session, batch_ids: Iterable) -> dict:
    """The linked batches that are not soft-deleted, keyed by id."""
    ids = {batch_id for batch_id in batch_ids if batch_id is not None}
    if not ids:
        return {}
    batch_model = resolve_model("Batch")  # resolved late: the model imports this module
    rows = db_session.scalars(
        select(batch_model).where(batch_model.id.in_(ids), batch_model.deleted_at.is_(None))
    ).all()
    return {batch.id: batch for batch in rows}


def own_beer_is_empty(vessel) -> bool:
    """True when none of the vessel's own beer fields holds a value."""
    return all(getattr(vessel, field) is None for field in OWN_FIELDS)


def clear_own_beer(vessel) -> None:
    """Reset the vessel's own beer fields (the vessel is cleaned or emptied)."""
    for field in OWN_FIELDS:
        setattr(vessel, field, None)


def keep_batch_beer(vessel, batch) -> None:
    """Keep a copy of the batch's beer on a vessel that stops using it.

    Only when the vessel's own fields are empty; values the brewer typed stay as they are.
    """
    if batch is None or not own_beer_is_empty(vessel):
        return
    beer = resolve_vessel_beer(vessel, batch)
    vessel.beer_name = beer.name
    vessel.beer_style = beer.style
    vessel.beer_abv = beer.abv
    vessel.beer_ibu = beer.ibu
    vessel.beer_ebc = beer.ebc
