/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 */

/**
 * Refreshing an existing batch from Brewfather: what Brewfather has that the batch lacks.
 *
 * The mapping is the import's (`mapSourceYeasts` for the yeast); the difference is that a
 * field is offered only when the batch's own value is empty, so nothing the brewer entered
 * is ever overwritten, not even with a different value. Measurements, status, dates, device,
 * vessel and tap links, fermentation steps and dry hops are not considered at all.
 */

import {
  appendAdditionalYeasts,
  emptyFieldsOnly,
  mapSourceYeasts,
  type SourceYeast,
  type YeastFields
} from '../yeast/yeastImport'
import {
  suggestStrains,
  type MatchableStrain,
  type OwnBatchYeast,
  type YeastSource
} from '../yeast/yeastMatching'

/** The batch fields of the import mapping that a refresh considers, besides the yeast. */
export interface BatchRefreshFields {
  name: string
  style: string
  brewer: string
  og: number | null
  fg: number | null
  ibu: number | null
  ebc: number | null
  volume: number | null
  carbonationVolumes: number | null
  notes: string
}

/** Every batch field a refresh can offer. */
export type RefreshableFields = BatchRefreshFields & YeastFields

/** The Brewfather batch as the import route returns it (the fields a refresh reads). */
export interface BrewfatherRefreshSource {
  name?: string | null
  style?: string | null
  brewer?: string | null
  og?: number | null
  fg?: number | null
  ibu?: number | null
  ebc?: number | null
  carbonation?: number | null
  volume?: number | null
  /** The recipe notes. */
  notes?: string | null
  yeasts?: readonly SourceYeast[] | null
  /** Used only when `yeasts` is empty (a source that lists just the first yeast's name). */
  yeastName?: string | null
  yeastProductId?: string | null
}

export type RefreshValueKind = 'text' | 'number' | 'temperature' | 'percent'

/** One field of the preview: what Brewfather has for a field the batch has empty. */
export interface RefreshEntry {
  field: keyof RefreshableFields
  label: string
  /** The value Brewfather has; temperatures are degrees Celsius. For `notes`, the lines to append. */
  value: string | number
  kind: RefreshValueKind
}

export interface BrewfatherRefreshOffer<T extends MatchableStrain = MatchableStrain> {
  /** Only the fields to write; empty when there is nothing to update. */
  patch: Partial<RefreshableFields>
  entries: RefreshEntry[]
  /** The yeast Brewfather names, for the strain filter and suggestions. */
  yeastSource: YeastSource
  /** Library strains the brewer can link an unlinked yeast to; empty when the batch is linked. */
  suggestions: T[]
  /** True when `patch` has at least one field, that is when Apply is offered. */
  hasUpdates: boolean
}

const FIELD_LABELS: Record<keyof RefreshableFields, { label: string; kind: RefreshValueKind }> = {
  name: { label: 'Name', kind: 'text' },
  style: { label: 'Style', kind: 'text' },
  brewer: { label: 'Brewer', kind: 'text' },
  og: { label: 'OG', kind: 'number' },
  fg: { label: 'FG', kind: 'number' },
  ibu: { label: 'IBU', kind: 'number' },
  ebc: { label: 'EBC', kind: 'number' },
  volume: { label: 'Volume', kind: 'number' },
  carbonationVolumes: { label: 'Carbonation', kind: 'number' },
  notes: { label: 'Notes', kind: 'text' },
  yeast: { label: 'Yeast', kind: 'text' },
  yeastProductId: { label: 'Yeast library link', kind: 'text' },
  yeastAttenuationMin: { label: 'Attenuation min', kind: 'percent' },
  yeastAttenuationMax: { label: 'Attenuation max', kind: 'percent' },
  yeastTempMin: { label: 'Temperature min', kind: 'temperature' },
  yeastTempMax: { label: 'Temperature max', kind: 'temperature' },
  yeastFlocculation: { label: 'Flocculation', kind: 'text' },
  yeastType: { label: 'Type', kind: 'text' }
}

const text = (value: string | null | undefined) => (value ?? '').trim()

/** Brewfather sends 0 for a value the recipe does not have; that is no value. */
function positive(value: number | null | undefined, round = false): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const v = round ? Math.round(value) : value
  return v > 0 ? v : null
}

function sourceYeasts(source: BrewfatherRefreshSource): readonly SourceYeast[] {
  if (source.yeasts?.length) return source.yeasts
  return source.yeastName ? [{ name: source.yeastName, productId: source.yeastProductId }] : []
}

/**
 * What to offer a batch from its Brewfather counterpart.
 *
 * @param current the batch's own values for the refreshable fields
 * @param source the Brewfather batch from the import route
 * @param library the yeast library, for the product-id match and the suggestions
 * @param ownBatches the brewer's batches, so a strain already chosen for the same yeast is suggested first
 */
export function brewfatherRefreshOffer<T extends MatchableStrain>(
  current: Partial<RefreshableFields>,
  source: BrewfatherRefreshSource,
  library: readonly T[],
  ownBatches: readonly OwnBatchYeast[] = []
): BrewfatherRefreshOffer<T> {
  const yeastImport = mapSourceYeasts(sourceYeasts(source), library)
  const incoming: RefreshableFields = {
    name: text(source.name),
    style: text(source.style),
    brewer: text(source.brewer),
    og: positive(source.og),
    fg: positive(source.fg),
    ibu: positive(source.ibu, true),
    ebc: positive(source.ebc, true),
    volume: positive(source.volume),
    carbonationVolumes: positive(source.carbonation),
    notes: text(source.notes),
    ...yeastImport.fields
  }

  const patch = emptyFieldsOnly<RefreshableFields>(current, incoming)

  // The recipe notes fill empty batch notes; the additional-yeast lines go after whatever notes there are.
  const notes = appendAdditionalYeasts(patch.notes ?? current.notes, yeastImport.additionalLines)
  if (notes !== (current.notes ?? '')) patch.notes = notes
  else delete patch.notes

  const present = new Set((current.notes ?? '').split('\n').map((line) => line.trim()))
  const newLines = yeastImport.additionalLines.filter((line) => !present.has(line.trim()))
  const entries = entriesOf(patch, text(current.notes) ? newLines : null)
  const yeast = text(current.yeast) || text(patch.yeast)
  const linked = text(current.yeastProductId) || text(patch.yeastProductId)
  const suggestions =
    yeast && !linked
      ? suggestStrains(
          {
            manufacturer: yeastImport.source.manufacturer,
            productId: yeastImport.source.productId,
            name: yeastImport.source.name || yeast
          },
          library,
          ownBatches
        )
      : []

  return {
    patch,
    entries,
    yeastSource: yeastImport.source,
    suggestions,
    hasUpdates: entries.length > 0
  }
}

/** `newLines` is what is appended to existing notes; null when the notes are filled whole. */
function entriesOf(
  patch: Partial<RefreshableFields>,
  newLines: readonly string[] | null
): RefreshEntry[] {
  return (Object.keys(FIELD_LABELS) as (keyof RefreshableFields)[])
    .filter((field) => patch[field] !== undefined)
    .map((field) => ({
      field,
      ...FIELD_LABELS[field],
      value: field === 'notes' && newLines ? newLines.join('\n') : (patch[field] as string | number)
    }))
}

/** The patch with the brewer's chosen library strain as the link; the other offered fields stay. */
export function withStrainLink(
  patch: Partial<RefreshableFields>,
  strain: MatchableStrain | null
): Partial<RefreshableFields> {
  return strain?.productId ? { ...patch, yeastProductId: strain.productId } : patch
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A number, or a numeric string; anything else is null. */
function numeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

function rawYeast(value: unknown): SourceYeast | null {
  if (!isRecord(value)) return null
  return {
    name: str(value.name),
    laboratory: str(value.laboratory),
    productId: str(value.productId),
    attenuation: numeric(value.attenuation),
    minTemp: numeric(value.minTemp),
    maxTemp: numeric(value.maxTemp),
    flocculation: str(value.flocculation),
    type: str(value.type),
    amount: numeric(value.amount),
    unit: str(value.unit)
  }
}

/**
 * Brewfather's own batch payload (`GET /v2/batches/{id}`, passed through as it is) as the
 * source a refresh reads: the batch's name and brewer and the `recipe` values (`color` is
 * EBC, `batchSize` litres), and every `recipe.yeasts` entry, first first. A payload without
 * a `recipe`, or that is not a batch at all, gives an empty source.
 */
export function brewfatherRawToRefreshSource(raw: unknown): BrewfatherRefreshSource {
  if (!isRecord(raw)) return {}
  const recipe = isRecord(raw.recipe) ? raw.recipe : {}
  const style = isRecord(recipe.style) ? recipe.style : {}
  const yeasts = Array.isArray(recipe.yeasts) ? recipe.yeasts : []
  return {
    name: str(raw.name),
    style: str(style.name),
    brewer: str(raw.brewer),
    og: numeric(recipe.og),
    fg: numeric(recipe.fg),
    ibu: numeric(recipe.ibu),
    ebc: numeric(recipe.color),
    volume: numeric(recipe.batchSize),
    carbonation: numeric(recipe.carbonation),
    notes: str(recipe.notes),
    yeasts: yeasts.map(rawYeast).filter((y): y is SourceYeast => y !== null)
  }
}
