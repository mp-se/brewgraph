/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  config: { brewersFriendConfigured: true },
  apiFetch: vi.fn(),
  logDebug: vi.fn(),
  logError: vi.fn()
}))

vi.mock('@/modules/pinia', () => ({ config: mocks.config }))
vi.mock('@/modules/apiClient', () => ({ apiFetch: mocks.apiFetch }))
vi.mock('@/ui', () => ({ logDebug: mocks.logDebug, logError: mocks.logError }))

import { useBrewersFriend } from '../useBrewersFriend'
import full from '@/core/integrations/fixtures/brewersFriend/brewsession_detail_ready_to_drink_5.json'

const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    if (body === undefined) throw new SyntaxError('not json')
    return body
  }
})

describe('useBrewersFriend', () => {
  let bf

  beforeEach(() => {
    mocks.config.brewersFriendConfigured = true
    mocks.apiFetch.mockReset()
    mocks.logDebug.mockReset()
    mocks.logError.mockReset()
    bf = useBrewersFriend()
  })

  it('reports whether the server has a key and offers no way to hold one in the browser', () => {
    mocks.config.brewersFriendConfigured = false
    expect(useBrewersFriend().configured.value).toBe(false)
    mocks.config.brewersFriendConfigured = true
    expect(useBrewersFriend().configured.value).toBe(true)
    expect(bf).not.toHaveProperty('saveKey')
    expect(bf).not.toHaveProperty('savedKey')
  })

  it('asks for the two routes without a key, header or body', async () => {
    mocks.apiFetch.mockResolvedValue(reply(200, { count: 0, brewSessions: [] }))
    await bf.listSessions(40, 20)
    mocks.apiFetch.mockResolvedValue(reply(200, { brewSession: { id: 12 } }))
    const detail = await bf.getSession('12')

    const [list, one] = mocks.apiFetch.mock.calls
    expect(list).toEqual(['GET', 'integrations/brewers-friend/brew-sessions?limit=20&offset=40'])
    expect(one).toEqual(['GET', 'integrations/brewers-friend/brew-sessions/12'])
    expect(detail).toEqual({ ok: true, value: { id: 12 } })
  })

  it('returns a captured session as the route sent it', async () => {
    mocks.apiFetch.mockResolvedValue(reply(200, full))
    const result = await bf.getSession('1')
    expect(result.ok).toBe(true)
    expect(result.value.phase).toBe('Ready To Drink')
    expect(result.value.recipe).toMatchObject({ batchSize: 6.5, displayUnits: 'us', og: 1.055, fg: 1.013 })
  })

  it.each([
    [
      'brewersfriend_not_configured',
      424,
      "The Brewer's Friend key is set as the BREWERS_FRIEND_API_KEY environment variable of the API container."
    ],
    [
      'brewersfriend_key_rejected',
      502,
      "Brewer's Friend did not accept the key set as BREWERS_FRIEND_API_KEY on the API container."
    ],
    ['brewersfriend_not_found', 404, "Brewer's Friend has no brew session with this id."],
    ['brewersfriend_unavailable', 504, "Brewer's Friend did not answer. Try again in a moment."],
    ['brewersfriend_rate_limited', 429, 'Too many requests. Try again in a minute.']
  ])('shows the message for %s by its code, not its text', async (code, status, message) => {
    mocks.apiFetch.mockResolvedValue(reply(status, { error: code, message: 'server wording' }))
    const result = await bf.listSessions()
    expect(result).toEqual({ ok: false, code, message })
  })

  it("treats the app's own refused API key as its own problem, not Brewer's Friend's", async () => {
    mocks.apiFetch.mockResolvedValue(reply(401, { error: 'unauthorized', message: 'Invalid API key' }))
    const result = await bf.listSessions()
    expect(result).toEqual({ ok: false, code: 'unauthorized', message: 'Invalid API key' })
  })

  it('reports an unreachable server without the error text in the logs', async () => {
    mocks.apiFetch.mockRejectedValue(new TypeError('failed with details'))
    const result = await bf.listSessions()
    expect(result.ok).toBe(false)
    expect(result.message).toBe('Unable to reach the BrewGraph server.')
    expect(JSON.stringify([mocks.logDebug.mock.calls, mocks.logError.mock.calls])).not.toContain('details')
  })
})
