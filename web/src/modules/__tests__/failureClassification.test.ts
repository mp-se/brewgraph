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

import { describe, it, expect } from 'vitest'
import {
  classifyFailure,
  describeFailure,
  originOf,
  safeRequestId,
  tokenStateOf,
  type FailureRecord,
  type Probes
} from '@/modules/failureClassification'

const probes = (over: Partial<Probes> = {}): Probes => ({
  pageOrigin: 'http://brew.lan',
  apiURL: 'http://brew.lan/api/',
  tokenState: 'ok',
  ...over
})

const http = (status: number, over: Partial<FailureRecord> = {}): FailureRecord => ({
  kind: 'http',
  method: 'GET',
  path: 'devices',
  url: 'http://brew.lan/api/devices',
  status,
  ...over
})

const network = (over: Partial<FailureRecord> = {}): FailureRecord => ({
  kind: 'network',
  method: 'GET',
  path: 'config',
  url: 'http://brew.lan/api/config',
  ...over
})

describe('classifyFailure', () => {
  it('reports an unreachable web server for a same-origin network failure', () => {
    const c = classifyFailure(network({ timeout: true }), probes({ webServerReachable: false }))
    expect(c.id).toBe('web-unreachable')
    expect(c.title).toBe('Cannot reach the BrewGraph web server (http://brew.lan)')
    expect(c.detail).toContain('timed out')
    expect(c.hint).toBe('docker compose ps; docker compose logs brewgraph-web')
  })

  it('treats a network failure as an unreachable web server before any probe ran', () => {
    expect(classifyFailure(network(), probes()).id).toBe('web-unreachable')
  })

  it('calls a network failure transient when the web server answers now', () => {
    expect(classifyFailure(network(), probes({ webServerReachable: true })).id).toBe('transient')
  })

  it('points at the API address when the API origin differs from the page', () => {
    const c = classifyFailure(
      network({ url: 'https://api.example.org/api/config' }),
      probes({ apiURL: 'https://api.example.org/api/' })
    )
    expect(c.id).toBe('api-address')
    expect(c.title).toBe(
      'The browser blocked or could not reach the API address (https://api.example.org/api/)'
    )
    expect(c.next).toMatch(/CORS/)
  })

  it.each([502, 503, 504])('reports an API that is not answering for HTTP %i', (status) => {
    const c = classifyFailure(http(status), probes({ apiHealth: { reachable: false } }))
    expect(c.id).toBe('api-not-answering')
    expect(c.title).toBe('The web server is up but the API is not answering')
    expect(c.detail).toContain(`HTTP ${status}`)
  })

  it('reports an API that is not answering for a non-JSON body', () => {
    expect(classifyFailure(http(200, { nonJson: true }), probes()).id).toBe('api-not-answering')
  })

  it('reports a rejected API key for 401 with the key hint', () => {
    const c = classifyFailure(http(401, { requestId: 'req-1' }), probes())
    expect(c.id).toBe('api-key-rejected')
    expect(c.title).toBe('The API rejected the API key')
    expect(c.hint).toBe('docker compose logs brewgraph-web | grep "API key"')
    expect(c.detail).toContain('HTTP 401')
    expect(c.detail).toContain('request id req-1')
  })

  it.each(['undefined', 'placeholder', 'empty'] as const)(
    'reports a missing token (%s) on 401',
    (tokenState) => {
      expect(classifyFailure(http(401), probes({ tokenState })).id).toBe('token-missing')
    }
  )

  it('reports rate limiting with the Retry-After wait', () => {
    const c = classifyFailure(http(429, { retryAfter: 42 }), probes())
    expect(c.id).toBe('rate-limited')
    expect(c.title).toBe('Too many failed attempts, wait 42 seconds, then fix the key')
  })

  it('reports a database problem when the health probe says databaseOk is false', () => {
    const c = classifyFailure(
      http(500, { requestId: 'req-2' }),
      probes({ apiHealth: { reachable: true, databaseOk: false } })
    )
    expect(c.id).toBe('database')
    expect(c.title).toBe('The API is running but cannot use the database')
    expect(c.hint).toContain('docker compose logs brewgraph-db')
    expect(c.detail).toContain('request id req-2')
  })

  it('reports a database problem even for 503 when the API answers health', () => {
    const c = classifyFailure(http(503), probes({ apiHealth: { reachable: true, databaseOk: false } }))
    expect(c.id).toBe('database')
  })

  it('reports an internal error with the request id to grep for when the database is healthy', () => {
    const c = classifyFailure(
      http(500, { code: 'internal_error', requestId: 'abc-123' }),
      probes({ apiHealth: { reachable: true, databaseOk: true } })
    )
    expect(c.id).toBe('internal-error')
    expect(c.title).toBe('The API hit an internal error')
    expect(c.hint).toBe('docker compose logs brewgraph-api | grep abc-123')
    expect(c.detail).toContain('(internal_error)')
  })

  it('reports a database problem from the probe alone when no request failure was recorded', () => {
    const c = classifyFailure(null, probes({ apiHealth: { reachable: true, databaseOk: false } }))
    expect(c.id).toBe('database')
  })

  it('falls back to unknown without a record or a fault', () => {
    expect(classifyFailure(null, probes()).id).toBe('unknown')
    expect(classifyFailure(http(418), probes()).id).toBe('unknown')
  })
})

describe('helpers', () => {
  it('describes a failure with status and request id', () => {
    expect(describeFailure(http(500, { code: 'internal_error', requestId: 'r1' }))).toBe(
      'GET devices returned HTTP 500 (internal_error) request id r1'
    )
    expect(describeFailure(network())).toBe('GET config got no answer')
  })

  it('accepts a plain request id and drops one that could carry shell syntax', () => {
    expect(safeRequestId('abc-123_DEF')).toBe('abc-123_DEF')
    expect(safeRequestId('a; rm -rf /')).toBeUndefined()
    expect(safeRequestId('a b')).toBeUndefined()
    expect(safeRequestId('$(id)')).toBeUndefined()
    expect(safeRequestId('a'.repeat(65))).toBeUndefined()
    expect(safeRequestId('a'.repeat(64))).toBe('a'.repeat(64))
    expect(safeRequestId(undefined)).toBeUndefined()
  })

  it('keeps an unsafe request id out of the detail and the grep hint', () => {
    for (const requestId of ['a; rm -rf /', 'x'.repeat(65)]) {
      const c = classifyFailure(http(500, { requestId }), probes())
      expect(c.id).toBe('internal-error')
      expect(c.detail).not.toContain('request id')
      expect(c.detail).not.toContain(requestId)
      expect(c.hint).toBe('docker compose logs brewgraph-api')
    }
  })

  it('reads the origin of a URL', () => {
    expect(originOf('https://a.example:8443/api/')).toBe('https://a.example:8443')
    expect(originOf('not a url')).toBe('not a url')
  })

  it('classifies the window token', () => {
    expect(tokenStateOf(undefined)).toBe('undefined')
    expect(tokenStateOf('__TOKEN__')).toBe('placeholder')
    expect(tokenStateOf('')).toBe('empty')
    expect(tokenStateOf('   ')).toBe('empty')
    expect(tokenStateOf('secret')).toBe('ok')
  })
})
