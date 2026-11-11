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
 * Framework-free classification of a failed API request into the likely cause
 * and the next step for the person running the stack.
 *
 * `apiClient` records the last failed request as a `FailureRecord`; the startup
 * dialog gathers `Probes` (token state, page-origin liveness, API health) and
 * calls `classifyFailure`. Nothing here touches the network, the DOM or a store.
 */

/** The last failed request, as recorded by the API client. */
export interface FailureRecord {
  /** `network`: no HTTP answer at all. `http`: the server answered with a failing status. */
  kind: 'network' | 'http'
  method: string
  /** Path relative to the API base, as given to the client. */
  path: string
  /** Full request URL. */
  url: string
  status?: number
  /** `error` field of the `{error, message, requestId}` envelope. */
  code?: string
  /** `requestId` of the envelope, or the `X-Request-ID` response header. */
  requestId?: string
  /** `message` of the envelope. */
  message?: string
  /** Network failures only: the request timed out rather than failing outright. */
  timeout?: boolean
  /** HTTP failures only: the body was not the JSON error envelope. */
  nonJson?: boolean
  /** Seconds from the `Retry-After` header, when present. */
  retryAfter?: number
}

/** State of the credential the web page sends. */
export type TokenState = 'ok' | 'undefined' | 'placeholder' | 'empty'

/** Answer of `GET /api/system/health`. */
export interface ApiHealthProbe {
  /** The API answered at all. */
  reachable: boolean
  databaseOk?: boolean
  redisOk?: boolean | null
}

/** Facts gathered by the caller; every field is optional until probed. */
export interface Probes {
  /** `window.location.origin`. */
  pageOrigin: string
  /** The API base URL the client uses. */
  apiURL: string
  tokenState?: TokenState
  /** `GET /health` on the page origin: did the web server answer? */
  webServerReachable?: boolean
  apiHealth?: ApiHealthProbe
}

export interface Classification {
  /** Short stable key, for tests and styling. */
  id:
    | 'web-unreachable'
    | 'api-not-answering'
    | 'api-key-rejected'
    | 'token-missing'
    | 'rate-limited'
    | 'database'
    | 'internal-error'
    | 'api-address'
    | 'transient'
    | 'unknown'
  title: string
  /** What was observed, always with status and request id when known. */
  detail: string
  next: string
  /** A shell command or search to run, when one exists. */
  hint?: string
}

const COMPOSE_WEB = 'docker compose logs brewgraph-web'
const COMPOSE_API = 'docker compose logs brewgraph-api'

/** Origin of a URL, or the input itself when it is not an absolute URL. */
export function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}

/** Classify the credential the page would send, from `window.VITE_APP_TOKEN`. */
export function tokenStateOf(windowToken: unknown): TokenState {
  if (windowToken === undefined) return 'undefined'
  if (windowToken === '__TOKEN__') return 'placeholder'
  if (typeof windowToken !== 'string' || windowToken.trim() === '') return 'empty'
  return 'ok'
}

/** A request id is shown and put into a shell hint only when it is a plain token. */
export function safeRequestId(id: unknown): string | undefined {
  return typeof id === 'string' && /^[\w-]{1,64}$/.test(id) ? id : undefined
}

/** One line naming the request and everything the failure record knows about the answer. */
export function describeFailure(record: FailureRecord): string {
  const parts = [`${record.method} ${record.path}`]
  if (record.kind === 'network') {
    parts.push(record.timeout ? 'timed out' : 'got no answer')
  } else {
    parts.push(`returned HTTP ${record.status}`)
    if (record.code) parts.push(`(${record.code})`)
  }
  const requestId = safeRequestId(record.requestId)
  if (requestId) parts.push(`request id ${requestId}`)
  return parts.join(' ')
}

function result(
  id: Classification['id'],
  title: string,
  record: FailureRecord | null,
  next: string,
  hint?: string
): Classification {
  return {
    id,
    title,
    detail: record ? describeFailure(record) : 'No failed request was recorded.',
    next,
    ...(hint ? { hint } : {})
  }
}

function classifyNetwork(record: FailureRecord, probes: Probes): Classification {
  if (originOf(probes.apiURL) !== originOf(probes.pageOrigin)) {
    return result(
      'api-address',
      `The browser blocked or could not reach the API address (${probes.apiURL})`,
      record,
      'Check VITE_APP_HOST or the proxy URL, CORS, mixed content (an http API behind an https page) and the HTTPS certificate of that address.'
    )
  }
  if (probes.webServerReachable === true) {
    return result(
      'transient',
      'The request failed, but the web server answers now',
      record,
      'The failure may have been temporary. Reload the page; if it returns, check the logs of the web and api services.',
      `${COMPOSE_WEB}; ${COMPOSE_API}`
    )
  }
  return result(
    'web-unreachable',
    `Cannot reach the BrewGraph web server (${probes.pageOrigin})`,
    record,
    'Check that the host is running and that the address, port and HTTPS certificate are right.',
    'docker compose ps; docker compose logs brewgraph-web'
  )
}

function classifyHttp(record: FailureRecord, probes: Probes): Classification {
  const status = record.status ?? 0

  if (status === 429) {
    const wait = record.retryAfter !== undefined ? `${record.retryAfter} seconds` : 'a while'
    return result(
      'rate-limited',
      `Too many failed attempts, wait ${wait}, then fix the key`,
      record,
      'Make API_KEY identical for the web and api services, restart the web service, then try again after the wait.',
      `${COMPOSE_WEB} | grep "API key"`
    )
  }

  if (status === 401) {
    if (probes.tokenState && probes.tokenState !== 'ok') {
      return result(
        'token-missing',
        'The page has no API key: env-config.js did not load or API_KEY is empty',
        record,
        'Set API_KEY for the web service, restart it so env-config.js is regenerated, and reload the page without cache.',
        `${COMPOSE_WEB} | grep "API key"`
      )
    }
    return result(
      'api-key-rejected',
      'The API rejected the API key',
      record,
      'Make API_KEY the same for the web and api services and restart the web service so env-config.js is regenerated.',
      `${COMPOSE_WEB} | grep "API key"`
    )
  }

  if (probes.apiHealth?.reachable && probes.apiHealth.databaseOk === false) {
    return result(
      'database',
      'The API is running but cannot use the database',
      record,
      'Check that the database is up and reachable from the api service, and that its schema is current.',
      `docker compose logs brewgraph-db; ${COMPOSE_API} | grep -iE "schema_drift|startup"`
    )
  }

  if ([502, 503, 504].includes(status) || record.nonJson) {
    return result(
      'api-not-answering',
      'The web server is up but the API is not answering',
      record,
      `Check the api service log; it may be restarting because the database is down.`,
      `${COMPOSE_API}`
    )
  }

  if (status === 500) {
    return result(
      'internal-error',
      'The API hit an internal error',
      record,
      'Find the matching entry in the api log and report it.',
      safeRequestId(record.requestId) ? `${COMPOSE_API} | grep ${safeRequestId(record.requestId)}` : COMPOSE_API
    )
  }

  return result(
    'unknown',
    `The API refused the request (HTTP ${status})`,
    record,
    'See the message below and the api log for details.',
    safeRequestId(record.requestId) ? `${COMPOSE_API} | grep ${safeRequestId(record.requestId)}` : COMPOSE_API
  )
}

/**
 * Decide what went wrong from the last failed request and whatever the caller probed.
 * A missing record (the step failed without a request failing) is reported as unknown,
 * unless the probes already show a database fault.
 */
export function classifyFailure(record: FailureRecord | null, probes: Probes): Classification {
  if (!record) {
    if (probes.apiHealth?.reachable && probes.apiHealth.databaseOk === false) {
      return result(
        'database',
        'The API is running but cannot use the database',
        null,
        'Check that the database is up and reachable from the api service, and that its schema is current.',
        `docker compose logs brewgraph-db; ${COMPOSE_API} | grep -iE "schema_drift|startup"`
      )
    }
    return result(
      'unknown',
      'Startup failed for an unknown reason',
      null,
      'Reload the page; if it persists, check the browser console and the api log.',
      COMPOSE_API
    )
  }
  return record.kind === 'network' ? classifyNetwork(record, probes) : classifyHttp(record, probes)
}
