/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 *
 * This file is part of BrewGraph. For open source use it is licensed under
 * the GNU General Public License v3.0. For commercial use without source
 * disclosure, a separate Commercial License is required.
 * See LICENSE for details.
 */

/** The beer a vessel shows, as resolved by the API: its batch's values, else its own fields. */
export interface ResolvedBeer {
  name: string | null
  style: string | null
  abv: number | null
  ibu: number | null
  ebc: number | null
  source: 'batch' | 'vessel' | 'none'
}

/** What a vessel, tap or row shows when it has no beer information. */
export const NO_BATCH_LABEL = 'No batch'

export function emptyResolvedBeer(): ResolvedBeer {
  return { name: null, style: null, abv: null, ibu: null, ebc: null, source: 'none' }
}

/** Reads a `resolvedBeer` wire object; anything missing or malformed is "no beer". */
export function parseResolvedBeer(value: unknown): ResolvedBeer {
  if (value == null || typeof value !== 'object') return emptyResolvedBeer()
  const v = value as Record<string, unknown>
  const num = (x: unknown) => (typeof x === 'number' ? x : null)
  const str = (x: unknown) => (typeof x === 'string' && x !== '' ? x : null)
  const source = v.source === 'batch' || v.source === 'vessel' ? v.source : 'none'
  return {
    name: str(v.name),
    style: str(v.style),
    abv: num(v.abv),
    ibu: num(v.ibu),
    ebc: num(v.ebc),
    source
  }
}

/** The text a list shows for a resolved beer: its name, or "No batch" when nothing is known. */
export function beerLabel(beer: ResolvedBeer | null | undefined): string {
  return beer?.name || NO_BATCH_LABEL
}
