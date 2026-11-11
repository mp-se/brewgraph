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

import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  global: {
    apiURL: 'http://host/api/',
    baseURL: 'http://host/',
    tokenState: 'ok',
    lastFailure: null as unknown
  }
}))

vi.mock('@/modules/apiClient', () => ({ apiFetch: mocks.apiFetch }))
vi.mock('@/modules/pinia', () => ({ global: mocks.global }))
vi.mock('@/modules/failureClassification', async (importActual) => {
  const actual = await importActual<typeof import('@/modules/failureClassification')>()
  return { ...actual, classifyFailure: vi.fn(actual.classifyFailure) }
})

import { diagnose, probeApiHealth, probeWebServer } from '@/modules/startupProbes'
import { classifyFailure } from '@/modules/failureClassification'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('startupProbes', () => {
  beforeEach(() => {
    mocks.apiFetch.mockReset()
    vi.mocked(classifyFailure).mockClear()
  })

  describe('probeWebServer', () => {
    it('is true when /health answers with any status', async () => {
      mocks.apiFetch.mockResolvedValue(new Response('', { status: 502 }))
      expect(await probeWebServer('http://host/')).toBe(true)
    })

    it('is false when /health cannot be reached', async () => {
      mocks.apiFetch.mockRejectedValue(new TypeError('Failed to fetch'))
      expect(await probeWebServer('http://host/')).toBe(false)
    })

    it('probes without recording its own failure', async () => {
      mocks.apiFetch.mockResolvedValue(new Response('ok'))
      await probeWebServer('http://host/')
      const [method, path, , options] = mocks.apiFetch.mock.calls[0]
      expect([method, path]).toEqual(['GET', 'health'])
      expect(options).toMatchObject({ recordFailure: false, baseURL: 'http://host/', cache: 'no-store' })
    })
  })

  describe('probeApiHealth', () => {
    it('reports the database and cache state of a 200', async () => {
      mocks.apiFetch.mockResolvedValue(json({ databaseOk: true, redisOk: null }))
      expect(await probeApiHealth('http://host/')).toEqual({
        reachable: true,
        databaseOk: true,
        redisOk: null
      })
    })

    it('reports databaseOk false', async () => {
      mocks.apiFetch.mockResolvedValue(json({ databaseOk: false, redisOk: true }))
      expect(await probeApiHealth('http://host/')).toMatchObject({ reachable: true, databaseOk: false })
    })

    it('is unreachable on a 502', async () => {
      mocks.apiFetch.mockResolvedValue(new Response('bad gateway', { status: 502 }))
      expect(await probeApiHealth('http://host/')).toEqual({ reachable: false })
    })

    it('is unreachable when the body is not JSON', async () => {
      mocks.apiFetch.mockResolvedValue(new Response('<html>', { status: 200 }))
      expect(await probeApiHealth('http://host/')).toEqual({ reachable: false })
    })

    it('is unreachable when the request fails', async () => {
      mocks.apiFetch.mockRejectedValue(new TypeError('Failed to fetch'))
      expect(await probeApiHealth('http://host/')).toEqual({ reachable: false })
    })

    it('probes without recording its own failure', async () => {
      mocks.apiFetch.mockResolvedValue(json({ databaseOk: true }))
      await probeApiHealth('http://host/')
      const [, path, , options] = mocks.apiFetch.mock.calls[0]
      expect(path).toBe('api/system/health')
      expect(options.recordFailure).toBe(false)
    })
  })

  describe('diagnose', () => {
    it('classifies the recorded failure with both probe results', async () => {
      mocks.apiFetch
        .mockResolvedValueOnce(new Response('ok'))
        .mockResolvedValueOnce(json({ databaseOk: false, redisOk: null }))

      const result = await diagnose()

      expect(result).toBeDefined()
      const [failure, probes] = vi.mocked(classifyFailure).mock.calls[0]
      expect(failure).toBe(mocks.global.lastFailure)
      expect(probes).toMatchObject({
        apiURL: 'http://host/api/',
        tokenState: 'ok',
        webServerReachable: true,
        apiHealth: { reachable: true, databaseOk: false }
      })
    })

    it('records an unreachable web server and API', async () => {
      mocks.apiFetch.mockRejectedValue(new TypeError('Failed to fetch'))
      await diagnose()
      const [, probes] = vi.mocked(classifyFailure).mock.calls[0]
      expect(probes).toMatchObject({ webServerReachable: false, apiHealth: { reachable: false } })
    })
  })
})
