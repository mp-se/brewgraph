/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, expect, it } from 'vitest'
import {
  brewersFriendDuplicateWarning,
  brewersFriendImportMarker,
  brewersFriendMessage,
  batchSizeToLitres,
  findBrewersFriendDuplicate,
  brewersFriendSessionIdFromNotes,
  looseNumber,
  mapBrewersFriendSession,
  BREWERS_FRIEND_NOT_CONFIGURED,
  BREWERS_FRIEND_EMPTY,
  BREWERS_FRIEND_CONNECTED,
  BREWERS_FRIEND_NO_YEAST
} from './brewersFriend'
import full from './fixtures/brewersFriend/brewsession_detail_ready_to_drink_5.json'
import planning1 from './fixtures/brewersFriend/brewsession_detail_planning_1.json'
import planning2 from './fixtures/brewersFriend/brewsession_detail_planning_2.json'
import planning3 from './fixtures/brewersFriend/brewsession_detail_planning_3.json'
import planning4 from './fixtures/brewersFriend/brewsession_detail_planning_4.json'

// The fixtures are the app's route answers for scrubbed captures of real Brewer's Friend responses.
describe('mapBrewersFriendSession on captured sessions', () => {
  it('maps a full session: gallons to litres, colour already EBC, target gravities as SG', () => {
    expect(full.brewSession.phase).toBe('Ready To Drink')
    expect(mapBrewersFriendSession(full.brewSession)).toEqual({
      name: 'Sample Pale Ale',
      style: 'American Pale Ale',
      volume: 24.6,
      ebc: 16,
      ibu: 40,
      og: 1.055,
      fg: 1.013,
      brewDate: '2026-01-15',
      notes: "Imported from Brewer's Friend session 1\nBatch code: SAMPLE001",
      sessionId: '1'
    })
  })

  it('has no measured values and no current stats in the session or the mapping', () => {
    expect(Object.keys(full.brewSession)).not.toContain('currentStats')
    const mapped = mapBrewersFriendSession(full.brewSession) as unknown as Record<string, unknown>
    expect(Object.keys(mapped).filter((k) => /measured|abv/i.test(k))).toEqual([])
  })

  it.each([planning1, planning2, planning3, planning4])(
    'maps a planning session with a null recipe to a batch with only a name and brew date',
    (fixture) => {
      expect(fixture.brewSession.recipe.batchSize).toBeNull()
      const mapped = mapBrewersFriendSession(fixture.brewSession)
      expect(mapped).toEqual({
        name: 'Sample Pale Ale',
        style: '',
        volume: null,
        ebc: null,
        ibu: null,
        og: null,
        fg: null,
        brewDate: '2026-01-15',
        notes: "Imported from Brewer's Friend session 1\nBatch code: SAMPLE001",
        sessionId: '1'
      })
      for (const value of Object.values(mapped)) {
        if (typeof value === 'number') expect(Number.isNaN(value)).toBe(false)
      }
    }
  )
})

// A hand-made session in the route's shape, for cases the captures do not show.
const handMade = {
  id: 1000001,
  recipeTitle: 'Example Pale Ale',
  batchCode: '2026-001',
  userDate: '2026-11-20',
  phase: 'Fermenting',
  totalWater: 8.1,
  mashWaterUnit: 'qt',
  recipe: {
    title: 'Example Pale Ale',
    styleName: 'American Pale Ale',
    batchSize: 5.5,
    displayUnits: 'us',
    srmEcbMorey: 12.3,
    ibuTinseth: 38,
    og: 1.054,
    fg: 1.012
  }
}

describe('mapBrewersFriendSession', () => {
  it('maps a session in US units', () => {
    expect(mapBrewersFriendSession(handMade)).toEqual({
      name: 'Example Pale Ale',
      style: 'American Pale Ale',
      volume: 20.8,
      ebc: 12,
      ibu: 38,
      og: 1.054,
      fg: 1.012,
      brewDate: '2026-11-20',
      notes: "Imported from Brewer's Friend session 1000001\nBatch code: 2026-001",
      sessionId: '1000001'
    })
  })

  it('rounds colour and bitterness to whole numbers and keeps gravities as stated', () => {
    const mapped = mapBrewersFriendSession({
      ...handMade,
      recipe: { ...handMade.recipe, srmEcbMorey: '7.5', ibuTinseth: 38.4, og: 1.0545 }
    })
    expect([mapped.ebc, mapped.ibu, mapped.og]).toEqual([8, 38, 1.0545])
  })

  it('has no yeast fields at all', () => {
    const mapped = mapBrewersFriendSession(handMade) as unknown as Record<string, unknown>
    expect(Object.keys(mapped).filter((k) => k.toLowerCase().includes('yeast'))).toEqual([])
  })

  it('takes litres as they are when the display units are not us', () => {
    const mapped = mapBrewersFriendSession({
      ...handMade,
      recipe: { ...handMade.recipe, batchSize: 23, displayUnits: 'metric' }
    })
    expect(mapped.volume).toBe(23)
  })

  it('falls back to the session title, then to a generic name', () => {
    expect(mapBrewersFriendSession({ ...handMade, recipe: { ...handMade.recipe, title: '' } }).name).toBe(
      'Example Pale Ale'
    )
    expect(mapBrewersFriendSession({ id: 7, recipe: null }).name).toBe(
      "Brewer's Friend session 7"
    )
  })

  it('leaves fields empty when the recipe is missing', () => {
    const mapped = mapBrewersFriendSession({ id: '9', userDate: null })
    expect(mapped).toMatchObject({
      style: '', volume: null, ebc: null, ibu: null, og: null, fg: null,
      brewDate: '', notes: "Imported from Brewer's Friend session 9"
    })
  })

  it('reads the date part of a longer date', () => {
    expect(mapBrewersFriendSession({ ...handMade, userDate: '2026-11-20 08:15:00' }).brewDate).toBe(
      '2026-11-20'
    )
    expect(mapBrewersFriendSession({ ...handMade, userDate: 'yesterday' }).brewDate).toBe('')
  })

  it('leaves the batch code out of the notes when there is none', () => {
    expect(mapBrewersFriendSession({ ...handMade, batchCode: '' }).notes).toBe(
      "Imported from Brewer's Friend session 1000001"
    )
  })
})

describe('numbers and sizes', () => {
  it('parses loose numbers', () => {
    expect(looseNumber('5.5')).toBe(5.5)
    expect(looseNumber('')).toBeNull()
    expect(looseNumber(undefined)).toBeNull()
    expect(looseNumber(NaN)).toBeNull()
  })

  it('converts gallons to litres rounded to 0.1', () => {
    expect(batchSizeToLitres(5, 'us')).toBe(18.9)
    expect(batchSizeToLitres('5.5', 'US')).toBe(20.8)
    expect(batchSizeToLitres(0, 'us')).toBeNull()
    expect(batchSizeToLitres(null, 'us')).toBeNull()
  })
})

describe('duplicate lookup', () => {
  const marker = brewersFriendImportMarker(1000001)
  const batches = [
    { id: 'a', name: 'Other', notes: 'something' },
    { id: 'b', name: 'Imported', notes: `${marker}\nBatch code: 2026-001` },
    { id: 'c', name: 'Longer id', notes: "Imported from Brewer's Friend session 10000012" },
    { id: 'd', name: 'No notes', notes: null }
  ]

  it('finds the batch whose notes carry the marker as a line', () => {
    expect(findBrewersFriendDuplicate(1000001, batches)?.name).toBe('Imported')
    expect(findBrewersFriendDuplicate('1000001', batches)?.name).toBe('Imported')
  })

  it('does not match a session id that only starts the same', () => {
    expect(findBrewersFriendDuplicate(1000002, batches)).toBeNull()
    expect(findBrewersFriendDuplicate(1000001, [batches[2]])).toBeNull()
  })

  it('reads a dashboard row, which has no notes, by its brewersFriendSessionId', () => {
    const rows = [
      { id: 'r1', name: 'Plain', notes: null, brewersFriendSessionId: null },
      { id: 'r2', name: 'From dashboard', notes: null, brewersFriendSessionId: '1000001' }
    ]
    expect(findBrewersFriendDuplicate(1000001, rows)?.name).toBe('From dashboard')
    expect(findBrewersFriendDuplicate(10000012, rows)).toBeNull()
  })

  it('falls back to the notes marker when the row has no session id', () => {
    const rows = [{ id: 'r3', name: 'Full', notes: marker, brewersFriendSessionId: null }]
    expect(findBrewersFriendDuplicate(1000001, rows)?.name).toBe('Full')
  })

  it('parses the session id from notes, digits only', () => {
    expect(brewersFriendSessionIdFromNotes(`x\n${marker}\ny`)).toBe('1000001')
    expect(brewersFriendSessionIdFromNotes("Imported from Brewer's Friend session 12a")).toBeNull()
    expect(brewersFriendSessionIdFromNotes(`${marker} more`)).toBeNull()
    expect(brewersFriendSessionIdFromNotes(null)).toBeNull()
  })

  it('ignores the batch being edited', () => {
    expect(findBrewersFriendDuplicate(1000001, batches, 'b')).toBeNull()
  })

  it('words the warning', () => {
    expect(brewersFriendDuplicateWarning('Imported')).toBe(
      "You have already imported this brew session as Imported. Saving creates another batch."
    )
  })
})

describe('messages', () => {
  it('has the text for each failure state by code', () => {
    expect(brewersFriendMessage('brewersfriend_not_configured')).toBe(BREWERS_FRIEND_NOT_CONFIGURED)
    expect(brewersFriendMessage('brewersfriend_key_rejected')).toBe(
      "Brewer's Friend did not accept the key set as BREWERS_FRIEND_API_KEY on the API container."
    )
    expect(brewersFriendMessage('brewersfriend_not_found')).toBe(
      "Brewer's Friend has no brew session with this id."
    )
    expect(brewersFriendMessage('brewersfriend_unavailable')).toBe(
      "Brewer's Friend did not answer. Try again in a moment."
    )
    expect(brewersFriendMessage('brewersfriend_rate_limited')).toBe(
      'Too many requests. Try again in a minute.'
    )
    expect(BREWERS_FRIEND_NOT_CONFIGURED).toBe(
      "The Brewer's Friend key is set as the BREWERS_FRIEND_API_KEY environment variable of the API container."
    )
    expect(BREWERS_FRIEND_EMPTY).toBe("No brew sessions were found in this Brewer's Friend account.")
    expect(BREWERS_FRIEND_CONNECTED).toBe("Connected to Brewer's Friend.")
    expect(BREWERS_FRIEND_NO_YEAST).toBe("Brewer's Friend does not provide yeast. Choose the yeast yourself.")
  })

  it('reads an unknown code as unavailable', () => {
    expect(brewersFriendMessage('internal_error')).toBe(brewersFriendMessage('brewersfriend_unavailable'))
    expect(brewersFriendMessage('validation_error')).toBe(brewersFriendMessage('brewersfriend_unavailable'))
    expect(brewersFriendMessage(undefined)).toBe(brewersFriendMessage('brewersfriend_unavailable'))
  })
})
