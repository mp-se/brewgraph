/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import { request } from '@playwright/test'
import { REAL_API_KEY, REAL_API_PORT } from '../../playwright.real.config.js'

export const API_URL = `http://127.0.0.1:${REAL_API_PORT}`

/** An API client that reads and writes through the real REST API, the way the UI does. */
export async function apiClient() {
  const context = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Authorization: `Bearer ${REAL_API_KEY}` }
  })
  const call = async (method, path, data) => {
    const response = await context.fetch(`/api/${path}`, { method, data })
    const text = await response.text()
    return { status: response.status(), body: text ? JSON.parse(text) : null }
  }
  return {
    context,
    get: (path) => call('GET', path),
    post: (path, data) => call('POST', path, data),
    patch: (path, data) => call('PATCH', path, data),
    delete: (path) => call('DELETE', path),
    /** Every row of a collection, newest data as the API stores it. */
    async list(collection) {
      const { body } = await call('GET', `${collection}?pageSize=100`)
      return body.items
    },
    /** Post to an ingest endpoint, which authenticates by device token instead of the API key. */
    async ingest(path, data) {
      const response = await request.newContext().then((ctx) =>
        ctx.post(`${API_URL}/api/ingest/${path}`, { data }).finally(() => ctx.dispose())
      )
      return response.status()
    },
    /** Like `ingest`, but also returns the JSON body the endpoint answered with. */
    async ingestJson(path, data) {
      const ctx = await request.newContext()
      try {
        const response = await ctx.post(`${API_URL}/api/ingest/${path}`, { data })
        const text = await response.text()
        return { status: response.status(), body: text ? JSON.parse(text) : null }
      } finally {
        await ctx.dispose()
      }
    },
    dispose: () => context.dispose()
  }
}

/**
 * The address the fake device listens on. The API only proxies to private LAN addresses on
 * a few ports (never loopback), so the fake device binds a private address of this host.
 */
export function privateAddress() {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const entry of addresses ?? []) {
      if (entry.family === 'IPv4' && !entry.internal && isPrivate(entry.address)) return entry.address
    }
  }
  return null
}

function isPrivate(address) {
  const [a, b] = address.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export const FAKE_DEVICE_PORT = 8080

const GRAVITYMON = {
  status: { id: 'a1b2c3', mdns: 'e2e-gravitymon', platform: 'esp32 rev1', gravity: 1.05, temp: 19.5 },
  config: { ble_tilt_color: 'blue', temp_unit: 'C', gravity_formula: '' },
  feature: { platform: 'esp32', board: 'esp32' },
  format: { gravity_format: 'sg' }
}

const KEGMON = {
  status: { id: 'd4e5f6', mdns: 'e2e-kegmon', platform: 'esp32s3 rev0', scale_raw1: 1234 },
  config: { scale_factor1: 1.0 },
  feature: { platform: 'esp32s3' }
}

const PRESSUREMON = {
  status: { id: 'b7c8d9', mdns: 'e2e-pressuremon', platform: 'esp32c3 rev0', pressure: 101.3 },
  config: { pressure_unit: 'kPa' },
  feature: { platform: 'esp32c3' }
}

/**
 * A tiny device answering the espframework config protocol (status, config, feature, format) as a
 * GravityMon or a KegMon. The config, feature and format answers require `Authorization: Bearer <id>`
 * as the firmware does, so a fetch that skips the id fails here too.
 */
export async function startFakeDevice(host) {
  let personality = GRAVITYMON
  const server = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://device').pathname
    const name = path.replace(/^\/api\//, '')
    const answer = personality[name]
    const authorized = req.headers.authorization === `Bearer ${personality.status.id}`
    if (!answer || (name !== 'status' && !authorized)) {
      res.writeHead(name in personality ? 401 : 404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(FAKE_DEVICE_PORT, host, resolve)
  })
  return {
    url: `http://${host}:${FAKE_DEVICE_PORT}/`,
    asGravitymon: () => { personality = GRAVITYMON; return GRAVITYMON },
    asKegmon: () => { personality = KEGMON; return KEGMON },
    asPressuremon: () => { personality = PRESSUREMON; return PRESSUREMON },
    close: () => new Promise((resolve) => server.close(resolve))
  }
}

/** Whether something accepts TCP connections on host:port (the cache the discovery list reads). */
export function canConnect(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', () => resolve(false))
    socket.setTimeout(1000, () => { socket.destroy(); resolve(false) })
  })
}
