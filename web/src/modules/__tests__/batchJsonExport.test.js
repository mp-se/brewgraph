/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createBatchJsonExport } from '../batchJsonExport'
import { validateExportDocument } from '../backup/validateDocument'

vi.mock('@/ui', () => ({
  logDebug: vi.fn(),
  logInfo: vi.fn(),
  logError: vi.fn()
}))

const DEVICE = { id: 'dev-1', chipId: 'abc123', name: 'iSpindel' }
const BATCH = {
  id: 'batch-1',
  name: 'Export batch',
  status: 'fermenting',
  brewDate: '2026-01-01',
  og: 1.07,
  yeast: 'US-05',
  yeastProductId: 'fermentis-us-05'
}

/** Gravity readings one minute apart, every 10th one excluded. */
function gravityRows(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `g${i}`,
    deviceId: DEVICE.id,
    gravity: 1.07 - i * 0.00001,
    temperature: 19.5,
    angle: 40,
    battery: 3.9,
    rssi: -60,
    excluded: i % 10 === 0,
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString().replace('Z', '')
  }))
}

const cursor = (items, next = null) => ({ items, nextCursor: next, hasMore: next !== null })

/** Route by URL substring (longest first); an unmocked URL is a hard error. */
function mockFetch(routes, calls = []) {
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length)
  return vi.fn().mockImplementation((url) => {
    calls.push(String(url))
    const key = keys.find((k) => String(url).includes(k))
    if (key === undefined) throw new Error(`unmocked fetch: ${url}`)
    const r = typeof routes[key] === 'function' ? routes[key](String(url)) : routes[key]
    return Promise.resolve({ ok: r.ok ?? true, status: r.status ?? 200, json: () => Promise.resolve(r.body) })
  })
}

/** Cursor pages of `size` rows from `rows`, following `cursor=` in the URL. */
function pagedRoute(rows, size = 1000) {
  return (url) => {
    const m = url.match(/cursor=(\d+)/)
    const start = m ? Number(m[1]) : 0
    const end = Math.min(start + size, rows.length)
    return { body: cursor(rows.slice(start, end), end < rows.length ? String(end) : null) }
  }
}

function baseRoutes(overrides = {}) {
  return {
    'api/batches/batch-1/gravity': pagedRoute([]),
    'api/batches/batch-1/pressure': { body: cursor([]) },
    'api/batches/batch-1/temp': { body: cursor([]) },
    'api/batches/batch-1/notes': { body: cursor([]) },
    'api/batches/batch-1/fermentation-steps': { body: [] },
    'api/batches/batch-1': { body: BATCH },
    'api/devices': { body: { items: [DEVICE], total: 1, page: 1, pageSize: 200, pages: 1 } },
    ...overrides
  }
}

function setup() {
  const release = vi.fn()
  const deps = {
    download: vi.fn(),
    global: { baseURL: 'http://test/', token: 't', messageError: '', acquireBusy: vi.fn(() => release) },
    logDebug: vi.fn()
  }
  return { deps, release, ...createBatchJsonExport(deps) }
}

describe('createBatchJsonExport', () => {
  beforeEach(() => {
    global.fetch = mockFetch(baseRoutes())
  })

  it('downloads a JSON export named after the stored batch', async () => {
    const { deps, release, exportBatchJson } = setup()

    await exportBatchJson('batch-1')

    expect(deps.download).toHaveBeenCalledWith(
      expect.any(String),
      'application/json',
      'brewgraph_Export_batch.json'
    )
    const doc = JSON.parse(deps.download.mock.calls[0][0])
    expect(doc.mode).toBe('ml')
    expect(doc.batches).toHaveLength(1)
    expect(doc.batches[0].name).toBe('Export batch')
    expect(doc.batches[0].yeastProductId).toBe('fermentis-us-05')
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('exports every reading across cursor pages, excluded ones flagged, with devices and steps', async () => {
    const calls = []
    global.fetch = mockFetch(
      baseRoutes({
        'api/batches/batch-1/gravity': pagedRoute(gravityRows(2500)),
        'api/batches/batch-1/pressure': {
          body: cursor([{ deviceId: DEVICE.id, pressure: 1.2, createdAt: '2026-01-02T00:00:00' }])
        },
        'api/batches/batch-1/temp': {
          body: cursor([
            { deviceId: DEVICE.id, temperature: 18, tempType: 'chamber', createdAt: '2026-01-02T00:00:00' }
          ])
        },
        'api/batches/batch-1/fermentation-steps': {
          body: [{ id: 's1', stepOrder: 1, name: 'Primary', temperature: 19, durationDays: 10 }]
        }
      }),
      calls
    )
    const { deps, exportBatchJson } = setup()

    await exportBatchJson('batch-1')

    const doc = JSON.parse(deps.download.mock.calls[0][0])
    const entry = doc.batches[0]
    expect(entry.gravityReadings).toHaveLength(2500)
    expect(entry.gravityReadings.filter((r) => r.excluded)).toHaveLength(250)
    expect(entry.gravityReadings[0].deviceChipId).toBe('abc123')
    expect(entry.pressureReadings).toHaveLength(1)
    expect(entry.temperatureReadings).toHaveLength(1)
    expect(entry.fermentationSteps).toHaveLength(1)
    expect(doc.devices.map((d) => d.chipId)).toEqual(['abc123'])
    const gravityCalls = calls.filter((u) => u.includes('/gravity'))
    expect(gravityCalls).toHaveLength(3)
    expect(gravityCalls.every((u) => u.includes('includeExcluded=true'))).toBe(true)
    expect(validateExportDocument(doc)).toBeNull()
  })

  it('produces a schema-valid document for the largest realistic batch quickly', async () => {
    global.fetch = mockFetch(baseRoutes({ 'api/batches/batch-1/gravity': pagedRoute(gravityRows(3000)) }))
    const { deps, exportBatchJson } = setup()

    const started = Date.now()
    await exportBatchJson('batch-1')

    expect(Date.now() - started).toBeLessThan(5000)
    const doc = JSON.parse(deps.download.mock.calls[0][0])
    expect(doc.batches[0].gravityReadings).toHaveLength(3000)
    expect(validateExportDocument(doc)).toBeNull()
  })

  it('falls back to a generic file name for an unnamed batch', async () => {
    global.fetch = mockFetch(baseRoutes({ 'api/batches/batch-1': { body: { ...BATCH, name: '' } } }))
    const { deps, exportBatchJson } = setup()

    await exportBatchJson('batch-1')

    expect(deps.download.mock.calls[0][2]).toBe('brewgraph_batch.json')
  })

  it('reports an error and downloads nothing when the batch cannot be fetched', async () => {
    global.fetch = mockFetch(baseRoutes({ 'api/batches/batch-1': { ok: false, status: 404, body: null } }))
    const { deps, release, exportBatchJson } = setup()

    await exportBatchJson('batch-1')

    expect(deps.download).not.toHaveBeenCalled()
    expect(deps.global.messageError).toBe('Failed to fetch batch with id batch-1')
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('downloads nothing when a readings page cannot be read', async () => {
    global.fetch = mockFetch(baseRoutes({ 'api/batches/batch-1/gravity': { ok: false, status: 500, body: null } }))
    const { deps, release, exportBatchJson } = setup()

    await exportBatchJson('batch-1')

    expect(deps.download).not.toHaveBeenCalled()
    expect(deps.global.messageError).toContain('Failed to export batch with id batch-1')
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('does nothing without a batch id', async () => {
    const { deps, exportBatchJson } = setup()

    await exportBatchJson(undefined)

    expect(global.fetch).not.toHaveBeenCalled()
    expect(deps.download).not.toHaveBeenCalled()
  })
})
