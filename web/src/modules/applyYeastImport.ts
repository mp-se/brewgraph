/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 */

import {
  appendAdditionalYeasts,
  mapSourceYeasts,
  type MatchableStrain,
  type SourceYeast,
  type YeastFields,
  type YeastSource
} from '@brewgraph/core'

/** The batch fields an import writes; the editor's Batch satisfies it. */
export type YeastImportTarget = YeastFields & { notes: string }

/**
 * Fill a batch's yeast from what an import source lists: the first yeast with its profile,
 * the library link only on a certain match, the other yeasts as lines in the notes. A source
 * without yeast leaves the batch as it is. Returns what the source named, which the strain
 * selector uses to filter the library and suggest strains.
 */
export function applyYeastImport(
  batch: YeastImportTarget,
  yeasts: readonly SourceYeast[],
  library: readonly MatchableStrain[]
): YeastSource {
  const { fields, source, additionalLines } = mapSourceYeasts(yeasts, library)
  if (fields.yeast) Object.assign(batch, fields)
  batch.notes = appendAdditionalYeasts(batch.notes, additionalLines)
  return source
}
