/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 *
 * This file is part of BrewGraph. For open source use it is licensed under
 * the GNU General Public License v3.0. For commercial use without source
 * disclosure, a separate Commercial License is required.
 * See LICENSE for details.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useBrewfatherStore } from '@/modules/brewfatherStore'

// Mock logger
vi.mock('@/ui', async (importActual) => {
  const actual = await importActual()
  return {
    ...actual,
    logDebug: vi.fn(),
    logInfo: vi.fn(),
    logError: vi.fn()
  }
})

// Mock pinia global object
vi.mock('@/modules/pinia', () => ({
  global: {
    disabled: false,
    baseURL: 'http://localhost:8080/',
    apiURL: 'http://localhost:8080/api/',
    token: 'Bearer test',
    fetchTimout: 30000
  }
}))

// Mock setTimeout for cache test
vi.useFakeTimers()

describe('useBrewfatherStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    global.fetch = vi.fn()
    vi.clearAllTimers()
  })

  it('should have empty batches array initially', () => {
    const store = useBrewfatherStore()
    expect(store.batches).toEqual([])
    expect(store.valid).toBe(false)
  })

  it('should have getters for valid and batchList', () => {
    const store = useBrewfatherStore()
    expect(store.isValid).toBe(false)
    expect(store.batchList).toEqual([])
  })

  it('should fetch batches from API', async () => {
    const store = useBrewfatherStore()
    const mockData = [
      {
        brewfatherId: 'bf1',
        name: 'IPA',
        brewDate: '2024-01-15',
        style: 'IPA',
        brewer: 'John',
        abv: 6.5,
        ebc: 20,
        ibu: 50,
        fermentationSteps: ''
      }
    ]

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValueOnce(mockData)
    })

    const result = await store.getBatchList()

    expect(result).toBe(true)
    expect(store.batches.length).toBe(1)
    expect(store.valid).toBe(true)
  })

  it('should skip fetch if cache is valid', async () => {
    const store = useBrewfatherStore()
    store.valid = true
    store.batches = [{ brewfatherId: 'bf1', name: 'Cached' }]

    const result = await store.getBatchList()

    expect(result).toBe(true)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('should handle fetch error', async () => {
    const store = useBrewfatherStore()
    global.fetch = vi.fn().mockRejectedValueOnce(new Error('Error'))

    const result = await store.getBatchList()

    expect(result).toBe(false)
  })

  it('should handle non-ok response', async () => {
    const store = useBrewfatherStore()
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 404
    })

    const result = await store.getBatchList()

    expect(result).toBe(false)
  })

  it('treats an unconfigured Brewfather integration as an empty cached result', async () => {
    const store = useBrewfatherStore()
    store.batches = [{ brewfatherId: 'stale' }]
    global.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 424 })

    await expect(store.getBatchList()).resolves.toBe(true)
    expect(store.batches).toEqual([])
    expect(store.valid).toBe(true)

    vi.advanceTimersByTime(5 * 60 * 1000)
    expect(store.valid).toBe(false)
  })

  describe('getBatchById', () => {
    it('fetches that one batch by id and maps the raw payload', async () => {
      const store = useBrewfatherStore()
      store.valid = true
      store.batches = [{ brewfatherId: 'stale' }]
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValueOnce({
          _id: 'bf2',
          name: 'Two',
          recipe: { batchSize: 20, yeasts: [{ name: 'US-05' }] }
        })
      })

      const result = await store.getBatchById('bf2')

      expect(global.fetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/brewfather/batch/bf2',
        expect.objectContaining({ method: 'GET' })
      )
      expect(result.error).toBe('')
      expect(result.source.name).toBe('Two')
      expect(result.source.volume).toBe(20)
      expect(result.source.yeasts[0].name).toBe('US-05')
      // The shared list cache is left as it was.
      expect(store.batches).toEqual([{ brewfatherId: 'stale' }])
    })

    it('says Brewfather has no such batch for a 404', async () => {
      const store = useBrewfatherStore()
      global.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 404 })

      expect(await store.getBatchById('gone')).toEqual({
        source: null,
        error: 'Brewfather has no batch with this ID'
      })
    })

    it('says the same when the answer is not a batch', async () => {
      const store = useBrewfatherStore()
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValueOnce({ error: 'Not found' })
      })

      const result = await store.getBatchById('gone')

      expect(result.source).toBeNull()
      expect(result.error).toBe('Brewfather has no batch with this ID')
    })

    it("returns the server's message for a refused request", async () => {
      const store = useBrewfatherStore()
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 424,
        statusText: 'Failed Dependency',
        json: vi.fn().mockResolvedValueOnce({ message: 'Brewfather keys are not defined, unable to fetch data.' })
      })

      const result = await store.getBatchById('bf1')

      expect(result).toEqual({
        source: null,
        error: 'Brewfather keys are not defined, unable to fetch data.'
      })
    })

    it('falls back to the status line when the error has no message', async () => {
      const store = useBrewfatherStore()
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: vi.fn().mockRejectedValueOnce(new Error('not json'))
      })

      expect((await store.getBatchById('bf1')).error).toBe('401 Unauthorized')
    })

    it('reports a network failure', async () => {
      const store = useBrewfatherStore()
      global.fetch = vi.fn().mockRejectedValueOnce(new Error('offline'))

      const result = await store.getBatchById('bf1')

      expect(result.source).toBeNull()
      expect(result.error).toBeTruthy()
    })
  })

  it('should set cache validity timeout to 5 minutes', async () => {
    const store = useBrewfatherStore()
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValueOnce([])
    })

    await store.getBatchList()
    expect(store.valid).toBe(true)

    // Fast-forward 5 minutes
    vi.advanceTimersByTime(60 * 5 * 1000)
    expect(store.valid).toBe(false)
  })
})
