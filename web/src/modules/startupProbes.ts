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

/*
 * Probes behind the startup diagnosis. They do not record their own failures: a probe
 * must not overwrite the recorded failure it is trying to explain.
 */
import { global } from '@/modules/pinia'
import { apiFetch, type RawOptions } from '@/modules/apiClient'
import {
  classifyFailure,
  type ApiHealthProbe,
  type Classification,
  type Probes
} from '@/modules/failureClassification'

const PROBE_TIMEOUT_MS = 4000

// Both endpoints are anonymous; the options keep a probe from recording its own failure.
const probeOptions = (): RawOptions => ({
  cache: 'no-store',
  signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  recordFailure: false
})

/** Did the web server at `baseURL` (the page origin, ending in `/`) answer `GET /health` with any status? */
export async function probeWebServer(baseURL: string): Promise<boolean> {
  try {
    await apiFetch('GET', 'health', undefined, { ...probeOptions(), baseURL })
    return true
  } catch {
    return false
  }
}

/** Ask `GET /api/system/health` at `baseURL` whether the API is up and can use its database. */
export async function probeApiHealth(baseURL: string): Promise<ApiHealthProbe> {
  try {
    const res = await apiFetch('GET', 'api/system/health', undefined, { ...probeOptions(), baseURL })
    if (!res.ok) return { reachable: false }
    const body = (await res.json()) as { databaseOk?: boolean; redisOk?: boolean | null }
    return { reachable: true, databaseOk: body.databaseOk, redisOk: body.redisOk }
  } catch {
    return { reachable: false }
  }
}

/** Run the probes in order and classify the recorded failure with the result. */
export async function diagnose(): Promise<Classification> {
  const pageOrigin = window.location.origin
  const probes: Probes = {
    pageOrigin,
    apiURL: global.apiURL,
    tokenState: global.tokenState,
    webServerReachable: await probeWebServer(pageOrigin + '/'),
    apiHealth: await probeApiHealth(global.baseURL)
  }
  return classifyFailure(global.lastFailure, probes)
}
