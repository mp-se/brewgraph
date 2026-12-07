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

import { describe, expect, it } from 'vitest'
import { NO_BATCH_LABEL, beerLabel, emptyResolvedBeer, parseResolvedBeer } from './resolvedBeer'

describe('parseResolvedBeer', () => {
  it('reads a resolved beer from the wire', () => {
    expect(
      parseResolvedBeer({ name: 'Wit', style: 'Witbier', abv: 4.8, ibu: 14, ebc: 7, source: 'batch' })
    ).toEqual({ name: 'Wit', style: 'Witbier', abv: 4.8, ibu: 14, ebc: 7, source: 'batch' })
  })

  it('treats a missing or malformed value as no beer', () => {
    expect(parseResolvedBeer(undefined)).toEqual(emptyResolvedBeer())
    expect(parseResolvedBeer('x')).toEqual(emptyResolvedBeer())
    expect(parseResolvedBeer({ name: '', abv: '4', source: 'other' })).toEqual(emptyResolvedBeer())
  })
})

describe('beerLabel', () => {
  it('shows the name, or "No batch" when nothing is known', () => {
    expect(beerLabel({ ...emptyResolvedBeer(), name: 'Wit', source: 'vessel' })).toBe('Wit')
    expect(beerLabel(emptyResolvedBeer())).toBe(NO_BATCH_LABEL)
    expect(beerLabel(null)).toBe('No batch')
  })
})
