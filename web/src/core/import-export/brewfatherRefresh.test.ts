/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, expect, it } from 'vitest'
import {
  brewfatherRawToRefreshSource,
  brewfatherRefreshOffer,
  withStrainLink,
  type BrewfatherRefreshSource,
  type RefreshableFields
} from './brewfatherRefresh'

const library = [
  { productId: 'SAFALE-US-05', name: 'Safale American US-05', laboratory: 'Fermentis' },
  { productId: 'SAFALE-S-04', name: 'Safale English S-04', laboratory: 'Fermentis' },
  { productId: 'WLP001', name: 'California Ale', laboratory: 'White Labs' }
]

const source: BrewfatherRefreshSource = {
  name: 'Brewfather IPA',
  style: 'American IPA',
  brewer: 'Magnus',
  og: 1.065,
  fg: 1.012,
  ibu: 42.4,
  ebc: 11.6,
  volume: 20,
  carbonation: 2.4,
  yeasts: [
    {
      name: 'Safale American',
      laboratory: 'Fermentis',
      productId: 'US-05',
      attenuation: 81,
      minTemp: 15,
      maxTemp: 22,
      flocculation: 'Medium',
      type: 'Ale'
    }
  ]
}

const emptyBatch: Partial<RefreshableFields> = {
  name: '',
  style: '',
  brewer: '',
  og: null,
  fg: null,
  ibu: null,
  ebc: null,
  volume: null,
  carbonationVolumes: null,
  notes: '',
  yeast: '',
  yeastProductId: '',
  yeastAttenuationMin: null,
  yeastAttenuationMax: null,
  yeastTempMin: null,
  yeastTempMax: null,
  yeastFlocculation: null,
  yeastType: null
}

describe('brewfatherRefreshOffer', () => {
  it('offers every considered field the batch has empty', () => {
    const offer = brewfatherRefreshOffer(emptyBatch, source, library)
    expect(offer.patch).toEqual({
      name: 'Brewfather IPA',
      style: 'American IPA',
      brewer: 'Magnus',
      og: 1.065,
      fg: 1.012,
      ibu: 42,
      ebc: 12,
      volume: 20,
      carbonationVolumes: 2.4,
      yeast: 'Safale American',
      yeastAttenuationMin: 81,
      yeastAttenuationMax: 81,
      yeastTempMin: 15,
      yeastTempMax: 22,
      yeastFlocculation: 'medium',
      yeastType: 'ale'
    })
    expect(offer.hasUpdates).toBe(true)
    expect(offer.entries.map((e) => e.field)).toEqual(Object.keys(offer.patch))
    expect(offer.entries.find((e) => e.field === 'yeastTempMin')).toMatchObject({
      label: 'Temperature min',
      value: 15,
      kind: 'temperature'
    })
  })

  it('treats a missing field of the batch as empty', () => {
    expect(brewfatherRefreshOffer({}, { style: 'Stout' }, library).patch).toEqual({ style: 'Stout' })
  })

  it('never offers a field the brewer set, even to a different value', () => {
    const offer = brewfatherRefreshOffer(
      {
        ...emptyBatch,
        name: 'My name',
        style: 'My style',
        og: 1.05,
        ibu: 30,
        yeast: 'My yeast',
        yeastAttenuationMin: 70,
        yeastType: 'lager'
      },
      source,
      library
    )
    for (const field of ['name', 'style', 'og', 'ibu', 'yeast', 'yeastAttenuationMin', 'yeastType']) {
      expect(offer.patch).not.toHaveProperty(field)
    }
    expect(offer.patch).toMatchObject({ brewer: 'Magnus', fg: 1.012, yeastAttenuationMax: 81 })
  })

  it('does not offer fields outside the considered set', () => {
    const offer = brewfatherRefreshOffer(emptyBatch, {
      ...source,
      // Fields a Brewfather batch carries that a refresh must never offer.
      ...({ brewDate: '2026-01-01', status: 'Fermenting', abv: 6.5, measuredOg: 1.06 } as object)
    }, library)
    const allowed = [
      'name', 'style', 'brewer', 'og', 'fg', 'ibu', 'ebc', 'volume', 'carbonationVolumes', 'notes',
      'yeast', 'yeastProductId', 'yeastAttenuationMin', 'yeastAttenuationMax', 'yeastTempMin',
      'yeastTempMax', 'yeastFlocculation', 'yeastType'
    ]
    for (const key of Object.keys(offer.patch)) expect(allowed).toContain(key)
    for (const never of ['brewDate', 'status', 'abv', 'fermentationSteps', 'dryHops', 'packageDate',
      'ogMeasured', 'fgMeasured', 'brewfatherBatchId', 'gravityDeviceId']) {
      expect(offer.patch).not.toHaveProperty(never)
    }
  })

  it('treats the 0 Brewfather sends for a missing value as no value', () => {
    const offer = brewfatherRefreshOffer(
      emptyBatch,
      { name: 'X', og: 0, fg: 0, ibu: 0.2, ebc: 0, volume: 0, carbonation: 0 },
      library
    )
    expect(offer.patch).toEqual({ name: 'X' })
  })

  it('offers the library link only on a certain product-id match', () => {
    const certain = brewfatherRefreshOffer(
      emptyBatch,
      { yeasts: [{ name: 'Safale American', productId: 'safale-us-05' }] },
      library
    )
    expect(certain.patch.yeastProductId).toBe('SAFALE-US-05')
    expect(certain.suggestions).toEqual([])

    const uncertain = brewfatherRefreshOffer(emptyBatch, source, library)
    expect(uncertain.patch).not.toHaveProperty('yeastProductId')
  })

  it('does not offer a link for a batch that is already linked', () => {
    const offer = brewfatherRefreshOffer(
      { ...emptyBatch, yeast: 'Own', yeastProductId: 'WLP001' },
      { yeasts: [{ name: 'Own', productId: 'SAFALE-US-05' }] },
      library
    )
    expect(offer.patch).not.toHaveProperty('yeastProductId')
    expect(offer.suggestions).toEqual([])
  })

  it('suggests manufacturer-filtered strains for an unlinked yeast', () => {
    const offer = brewfatherRefreshOffer(emptyBatch, source, library)
    expect(offer.yeastSource).toEqual({
      manufacturer: 'Fermentis',
      productId: 'US-05',
      name: 'Safale American'
    })
    expect(offer.suggestions.map((s) => s.productId)).toEqual(['SAFALE-US-05'])
  })

  it('suggests for a yeast text the batch already has, using the source names', () => {
    const offer = brewfatherRefreshOffer(
      { ...emptyBatch, yeast: 'US-05', yeastAttenuationMin: 80 },
      source,
      library
    )
    expect(offer.patch).not.toHaveProperty('yeast')
    expect(offer.suggestions.map((s) => s.productId)).toEqual(['SAFALE-US-05'])
  })

  it('suggests nothing without a yeast text', () => {
    const offer = brewfatherRefreshOffer(emptyBatch, { name: 'X' }, library)
    expect(offer.suggestions).toEqual([])
  })

  it('suggests the strain the brewer already chose for the same yeast first', () => {
    const offer = brewfatherRefreshOffer(emptyBatch, source, library, [
      { yeast: 'Safale American', yeastProductId: 'SAFALE-S-04' }
    ])
    expect(offer.suggestions[0].productId).toBe('SAFALE-S-04')
  })

  it('falls back to the first yeast name when the source lists no yeasts', () => {
    const offer = brewfatherRefreshOffer(
      emptyBatch,
      { yeastName: 'Kveik', yeastProductId: '' },
      library
    )
    expect(offer.patch).toEqual({ yeast: 'Kveik' })
  })

  it('appends additional yeasts to the notes after the brewer text', () => {
    const offer = brewfatherRefreshOffer(
      { ...emptyBatch, notes: 'Dry hop later' },
      { yeasts: [{ name: 'A' }, { name: 'Brett C', laboratory: 'Omega', amount: 1, unit: 'pkg' }] },
      library
    )
    expect(offer.patch.notes).toBe('Dry hop later\nAdditional yeast: Brett C (Omega, 1 pkg)')
    expect(offer.entries.find((e) => e.field === 'notes')?.value).toBe(
      'Additional yeast: Brett C (Omega, 1 pkg)'
    )
  })

  it('does not repeat an additional-yeast line that is already in the notes', () => {
    const notes = 'x\nAdditional yeast: Brett C (Omega)'
    const offer = brewfatherRefreshOffer(
      { ...emptyBatch, notes, yeast: 'A' },
      { yeasts: [{ name: 'A' }, { name: 'Brett C', laboratory: 'Omega' }, { name: 'Lacto' }] },
      library
    )
    expect(offer.patch.notes).toBe(`${notes}\nAdditional yeast: Lacto`)
    expect(offer.entries.find((e) => e.field === 'notes')?.value).toBe('Additional yeast: Lacto')

    const same = brewfatherRefreshOffer(
      { ...emptyBatch, notes, yeast: 'A' },
      { yeasts: [{ name: 'A' }, { name: 'Brett C', laboratory: 'Omega' }] },
      library
    )
    expect(same.patch).not.toHaveProperty('notes')
  })

  it('says there is nothing to update when every considered field is set', () => {
    const full: Partial<RefreshableFields> = {
      name: 'a', style: 'b', brewer: 'c', og: 1, fg: 1, ibu: 1, ebc: 1, volume: 1,
      carbonationVolumes: 1, notes: 'n', yeast: 'y', yeastProductId: 'p',
      yeastAttenuationMin: 1, yeastAttenuationMax: 2, yeastTempMin: 1, yeastTempMax: 2,
      yeastFlocculation: 'low', yeastType: 'ale'
    }
    const offer = brewfatherRefreshOffer(full, source, library)
    expect(offer.patch).toEqual({})
    expect(offer.entries).toEqual([])
    expect(offer.hasUpdates).toBe(false)
  })

  it('has nothing to update from a source with no values', () => {
    expect(brewfatherRefreshOffer(emptyBatch, {}, library).hasUpdates).toBe(false)
  })
})

describe('recipe notes', () => {
  it('fills empty batch notes with the recipe notes and the additional-yeast lines', () => {
    const offer = brewfatherRefreshOffer(
      emptyBatch,
      { notes: 'Mash at 66', yeasts: [{ name: 'A' }, { name: 'Brett C' }] },
      library
    )
    expect(offer.patch.notes).toBe('Mash at 66\nAdditional yeast: Brett C')
    expect(offer.entries.find((e) => e.field === 'notes')?.value).toBe(
      'Mash at 66\nAdditional yeast: Brett C'
    )
  })

  it('does not replace notes the brewer wrote with the recipe notes', () => {
    const offer = brewfatherRefreshOffer({ ...emptyBatch, notes: 'Mine' }, { notes: 'Mash at 66' }, library)
    expect(offer.patch).not.toHaveProperty('notes')
  })
})

describe('brewfatherRawToRefreshSource', () => {
  const raw = {
    _id: 'abc123',
    name: 'Batch #12',
    brewer: 'Magnus',
    brewDate: 1769990400000,
    status: 'Fermenting',
    recipe: {
      name: 'IPA recipe',
      style: { name: 'American IPA' },
      og: 1.065,
      fg: '1.012',
      ibu: 42.4,
      color: 11.6,
      batchSize: 20.5,
      carbonation: 2.4,
      notes: 'Mash at 66',
      yeasts: [
        {
          name: 'Safale American',
          laboratory: 'Fermentis',
          productId: '',
          attenuation: '81',
          minTemp: 15,
          maxTemp: 22,
          flocculation: 'Medium',
          type: 'Ale',
          amount: 11.5,
          unit: 'g',
          form: 'Dry'
        },
        { name: 'Brett C', laboratory: 'Omega', attenuation: 'n/a' },
        'not an object'
      ]
    }
  }

  it('maps the raw payload to the refresh source', () => {
    expect(brewfatherRawToRefreshSource(raw)).toEqual({
      name: 'Batch #12',
      style: 'American IPA',
      brewer: 'Magnus',
      og: 1.065,
      fg: 1.012,
      ibu: 42.4,
      ebc: 11.6,
      volume: 20.5,
      carbonation: 2.4,
      notes: 'Mash at 66',
      yeasts: [
        {
          name: 'Safale American',
          laboratory: 'Fermentis',
          productId: '',
          attenuation: 81,
          minTemp: 15,
          maxTemp: 22,
          flocculation: 'Medium',
          type: 'Ale',
          amount: 11.5,
          unit: 'g'
        },
        {
          name: 'Brett C',
          laboratory: 'Omega',
          productId: '',
          attenuation: null,
          minTemp: null,
          maxTemp: null,
          flocculation: '',
          type: '',
          amount: null,
          unit: ''
        }
      ]
    })
  })

  it('gives an empty source for a payload without a recipe or that is not a batch', () => {
    expect(brewfatherRawToRefreshSource({ _id: 'x', name: 'Only name' })).toMatchObject({
      name: 'Only name',
      style: '',
      og: null,
      yeasts: []
    })
    for (const bad of [null, undefined, 'text', 5, [], { recipe: 'x' }]) {
      expect(brewfatherRawToRefreshSource(bad).yeasts ?? []).toEqual([])
    }
  })

  it('feeds the offer: the unlinked yeast gets suggestions, the profile comes from the first yeast', () => {
    const offer = brewfatherRefreshOffer(emptyBatch, brewfatherRawToRefreshSource(raw), library)
    expect(offer.patch).toMatchObject({
      name: 'Batch #12',
      style: 'American IPA',
      ibu: 42,
      ebc: 12,
      volume: 20.5,
      yeast: 'Safale American',
      yeastAttenuationMin: 81,
      yeastFlocculation: 'medium',
      yeastType: 'ale',
      notes: 'Mash at 66\nAdditional yeast: Brett C (Omega)'
    })
    expect(offer.patch).not.toHaveProperty('yeastProductId')
    expect(offer.suggestions.map((s) => s.productId)).toContain('SAFALE-US-05')
  })

  it('does not carry the date, status or other fields a refresh must not offer', () => {
    const source = brewfatherRawToRefreshSource(raw)
    expect(source).not.toHaveProperty('brewDate')
    expect(source).not.toHaveProperty('status')
  })
})

describe('withStrainLink', () => {
  it('adds the chosen strain as the library link and keeps the other fields', () => {
    expect(withStrainLink({ style: 'IPA' }, library[0])).toEqual({
      style: 'IPA',
      yeastProductId: 'SAFALE-US-05'
    })
  })

  it('leaves the patch as it is without a choice', () => {
    expect(withStrainLink({ style: 'IPA' }, null)).toEqual({ style: 'IPA' })
  })
})
