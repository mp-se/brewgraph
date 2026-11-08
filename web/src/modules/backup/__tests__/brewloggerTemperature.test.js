/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 *
 * BrewLogger carries a beer and a chamber temperature on each gravity row. They
 * become temperature readings of the batch; an exact 0 in either field is
 * BrewLogger's "no value" and is left out and counted.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  countDroppedTemperatureValues,
  mapBrewLoggerGravity,
  mapBrewLoggerTemperatures,
  mapBrewLoggerToBrewGraph,
  processBrewLoggerRestore
} from '../brewloggerRestore'
import { validateExportDocument } from '../validateDocument'

vi.mock('@/ui', () => ({ logInfo: vi.fn(), logDebug: vi.fn(), logError: vi.fn() }))

const gravity = (overrides = {}) => ({
  id: 10,
  batchId: 5,
  temperature: 20.5,
  gravity: 1.045,
  velocity: 0,
  angle: 45,
  battery: 4.1,
  rssi: -75,
  corrGravity: 1.046,
  runTime: 900,
  created: '2026-01-01T12:00:00',
  active: true,
  ...overrides
})

const backupOf = (rows) => ({
  meta: { version: '0.8', software: 'BrewLogger', created: '2026-01-01' },
  devices: [
    {
      id: 1,
      chipId: 'abc123',
      chipFamily: 'esp8266',
      software: 'Gravitymon',
      mdns: 'grav',
      config: '{}',
      url: '',
      description: '',
      bleColor: 'blue',
      collectLogs: true,
      fermentationStep: []
    }
  ],
  batches: [
    {
      id: 5,
      name: 'Test',
      active: true,
      chipIdGravity: 'abc123',
      chipIdPressure: '',
      gravity: rows,
      pressure: [],
      pour: []
    }
  ],
  pour: []
})

describe('mapBrewLoggerTemperatures', () => {
  it('makes one beer and one chamber reading from the row timestamp, unlinked to a device', () => {
    const { readings, dropped } = mapBrewLoggerTemperatures(
      gravity({ beerTemperature: 18.5, chamberTemperature: 12.25 })
    )
    expect(dropped).toBe(0)
    expect(readings).toEqual([
      {
        tempType: 'beer',
        temperature: 18.5,
        createdAt: '2026-01-01T12:00:00',
        excluded: false,
        deviceId: null
      },
      {
        tempType: 'chamber',
        temperature: 12.25,
        createdAt: '2026-01-01T12:00:00',
        excluded: false,
        deviceId: null
      }
    ])
  })

  it('makes a reading only for the field that has a value', () => {
    const { readings } = mapBrewLoggerTemperatures(gravity({ chamberTemperature: 4 }))
    expect(readings.map((r) => r.tempType)).toEqual(['chamber'])
  })

  it('leaves out null and missing values without counting them as dropped', () => {
    const none = mapBrewLoggerTemperatures(gravity())
    const nulls = mapBrewLoggerTemperatures(
      gravity({ beerTemperature: null, chamberTemperature: null })
    )
    expect(none).toEqual({ readings: [], dropped: 0 })
    expect(nulls).toEqual({ readings: [], dropped: 0 })
  })

  it('treats an exact 0 as no value: no reading, counted as dropped', () => {
    const { readings, dropped } = mapBrewLoggerTemperatures(
      gravity({ beerTemperature: 0, chamberTemperature: 0 })
    )
    expect(readings).toEqual([])
    expect(dropped).toBe(2)
  })

  it('treats -0 as the exact zero it equals', () => {
    expect(mapBrewLoggerTemperatures(gravity({ beerTemperature: -0 })).dropped).toBe(1)
  })

  it('keeps a small non-zero value and a negative value unchanged', () => {
    const { readings, dropped } = mapBrewLoggerTemperatures(
      gravity({ beerTemperature: 0.01, chamberTemperature: -3.5 })
    )
    expect(dropped).toBe(0)
    expect(readings.map((r) => r.temperature)).toEqual([0.01, -3.5])
  })

  it('drops and counts a value that is not a finite number', () => {
    for (const bad of ['warm', '21.5', NaN, Infinity, -Infinity, true, {}]) {
      const { readings, dropped } = mapBrewLoggerTemperatures(
        gravity({ beerTemperature: bad })
      )
      expect(readings).toEqual([])
      expect(dropped).toBe(1)
    }
  })

  it('does not clamp a value outside the manual-entry range', () => {
    const { readings } = mapBrewLoggerTemperatures(gravity({ chamberTemperature: 250 }))
    expect(readings[0].temperature).toBe(250)
  })

  it('excludes the readings of an inactive row, as the gravity reading is', () => {
    const { readings } = mapBrewLoggerTemperatures(
      gravity({ active: false, beerTemperature: 18 })
    )
    expect(readings[0].excluded).toBe(true)
  })
})

describe('gravity row temperature', () => {
  it("stays on the gravity reading, with no extra beer reading made from it", () => {
    expect(mapBrewLoggerGravity(gravity(), '5').temperature).toBe(20.5)
    expect(mapBrewLoggerTemperatures(gravity()).readings).toEqual([])
  })
})

describe('BrewLogger document mapping', () => {
  const rows = [
    gravity({ id: 1, beerTemperature: 0, chamberTemperature: 11.5 }),
    gravity({ id: 2, beerTemperature: 17, chamberTemperature: 0 }),
    gravity({ id: 3, beerTemperature: 'x', chamberTemperature: null }),
    gravity({ id: 4 })
  ]

  it('puts the readings on the batch and passes document validation', () => {
    const doc = mapBrewLoggerToBrewGraph(backupOf(rows))
    expect(validateExportDocument(doc)).toBeNull()
    const temps = doc.batches[0].temperatureReadings
    expect(temps.map((t) => [t.tempType, t.temperature])).toEqual([
      ['chamber', 11.5],
      ['beer', 17]
    ])
    expect(temps.every((t) => t.deviceChipId === null)).toBe(true)
    // The gravity readings keep the gravity device link and the device's own temperature.
    expect(doc.batches[0].gravityReadings).toHaveLength(4)
    expect(doc.batches[0].gravityReadings[0].deviceChipId).toBe('abc123')
    expect(doc.batches[0].gravityReadings[0].temperature).toBe(20.5)
  })

  it('counts the placeholder and non-numeric values left out', () => {
    expect(countDroppedTemperatureValues(backupOf(rows))).toBe(3)
  })
})

describe('BrewLogger restore flow', () => {
  const deps = {
    baseURL: 'http://test/',
    token: 't',
    onProgress: vi.fn(),
    refreshDevices: vi.fn().mockResolvedValue(true),
    refreshBatches: vi.fn().mockResolvedValue(true)
  }
  let tempPosts

  beforeEach(() => {
    tempPosts = []
    global.fetch = vi.fn().mockImplementation((url, opts) => {
      const method = opts?.method
      let body = {}
      if (method === 'GET') body = url.includes('batches') ? { items: [], pages: 1 } : []
      else if (method === 'POST') {
        if (url.includes('/temp/bulk')) tempPosts.push({ url, body: JSON.parse(opts.body) })
        else body = { id: 'new-id' }
      }
      return Promise.resolve({
        ok: true,
        status: method === 'DELETE' ? 204 : 200,
        json: () => Promise.resolve(body)
      })
    })
  })

  it('posts the batch temperature readings in chunks of at most 1,000 and reports the dropped values', async () => {
    const rows = Array.from({ length: 2300 }, (_, i) =>
      gravity({
        id: i + 1,
        created: `2026-01-01T12:00:${String(i % 60).padStart(2, '0')}`,
        beerTemperature: i % 2 === 0 ? 0 : 18,
        chamberTemperature: 10
      })
    )
    const report = await processBrewLoggerRestore(backupOf(rows), deps)

    expect(tempPosts.map((p) => p.body.length)).toEqual([1000, 1000, 1000, 450])
    expect(tempPosts.every((p) => p.url === 'http://test/api/batches/new-id/temp/bulk')).toBe(true)
    const posted = tempPosts.flatMap((p) => p.body)
    expect(posted.filter((r) => r.tempType === 'chamber')).toHaveLength(2300)
    expect(posted.filter((r) => r.tempType === 'beer')).toHaveLength(1150)
    // A temperature reading belongs to the batch alone.
    expect(posted.every((r) => r.batchId === 'new-id' && !('vesselId' in r))).toBe(true)
    expect(posted.every((r) => r.deviceId === null)).toBe(true)
    expect(report.droppedPlaceholderValues).toBe(1150)
    expect(report.readings.failed).toBe(0)
  })
})
