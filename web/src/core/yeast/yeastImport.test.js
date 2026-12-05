/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import library from '../../../../api/data/yeast_strains.json'
import { describe, expect, it } from 'vitest'
import {
  additionalYeastLine,
  appendAdditionalYeasts,
  emptyFieldsOnly,
  emptyYeastFields,
  mapSourceYeasts,
  normalizeFlocculation,
  normalizeYeastType
} from './yeastImport'

const strains = library.map((s) => ({ ...s, productId: s.product_id }))

describe('vocabulary mapping', () => {
  it.each([
    ['Low', 'low'],
    ['Medium', 'medium'],
    ['HIGH', 'high'],
    ['Very High', 'very_high'],
    ['very_high', 'very_high'],
    ['Medium-High', null],
    ['', null],
    [undefined, null]
  ])('flocculation %s -> %s', (raw, expected) => {
    expect(normalizeFlocculation(raw)).toBe(expected)
  })

  it.each([
    ['Ale', 'ale'],
    ['Lager', 'lager'],
    ['Wheat', 'wheat'],
    ['Wine', 'wine'],
    ['Champagne', 'champagne'],
    ['Kveik', 'kveik'],
    ['Sour', null],
    [null, null]
  ])('type %s -> %s', (raw, expected) => {
    expect(normalizeYeastType(raw)).toBe(expected)
  })
})

describe('additionalYeastLine', () => {
  it('writes name, laboratory, amount and unit', () => {
    expect(
      additionalYeastLine({ name: 'Brett C', laboratory: 'Omega', amount: 1, unit: 'pkg' })
    ).toBe('Additional yeast: Brett C (Omega, 1 pkg)')
  })

  it('leaves out what the source does not give', () => {
    expect(additionalYeastLine({ name: 'Brett C' })).toBe('Additional yeast: Brett C')
    expect(additionalYeastLine({ name: 'Brett C', laboratory: 'Omega' })).toBe(
      'Additional yeast: Brett C (Omega)'
    )
  })
})

describe('mapSourceYeasts', () => {
  const diamond = {
    name: 'Diamond Lager',
    laboratory: 'Lallemand (LalBrew)',
    productId: '',
    attenuation: 82,
    minTemp: 10,
    maxTemp: 15,
    flocculation: 'High',
    type: 'Lager'
  }

  it('stores the source profile without linking when the product id is empty', () => {
    const { fields, source } = mapSourceYeasts([diamond], strains)
    expect(fields).toEqual({
      yeast: 'Diamond Lager',
      yeastProductId: '',
      yeastAttenuationMin: 82,
      yeastAttenuationMax: 82,
      yeastTempMin: 10,
      yeastTempMax: 15,
      yeastFlocculation: 'high',
      yeastType: 'lager'
    })
    expect(source).toEqual({
      manufacturer: 'Lallemand (LalBrew)',
      productId: '',
      name: 'Diamond Lager'
    })
  })

  it('sets the product id only on a certain match, and stores the library productId', () => {
    const certain = mapSourceYeasts([{ name: 'US-05', laboratory: 'Fermentis', productId: 'wlp001' }], strains)
    expect(certain.fields.yeastProductId).toBe('WLP001')
    const partial = mapSourceYeasts([{ name: 'Safale American', laboratory: 'Fermentis', productId: 'US-05' }], strains)
    expect(partial.fields.yeastProductId).toBe('')
  })

  it('drops values that cannot be stored', () => {
    const { fields } = mapSourceYeasts(
      [{ name: 'X', attenuation: 120, minTemp: 20, maxTemp: 10, flocculation: 'Medium-High', type: 'Sour' }],
      strains
    )
    expect(fields.yeastAttenuationMin).toBeNull()
    expect(fields.yeastTempMin).toBeNull()
    expect(fields.yeastTempMax).toBeNull()
    expect(fields.yeastFlocculation).toBeNull()
    expect(fields.yeastType).toBeNull()
  })

  it('stores the first yeast and lists every other as a line', () => {
    const { fields, additionalLines } = mapSourceYeasts(
      [diamond, { name: 'Brett C', laboratory: 'Omega', amount: 5, unit: 'g' }, { name: 'Lacto' }],
      strains
    )
    expect(fields.yeast).toBe('Diamond Lager')
    expect(additionalLines).toEqual([
      'Additional yeast: Brett C (Omega, 5 g)',
      'Additional yeast: Lacto'
    ])
  })

  it('maps a recipe without yeast to empty fields', () => {
    expect(mapSourceYeasts([], strains).fields).toEqual(emptyYeastFields())
  })
})

describe('emptyFieldsOnly', () => {
  const incoming = {
    ...emptyYeastFields(),
    yeast: 'Diamond Lager',
    yeastAttenuationMin: 82,
    yeastAttenuationMax: 82,
    yeastType: 'lager'
  }

  it('offers only the fields the batch has not set', () => {
    const patch = emptyFieldsOnly(
      { yeast: 'My own name', yeastAttenuationMin: 70, yeastAttenuationMax: null, yeastType: '' },
      incoming
    )
    expect(patch).toEqual({ yeastAttenuationMax: 82, yeastType: 'lager' })
  })

  it('offers nothing when everything is set', () => {
    expect(
      emptyFieldsOnly(
        { yeast: 'a', yeastAttenuationMin: 1, yeastAttenuationMax: 2, yeastType: 'ale' },
        incoming
      )
    ).toEqual({})
  })
})

describe('appendAdditionalYeasts', () => {
  it('appends one line each after the existing notes', () => {
    expect(appendAdditionalYeasts('Dry hop later', ['Additional yeast: A', 'Additional yeast: B'])).toBe(
      'Dry hop later\nAdditional yeast: A\nAdditional yeast: B'
    )
    expect(appendAdditionalYeasts('', ['Additional yeast: A'])).toBe('Additional yeast: A')
  })

  it('does not repeat a line already in the notes', () => {
    const notes = 'x\nAdditional yeast: A'
    expect(appendAdditionalYeasts(notes, ['Additional yeast: A'])).toBe(notes)
  })
})
