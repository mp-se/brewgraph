/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Importing a Brewer's Friend brew session: the mapping to batch fields, the import marker in the
 * notes, the duplicate lookup and the message for each failure state.
 *
 * Brewer's Friend's API carries brew sessions, not full recipes: it has no yeast, fermentables,
 * hops or fermentation logs, so none are imported. The input is the session the app's
 * `/api/integrations/brewers-friend/brew-sessions/{id}` route returns, in its camelCase names.
 * Everything here is a pure function; the request is made by the consuming application.
 */

import { roundValue, volumeUSGallonToL } from '../calculations/units'

/** Sessions requested per page of the picker; a shorter page is the last one. */
export const BREWERS_FRIEND_PAGE_SIZE = 20

/** A value Brewer's Friend states as a number or a numeric string. */
type Loose = string | number | null | undefined

/** One row of the brew session list. */
export interface BrewersFriendSessionRow {
  id: Loose
  recipeTitle?: Loose
  batchCode?: Loose
  userDate?: Loose
  phase?: Loose
  totalWater?: Loose
  mashWaterUnit?: Loose
}

export interface BrewersFriendRecipe {
  title?: Loose
  styleName?: Loose
  batchSize?: Loose
  displayUnits?: Loose
  srmEcbMorey?: Loose
  ibuTinseth?: Loose
  og?: Loose
  fg?: Loose
}

/** A brew session with the recipe it was brewed from. */
export interface BrewersFriendSession extends BrewersFriendSessionRow {
  recipe?: BrewersFriendRecipe | null
}

/** The batch fields a session fills. The yeast fields are not here: the session has none. */
export interface BrewersFriendBatchFields {
  name: string
  style: string
  /** Litres. */
  volume: number | null
  ebc: number | null
  ibu: number | null
  /** SG, the target. */
  og: number | null
  /** SG, the target. */
  fg: number | null
  /** `YYYY-MM-DD`, or empty. */
  brewDate: string
  notes: string
  sessionId: string
}

const GALLONS_UNIT = 'us'
const IMPORT_MARKER_PREFIX = "Imported from Brewer's Friend session "

/** A finite number from a number or numeric string; an empty string, text or null is null. */
export function looseNumber(value: Loose): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Number(value.trim().replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

/** A number rounded to a whole number; empty or not a number is null. */
function wholeNumber(value: Loose): number | null {
  const number = looseNumber(value)
  return number === null ? null : Math.round(number)
}

function text(value: Loose): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

/** Litres from a recipe batch size: gallons when the display units are `us`, otherwise litres. */
export function batchSizeToLitres(size: Loose, displayUnits: Loose): number | null {
  const number = looseNumber(size)
  if (number === null || number <= 0) return null
  const litres = text(displayUnits).toLowerCase() === GALLONS_UNIT ? volumeUSGallonToL(number) : number
  return roundValue(litres, 1)
}

/** The first line of the notes of an imported batch; the duplicate lookup reads it. */
export function brewersFriendImportMarker(sessionId: Loose): string {
  return `${IMPORT_MARKER_PREFIX}${text(sessionId)}`
}

/** The session id of the first import marker line in the notes, or null; digits only. */
export function brewersFriendSessionIdFromNotes(notes: string | null | undefined): string | null {
  for (const line of (notes ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    const id = trimmed.startsWith(IMPORT_MARKER_PREFIX) ? trimmed.slice(IMPORT_MARKER_PREFIX.length) : ''
    if (/^[0-9]+$/.test(id)) return id
  }
  return null
}

function brewDateOf(value: Loose): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text(value))
  return match ? match[1] : ''
}

/** The batch fields of a Brewer's Friend brew session. */
export function mapBrewersFriendSession(session: BrewersFriendSession): BrewersFriendBatchFields {
  const recipe = session.recipe ?? {}
  const sessionId = text(session.id)
  const batchCode = text(session.batchCode)
  const notes = [brewersFriendImportMarker(sessionId)]
  if (batchCode) notes.push(`Batch code: ${batchCode}`)
  return {
    name: text(recipe.title) || text(session.recipeTitle) || `Brewer's Friend session ${sessionId}`,
    style: text(recipe.styleName),
    volume: batchSizeToLitres(recipe.batchSize, recipe.displayUnits),
    ebc: wholeNumber(recipe.srmEcbMorey),
    ibu: wholeNumber(recipe.ibuTinseth),
    og: looseNumber(recipe.og),
    fg: looseNumber(recipe.fg),
    brewDate: brewDateOf(session.userDate),
    notes: notes.join('\n'),
    sessionId
  }
}

/**
 * The batch, among those the client already holds, that was imported from this session. A batch
 * that carries `brewersFriendSessionId` (a dashboard row, which has no notes) is read by that;
 * any other is read by the marker line in its notes. Makes no request.
 */
export function findBrewersFriendDuplicate<
  T extends { id?: unknown; notes?: string | null; brewersFriendSessionId?: string | null }
>(sessionId: Loose, batches: readonly T[], exceptBatchId?: unknown): T | null {
  const wanted = text(sessionId)
  return (
    batches.find(
      (batch) =>
        (exceptBatchId === undefined || batch.id !== exceptBatchId) &&
        (batch.brewersFriendSessionId ?? brewersFriendSessionIdFromNotes(batch.notes)) === wanted
    ) ?? null
  )
}

export const BREWERS_FRIEND_NOT_CONFIGURED =
  "The Brewer's Friend key is set as the BREWERS_FRIEND_API_KEY environment variable of the API container."
export const BREWERS_FRIEND_CONNECTED = "Connected to Brewer's Friend."
export const BREWERS_FRIEND_EMPTY = "No brew sessions were found in this Brewer's Friend account."
export const BREWERS_FRIEND_NO_YEAST = "Brewer's Friend does not provide yeast. Choose the yeast yourself."

const MESSAGES: Record<string, string> = {
  brewersfriend_not_configured: BREWERS_FRIEND_NOT_CONFIGURED,
  brewersfriend_key_rejected:
    "Brewer's Friend did not accept the key set as BREWERS_FRIEND_API_KEY on the API container.",
  brewersfriend_not_found: "Brewer's Friend has no brew session with this id.",
  brewersfriend_unavailable: "Brewer's Friend did not answer. Try again in a moment.",
  brewersfriend_rate_limited: 'Too many requests. Try again in a minute.'
}

/**
 * The message for an error code of the brew session routes, read from the response's `error`
 * field and never from its text. Any code that is not listed is shown as the unavailable message.
 */
export function brewersFriendMessage(code: string | null | undefined): string {
  return MESSAGES[code ?? ''] ?? MESSAGES.brewersfriend_unavailable
}

/** The warning shown on the form when the chosen session was already imported as a batch. */
export function brewersFriendDuplicateWarning(batchName: string): string {
  return `You have already imported this brew session as ${batchName}. Saving creates another batch.`
}
