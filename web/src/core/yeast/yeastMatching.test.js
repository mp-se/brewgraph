/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import library from '../../../../api/data/yeast_strains.json'
import { describe, expect, it } from 'vitest'
import {
  certainMatch,
  filterByManufacturer,
  laboratoryForManufacturer,
  normalizeForComparison,
  searchStrains,
  suggestStrains
} from './yeastMatching'

// The real library, in the shape the API serves it (camelCase `productId`).
const strains = library.map((s) => ({ ...s, productId: s.product_id }))

const byProductId = (productId) => strains.find((s) => s.productId === productId)

describe('normalizeForComparison', () => {
  it('lower-cases and drops everything but letters and digits', () => {
    expect(normalizeForComparison('SAFALE-US-05')).toBe('safaleus05')
    expect(normalizeForComparison("Mangrove Jack's")).toBe('mangrovejacks')
    expect(normalizeForComparison('Lallemand (LalBrew)')).toBe('lallemandlalbrew')
    expect(normalizeForComparison(null)).toBe('')
  })
})

describe('certainMatch', () => {
  it('matches a White Labs product id', () => {
    expect(certainMatch('WLP001', strains)).toBe(byProductId('WLP001'))
    expect(certainMatch('wlp-001', strains)).toBe(byProductId('WLP001'))
  })

  it('matches a Wyeast product id', () => {
    expect(certainMatch('1388', strains)).toBe(byProductId('1388'))
  })

  it('does not treat a partial identifier as certain', () => {
    expect(byProductId('SAFALE-US-05')).toBeDefined()
    expect(certainMatch('US-05', strains)).toBeNull()
  })

  it('has no certain match for an empty identifier', () => {
    expect(certainMatch('', strains)).toBeNull()
    expect(certainMatch(undefined, strains)).toBeNull()
  })
})

describe('laboratoryForManufacturer', () => {
  it.each([
    ['Wyeast Labs', 'Wyeast'],
    ['Lallemand (LalBrew)', 'Lallemand'],
    ['White Labs', 'White Labs'],
    ['Fermentis', 'Fermentis'],
    ["Mangrove Jack's", "Mangrove Jack's"]
  ])('maps %s to %s', (manufacturer, laboratory) => {
    expect(laboratoryForManufacturer(manufacturer, strains)).toBe(laboratory)
  })

  it('maps an unknown manufacturer to nothing and filters nothing', () => {
    expect(laboratoryForManufacturer('Home Brew Co', strains)).toBeNull()
    expect(filterByManufacturer(strains, 'Home Brew Co')).toHaveLength(strains.length)
    expect(laboratoryForManufacturer('', strains)).toBeNull()
  })

  it('filters the list to the manufacturer', () => {
    const filtered = filterByManufacturer(strains, 'Lallemand (LalBrew)')
    expect(filtered.length).toBeGreaterThan(0)
    expect(filtered.every((s) => s.laboratory === 'Lallemand')).toBe(true)
  })
})

describe('suggestStrains', () => {
  it('suggests SafAle US-05 for Fermentis product id US-05', () => {
    const found = suggestStrains(
      { manufacturer: 'Fermentis', productId: 'US-05', name: 'Safale American' },
      strains
    )
    expect(found).toContain(byProductId('SAFALE-US-05'))
    expect(found.length).toBeLessThanOrEqual(3)
  })

  it('suggests LalBrew Diamond for "Diamond Lager" without a product id', () => {
    const found = suggestStrains(
      { manufacturer: 'Lallemand (LalBrew)', productId: '', name: 'Diamond Lager' },
      strains
    )
    expect(found.map((s) => s.name)).toContain('LalBrew Diamond')
  })

  it('suggests WLP940 for "Mexican Lager" from White Labs', () => {
    const found = suggestStrains(
      { manufacturer: 'White Labs', productId: 'WLP940', name: 'Mexican Lager' },
      strains
    )
    expect(found[0]).toBe(byProductId('WLP940'))
    expect(found.every((s) => s.laboratory === 'White Labs')).toBe(true)
  })

  it('puts the strain of an own batch with the same yeast text first', () => {
    const own = [{ yeast: 'Diamond Lager', yeastProductId: 'wlp001' }]
    const found = suggestStrains(
      { manufacturer: '', productId: '', name: 'diamond  lager' },
      strains,
      own
    )
    expect(found[0]).toBe(byProductId('WLP001'))
    expect(found.map((s) => s.name)).toContain('LalBrew Diamond')
  })

  it('offers at most three and none for an empty source', () => {
    expect(suggestStrains({ productId: 'WLP' }, strains)).toHaveLength(3)
    expect(suggestStrains({}, strains)).toEqual([])
  })
})

describe('searchStrains', () => {
  it('matches every word across name, product id and laboratory', () => {
    expect(searchStrains(strains, 'safale us-05')[0]).toBe(byProductId('SAFALE-US-05'))
    expect(searchStrains(strains, 'lalbrew nova')).toContain(byProductId('LALBREW-NOVALAGER'))
    expect(searchStrains(strains, 'novalager')[0]).toBe(byProductId('LALBREW-NOVALAGER'))
  })

  it('finds nothing for a query no strain satisfies', () => {
    expect(searchStrains(strains, 'zzzqqq')).toEqual([])
    const american = searchStrains(strains, 'safale american')
    expect(american.every((s) => /safale/i.test(s.name + s.productId))).toBe(true)
  })

  it('lists the manufacturer strains for an empty query', () => {
    const found = searchStrains(strains, '  ', { manufacturer: 'Lallemand (LalBrew)' })
    expect(found.length).toBeGreaterThan(0)
    expect(found.every((s) => s.laboratory === 'Lallemand')).toBe(true)
  })

  it('falls back to all strains when the manufacturer is unknown', () => {
    expect(searchStrains(strains, '', { manufacturer: 'Home Brew Co', limit: 5 })).toEqual(strains.slice(0, 5))
  })

  it('puts the suggestions first for an empty query, once', () => {
    const x = byProductId('WLP940')
    const found = searchStrains(strains, '', { suggestions: [x, x] })
    expect(found[0]).toBe(x)
    expect(found.filter((s) => s === x)).toHaveLength(1)
  })

  it('does not force suggestions into a query result', () => {
    const x = byProductId('WLP940')
    expect(searchStrains(strains, 'novalager', { suggestions: [x] })).not.toContain(x)
  })

  it('honours the limit and defaults to 50', () => {
    expect(searchStrains(strains, '', { limit: 3 })).toHaveLength(3)
    expect(searchStrains(strains, '')).toHaveLength(50)
  })

  it('ranks an exact product id first', () => {
    const found = searchStrains(strains, 'wlp001')
    expect(found[0]).toBe(byProductId('WLP001'))
  })
})
