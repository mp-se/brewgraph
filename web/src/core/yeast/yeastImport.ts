/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Turning the yeasts of an import source (Brewfather, BeerXML) into the batch's yeast
 * fields. One yeast is stored; the others are listed for the notes so nothing from the
 * source is lost. The mapping is a pure function of the source and the library, so an
 * import and a later refresh of an existing batch (`emptyFieldsOnly`) share it.
 */

import { certainMatch, type MatchableStrain, type YeastSource } from './yeastMatching'

/** One yeast as an import source states it, after the source's own parsing. */
export interface SourceYeast {
  name?: string | null
  laboratory?: string | null
  productId?: string | null
  /** Percent. */
  attenuation?: number | null
  /** Degrees Celsius. */
  minTemp?: number | null
  /** Degrees Celsius. */
  maxTemp?: number | null
  flocculation?: string | null
  type?: string | null
  amount?: number | null
  unit?: string | null
}

/** The batch fields a source yeast fills (the batch's own camelCase names). */
export interface YeastFields {
  yeast: string
  yeastProductId: string
  yeastAttenuationMin: number | null
  yeastAttenuationMax: number | null
  yeastTempMin: number | null
  yeastTempMax: number | null
  yeastFlocculation: string | null
  yeastType: string | null
}

export interface YeastImport {
  /** Values for the batch's yeast fields; an unknown value is '' or null. */
  fields: YeastFields
  /** What the source names, for the strain selector's manufacturer filter and suggestions. */
  source: YeastSource
  /** `Additional yeast: …` lines for every yeast after the first. */
  additionalLines: string[]
}

export const YEAST_FLOCCULATIONS = ['low', 'medium', 'high', 'very_high'] as const
export const YEAST_TYPES = [
  'ale',
  'lager',
  'wheat',
  'kveik',
  'brett',
  'lactic',
  'mixed',
  'wine',
  'champagne',
  'other'
] as const

const squash = (value: string | null | undefined) =>
  (value ?? '').toLowerCase().replace(/[^a-z]/g, '')

/** `Very High` becomes `very_high`; anything outside the four values (`Medium-High`) is null. */
export function normalizeFlocculation(raw: string | null | undefined): string | null {
  const key = squash(raw)
  return YEAST_FLOCCULATIONS.find((v) => squash(v) === key) ?? null
}

/** The library's type for a source's type, or null when it maps to none. */
export function normalizeYeastType(raw: string | null | undefined): string | null {
  const key = squash(raw)
  return YEAST_TYPES.find((v) => v === key) ?? null
}

function percent(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : null
}

function celsius(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** `Additional yeast: <name> (<laboratory>, <amount> <unit>)`; absent parts are left out. */
export function additionalYeastLine(yeast: SourceYeast): string {
  const amount =
    typeof yeast.amount === 'number' ? `${yeast.amount} ${yeast.unit ?? ''}`.trim() : ''
  const details = [yeast.laboratory?.trim(), amount].filter(Boolean).join(', ')
  return `Additional yeast: ${(yeast.name ?? '').trim()}${details ? ` (${details})` : ''}`
}

/**
 * Map the source's yeasts to the batch's yeast fields. Only the first yeast is stored;
 * `yeastProductId` is set only when the source product identifier equals a library `productId`.
 */
export function mapSourceYeasts(
  yeasts: readonly SourceYeast[],
  library: readonly MatchableStrain[]
): YeastImport {
  const [first, ...others] = yeasts
  const additionalLines = others.map(additionalYeastLine)
  if (!first) {
    return {
      fields: emptyYeastFields(),
      source: {},
      additionalLines
    }
  }

  const attenuation = percent(first.attenuation)
  let tempMin = celsius(first.minTemp)
  let tempMax = celsius(first.maxTemp)
  // An inverted range cannot be stored; leave it empty rather than guess which end is which.
  if (tempMin !== null && tempMax !== null && tempMin > tempMax) {
    tempMin = null
    tempMax = null
  }

  const name = (first.name ?? '').trim()
  const productId = (first.productId ?? '').trim()
  return {
    fields: {
      yeast: name,
      yeastProductId: certainMatch(productId, library)?.productId ?? '',
      yeastAttenuationMin: attenuation,
      yeastAttenuationMax: attenuation,
      yeastTempMin: tempMin,
      yeastTempMax: tempMax,
      yeastFlocculation: normalizeFlocculation(first.flocculation),
      yeastType: normalizeYeastType(first.type)
    },
    source: { manufacturer: first.laboratory ?? '', productId, name },
    additionalLines
  }
}

export function emptyYeastFields(): YeastFields {
  return {
    yeast: '',
    yeastProductId: '',
    yeastAttenuationMin: null,
    yeastAttenuationMax: null,
    yeastTempMin: null,
    yeastTempMax: null,
    yeastFlocculation: null,
    yeastType: null
  }
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === ''

/**
 * The incoming fields that have a value to give and whose current value on the batch is
 * empty; a field the brewer has set is never offered.
 */
export function emptyFieldsOnly<T extends object>(current: Partial<T>, incoming: T): Partial<T> {
  const patch: Partial<T> = {}
  for (const key of Object.keys(incoming) as (keyof T)[]) {
    if (isEmpty(current[key]) && !isEmpty(incoming[key])) patch[key] = incoming[key]
  }
  return patch
}

/** Notes with the additional-yeast lines appended; a line already in the notes is not repeated. */
export function appendAdditionalYeasts(notes: string | null | undefined, lines: readonly string[]): string {
  const base = notes ?? ''
  const present = new Set(base.split('\n').map((l) => l.trim()))
  const fresh = lines.filter((l) => !present.has(l.trim()))
  if (fresh.length === 0) return base
  return [base.replace(/\s+$/, ''), ...fresh].filter((part) => part !== '').join('\n')
}
