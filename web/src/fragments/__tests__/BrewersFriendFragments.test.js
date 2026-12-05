/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  global: { disabled: false, messageSuccess: '', messageError: '' },
  config: { brewersFriendConfigured: true },
  apiFetch: vi.fn()
}))

vi.mock('@/modules/pinia', () => ({ global: mocks.global, config: mocks.config }))
vi.mock('@/modules/apiClient', () => ({ apiFetch: mocks.apiFetch }))
vi.mock('@/ui', () => ({ logDebug: vi.fn(), logError: vi.fn() }))

import IntegrationsBrewersFriendFragment from '../IntegrationsBrewersFriendFragment.vue'
import BatchBrewersFriendImportFragment from '../BatchBrewersFriendImportFragment.vue'
import capturedList from '@/core/integrations/fixtures/brewersFriend/brewsessions_list.json'
import capturedPage from '@/core/integrations/fixtures/brewersFriend/brewsessions_page_limit2_offset2.json'
import capturedEmpty from '@/core/integrations/fixtures/brewersFriend/brewsessions_empty_page.json'
import capturedFull from '@/core/integrations/fixtures/brewersFriend/brewsession_detail_ready_to_drink_5.json'
import capturedPlanning from '@/core/integrations/fixtures/brewersFriend/brewsession_detail_planning_1.json'

const reply = (status, body) => ({ ok: status < 300, status, json: async () => body })

const stubs = {}

const mountIt = (component) =>
  mount(component, { global: { stubs, directives: { 'close-popup': {} } } })

describe('IntegrationsBrewersFriendFragment', () => {
  beforeEach(() => {
    mocks.apiFetch.mockReset()
    mocks.config.brewersFriendConfigured = true
  })

  it('names the environment variable and shows nothing else while the server has no key', () => {
    mocks.config.brewersFriendConfigured = false
    const wrapper = mountIt(IntegrationsBrewersFriendFragment)
    expect(wrapper.get('[data-testid="brewers-friend-not-configured"]').text()).toBe(
      "The Brewer's Friend key is set as the BREWERS_FRIEND_API_KEY environment variable of the API container."
    )
    expect(wrapper.find('[data-testid="brewers-friend-test"]').exists()).toBe(false)
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('has no key field and keeps nothing in browser storage while configured', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    mocks.apiFetch.mockResolvedValue(reply(200, { count: 0, brewSessions: [] }))
    const wrapper = mountIt(IntegrationsBrewersFriendFragment)
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.find('[data-testid="brewers-friend-not-configured"]').exists()).toBe(false)
    await wrapper.get('[data-testid="brewers-friend-test"]').trigger('click')
    await flushPromises()
    expect(setItem).not.toHaveBeenCalled()
    setItem.mockRestore()
  })

  it('tests the connection with the first session and says so, also for an empty account', async () => {
    mocks.apiFetch.mockResolvedValue(reply(200, { count: 0, brewSessions: [] }))
    const wrapper = mountIt(IntegrationsBrewersFriendFragment)
    await wrapper.get('[data-testid="brewers-friend-test"]').trigger('click')
    await flushPromises()
    expect(mocks.apiFetch.mock.calls).toEqual([
      ['GET', 'integrations/brewers-friend/brew-sessions?limit=1&offset=0']
    ])
    expect(wrapper.get('[data-testid="brewers-friend-status"]').text()).toBe(
      "Connected to Brewer's Friend."
    )
  })

  it('shows the message of a rejected key', async () => {
    mocks.apiFetch.mockResolvedValue(reply(502, { error: 'brewersfriend_key_rejected', message: 'x' }))
    const wrapper = mountIt(IntegrationsBrewersFriendFragment)
    await wrapper.get('[data-testid="brewers-friend-test"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="brewers-friend-status"]').text()).toContain(
      'did not accept the key'
    )
  })
})

describe('BatchBrewersFriendImportFragment', () => {
  // Rows in the shape of the captured list, numbered so that each has its own id.
  const rows = (from, n) =>
    Array.from({ length: n }, (_, i) => ({
      ...capturedList.brewSessions[i % capturedList.brewSessions.length],
      id: from + i
    }))

  beforeEach(() => {
    mocks.apiFetch.mockReset()
    mocks.config.brewersFriendConfigured = true
  })

  it('is absent while the server has no key', () => {
    mocks.config.brewersFriendConfigured = false
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    expect(wrapper.find('[data-testid="brewers-friend-import-button"]').exists()).toBe(false)
  })

  it('lists sessions 20 per page and loads more until a short page', async () => {
    mocks.apiFetch
      .mockResolvedValueOnce(reply(200, { count: 20, brewSessions: rows(1, 20) }))
      .mockResolvedValueOnce(reply(200, { count: 3, brewSessions: rows(21, 3) }))
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    await wrapper.get('[data-testid="brewers-friend-import-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid^="brewers-friend-session-"]')).toHaveLength(20)
    expect(wrapper.text()).toContain('Sample Pale Ale')
    expect(wrapper.text()).toContain('SAMPLE001 · 2026-01-15 · Planning')
    await wrapper.get('[data-testid="brewers-friend-more"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid^="brewers-friend-session-"]')).toHaveLength(23)
    expect(mocks.apiFetch.mock.calls[1][1]).toContain('limit=20&offset=20')
    expect(wrapper.find('[data-testid="brewers-friend-more"]').exists()).toBe(false)
  })

  it('says so when the account has no brew sessions', async () => {
    mocks.apiFetch.mockResolvedValue(reply(200, capturedEmpty))
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    await wrapper.get('[data-testid="brewers-friend-import-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="brewers-friend-empty"]').text()).toBe(
      "No brew sessions were found in this Brewer's Friend account."
    )
  })

  it.each([
    ['brewersfriend_unavailable', "Brewer's Friend did not answer. Try again in a moment."],
    ['brewersfriend_rate_limited', 'Too many requests. Try again in a minute.'],
    ['brewersfriend_key_rejected', 'did not accept the key']
  ])('shows the message for %s', async (code, text) => {
    mocks.apiFetch.mockResolvedValue(reply(502, { error: code }))
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    await wrapper.get('[data-testid="brewers-friend-import-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="brewers-friend-error"]').text()).toContain(text)
  })

  it('reads the chosen session and emits the mapped batch fields', async () => {
    mocks.apiFetch
      .mockResolvedValueOnce(reply(200, { count: 1, brewSessions: rows(1000001, 1) }))
      .mockResolvedValueOnce(reply(200, capturedFull))
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    await wrapper.get('[data-testid="brewers-friend-import-button"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="brewers-friend-session-1000001"]').trigger('click')
    await flushPromises()
    expect(mocks.apiFetch.mock.calls[1][1]).toBe('integrations/brewers-friend/brew-sessions/1000001')
    const [fields] = wrapper.emitted('imported')[0]
    expect(fields).toMatchObject({
      name: 'Sample Pale Ale',
      style: 'American Pale Ale',
      volume: 24.6,
      ebc: 16,
      ibu: 40,
      og: 1.055,
      fg: 1.013,
      brewDate: '2026-01-15',
      sessionId: '1'
    })
    expect(fields.notes.split('\n')[0]).toBe("Imported from Brewer's Friend session 1")
  })

  it('imports a planning session, whose recipe is null, as a batch with only a name', async () => {
    mocks.apiFetch
      .mockResolvedValueOnce(reply(200, { count: 1, brewSessions: rows(1000001, 1) }))
      .mockResolvedValueOnce(reply(200, capturedPlanning))
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    await wrapper.get('[data-testid="brewers-friend-import-button"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="brewers-friend-session-1000001"]').trigger('click')
    await flushPromises()
    const [fields] = wrapper.emitted('imported')[0]
    expect(fields).toMatchObject({
      name: 'Sample Pale Ale',
      style: '',
      volume: null,
      ebc: null,
      ibu: null,
      og: null,
      fg: null
    })
    expect(wrapper.find('[data-testid="brewers-friend-error"]').exists()).toBe(false)
  })

  it('shows Load more for a page as long as the limit, and hides it after an empty page', async () => {
    const page = Array.from({ length: 20 }, (_, i) => ({ ...capturedPage.brewSessions[i % 2], id: i + 1 }))
    mocks.apiFetch
      .mockResolvedValueOnce(reply(200, { count: 20, brewSessions: page }))
      .mockResolvedValueOnce(reply(200, capturedEmpty))
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    await wrapper.get('[data-testid="brewers-friend-import-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="brewers-friend-more"]').exists()).toBe(true)
    await wrapper.get('[data-testid="brewers-friend-more"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid^="brewers-friend-session-"]')).toHaveLength(20)
    expect(wrapper.find('[data-testid="brewers-friend-more"]').exists()).toBe(false)
  })

  it('hides Load more for a page shorter than the limit', async () => {
    mocks.apiFetch.mockResolvedValue(reply(200, capturedPage))
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    await wrapper.get('[data-testid="brewers-friend-import-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="brewers-friend-more"]').exists()).toBe(false)
  })

  it('shows the not found message when the session is gone and emits nothing', async () => {
    mocks.apiFetch
      .mockResolvedValueOnce(reply(200, { count: 1, brewSessions: rows(5, 1) }))
      .mockResolvedValueOnce(reply(404, { error: 'brewersfriend_not_found' }))
    const wrapper = mountIt(BatchBrewersFriendImportFragment)
    await wrapper.get('[data-testid="brewers-friend-import-button"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="brewers-friend-session-5"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="brewers-friend-error"]').text()).toBe(
      "Brewer's Friend has no brew session with this id."
    )
    expect(wrapper.emitted('imported')).toBeUndefined()
    // The list stays so another session can be chosen.
    expect(wrapper.find('[data-testid="brewers-friend-session-5"]').exists()).toBe(true)
  })
})
