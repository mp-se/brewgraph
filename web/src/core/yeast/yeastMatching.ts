/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Matching a yeast named by an import source against the yeast library.
 *
 * Sources name the same strain in different ways ("Safale American" with product
 * identifier `US-05`, "Diamond Lager" with none), so nothing here guesses: a product
 * identifier is a certain match only when it equals a library `productId`, and every
 * other candidate is a suggestion the brewer confirms.
 */

/** The library fields matching reads; a full library strain satisfies it. */
export interface MatchableStrain {
  productId: string | null
  name: string
  laboratory: string | null
}

/** The yeast a source (an import file, or a stored batch) names. */
export interface YeastSource {
  manufacturer?: string | null
  productId?: string | null
  name?: string | null
}

/** A stored batch's yeast, used to offer the strain the brewer already chose for the same yeast. */
export interface OwnBatchYeast {
  yeast?: string | null
  yeastProductId?: string | null
}

export const MAX_SUGGESTIONS = 3

/** Lower case with everything but letters and digits removed. */
export function normalizeForComparison(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/** The strain whose `productId` equals the source's product identifier, or null. */
export function certainMatch<T extends MatchableStrain>(
  productId: string | null | undefined,
  strains: readonly T[]
): T | null {
  const wanted = normalizeForComparison(productId)
  if (!wanted) return null
  return strains.find((s) => normalizeForComparison(s.productId) === wanted) ?? null
}

/**
 * The library laboratory a source's manufacturer name refers to, or null when none does.
 * The names match when either contains the other after normalisation ("Lallemand
 * (LalBrew)" contains "Lallemand").
 */
export function laboratoryForManufacturer(
  manufacturer: string | null | undefined,
  strains: readonly MatchableStrain[]
): string | null {
  const wanted = normalizeForComparison(manufacturer)
  if (!wanted) return null
  for (const strain of strains) {
    const lab = normalizeForComparison(strain.laboratory)
    if (lab && (wanted.includes(lab) || lab.includes(wanted))) return strain.laboratory
  }
  return null
}

/** The strains of the manufacturer's laboratory; every strain when the manufacturer is unknown. */
export function filterByManufacturer<T extends MatchableStrain>(
  strains: readonly T[],
  manufacturer: string | null | undefined
): T[] {
  const laboratory = laboratoryForManufacturer(manufacturer, strains)
  if (!laboratory) return [...strains]
  return strains.filter((s) => s.laboratory === laboratory)
}

function contains(haystack: string | null | undefined, needle: string): boolean {
  return needle !== '' && normalizeForComparison(haystack).includes(needle)
}

/**
 * Up to three strains to offer: first the strain of the brewer's own batches with the same
 * yeast text, then strains of the manufacturer-filtered list whose `productId` or `name`
 * contains the source's product identifier or name.
 */
export function suggestStrains<T extends MatchableStrain>(
  source: YeastSource,
  strains: readonly T[],
  ownBatches: readonly OwnBatchYeast[] = []
): T[] {
  const found: T[] = []
  const add = (strain: T | null | undefined) => {
    if (strain && !found.includes(strain) && found.length < MAX_SUGGESTIONS) found.push(strain)
  }

  const name = normalizeForComparison(source.name)
  if (name) {
    for (const batch of ownBatches) {
      if (normalizeForComparison(batch.yeast) === name) {
        add(certainMatch(batch.yeastProductId, strains))
      }
    }
  }

  const productId = normalizeForComparison(source.productId)
  for (const strain of filterByManufacturer(strains, source.manufacturer)) {
    if (
      contains(strain.productId, productId) ||
      contains(strain.name, productId) ||
      contains(strain.productId, name) ||
      contains(strain.name, name)
    ) {
      add(strain)
    }
  }
  return found
}

export const DEFAULT_SEARCH_LIMIT = 50

export interface SearchStrainsOptions<T> {
  /** Restricts the pool to this manufacturer's strains when the library has them. */
  manufacturer?: string | null
  /** Listed first when the query is blank. */
  suggestions?: readonly T[]
  limit?: number
}

/**
 * The strains to list in a selector. A blank query lists the suggestions, then the rest of
 * the pool. Otherwise every word of the query must appear somewhere in the name, product
 * identifier and laboratory taken together, so "safale us-05" finds `SAFALE-US-05`; an exact
 * product identifier comes first, then identifiers and names that start with the query.
 */
export function searchStrains<T extends MatchableStrain>(
  strains: readonly T[],
  query: string,
  options: SearchStrainsOptions<T> = {}
): T[] {
  const limit = options.limit ?? DEFAULT_SEARCH_LIMIT
  const filtered = filterByManufacturer(strains, options.manufacturer)
  const pool = filtered.length ? filtered : [...strains]

  const tokens = (query ?? '').split(/\s+/).map(normalizeForComparison).filter(Boolean)
  if (!tokens.length) {
    const first = [...new Set(options.suggestions ?? [])]
    return [...first, ...pool.filter((s) => !first.includes(s))].slice(0, limit)
  }

  const whole = tokens.join('')
  const ranked: T[][] = [[], [], [], []]
  for (const strain of pool) {
    const id = normalizeForComparison(strain.productId)
    const name = normalizeForComparison(strain.name)
    const text = id + name + normalizeForComparison(strain.laboratory)
    if (!tokens.every((t) => text.includes(t))) continue
    if (id === whole) ranked[0].push(strain)
    else if (id.startsWith(whole)) ranked[1].push(strain)
    else if (name.startsWith(whole)) ranked[2].push(strain)
    else ranked[3].push(strain)
  }
  return ranked.flat().slice(0, limit)
}
