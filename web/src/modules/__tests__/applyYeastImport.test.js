/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 */

import { describe, expect, it } from 'vitest'
import { Batch } from '@/modules/classes'
import { BrewfatherBatch } from '@/modules/classes/BrewfatherBatch'
import { applyYeastImport } from '@/modules/applyYeastImport'

const LIBRARY = [
  { productId: 'WLP001', name: 'California Ale', laboratory: 'White Labs' },
  { productId: 'SAFALE-US-05', name: 'SafAle US-05', laboratory: 'Fermentis' }
]

describe('applyYeastImport', () => {
  it('links a certain product-id match and stores the source profile', () => {
    const batch = new Batch()
    const source = applyYeastImport(
      batch,
      [{ name: 'California Ale', laboratory: 'White Labs', productId: 'WLP001', attenuation: 76 }],
      LIBRARY
    )
    expect(batch.yeastProductId).toBe('WLP001')
    expect(batch.yeastAttenuationMin).toBe(76)
    expect(source.manufacturer).toBe('White Labs')
  })

  it('leaves a partial identifier unlinked but reports it for suggestions', () => {
    const batch = new Batch()
    const source = applyYeastImport(
      batch,
      [{ name: 'Safale American', laboratory: 'Fermentis', productId: 'US-05' }],
      LIBRARY
    )
    expect(batch.yeast).toBe('Safale American')
    expect(batch.yeastProductId).toBe('')
    expect(source).toEqual({ manufacturer: 'Fermentis', productId: 'US-05', name: 'Safale American' })
  })

  it('leaves the batch alone when the source has no yeast', () => {
    const batch = new Batch({ yeast: 'Mine', yeastProductId: 'WLP001', notes: 'n' })
    applyYeastImport(batch, [], LIBRARY)
    expect(batch).toMatchObject({ yeast: 'Mine', yeastProductId: 'WLP001', notes: 'n' })
  })

  it('does not repeat an additional-yeast line already in the notes', () => {
    const batch = new Batch({ notes: 'Additional yeast: B' })
    applyYeastImport(batch, [{ name: 'A' }, { name: 'B' }], LIBRARY)
    expect(batch.notes).toBe('Additional yeast: B')
  })
})

describe('BrewfatherBatch yeasts', () => {
  it('reads every yeast the endpoint returns', () => {
    const b = BrewfatherBatch.fromJson({
      brewfatherId: 'x',
      yeasts: [{ name: 'A', laboratory: 'Omega' }]
    })
    expect(b.yeasts).toEqual([{ name: 'A', laboratory: 'Omega' }])
    expect(BrewfatherBatch.fromJson({ brewfatherId: 'y' }).yeasts).toEqual([])
  })
})
