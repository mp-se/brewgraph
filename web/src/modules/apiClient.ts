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
 * Central API client for all store -> backend calls.
 *
 * Collapses the fetch envelope every Pinia store needs into one place:
 * auth header, content-type, request timeout, the global busy flag,
 * status checking, error logging and JSON parsing. Building the Authorization
 * header in one place means auth changes (token refresh, 401 handling) are a
 * single edit instead of one per call site.
 */
import { global } from '@/modules/pinia'
import { logDebug, logError } from '@/ui'
import { safeRequestId, type FailureRecord } from '@/modules/failureClassification'

export interface ApiOptions {
  /** Toggle the global busy flag for the duration of the call (default true). */
  busy?: boolean
  /** Strict set of success status codes. When omitted, any 2xx (res.ok) passes. */
  okStatuses?: number[]
  /** Treat a 404 response as a successful `null` rather than an error. */
  notFoundAsNull?: boolean
  /** Skip setting global.messageError on failure (caller handles errors). */
  noErrorNotify?: boolean
}

/** Options for the raw `apiFetch`, for callers that do not fit the default envelope. */
export interface RawOptions {
  /** Prefix for `path` instead of `global.apiURL`. Pass `''` to give `path` as a full URL. */
  baseURL?: string
  /** Authorization value instead of `global.token` (the backup modules receive it as a parameter). */
  token?: string
  /** Abort signal of the caller, for a stream it cancels itself. Replaces the default timeout. */
  signal?: AbortSignal
  /** Set `false` to send without a request timeout (streams, large backup transfers). Default true. */
  timeout?: boolean
  /** Fetch cache mode, e.g. `'no-store'` for a probe that must reach the server. */
  cache?: RequestCache
  /** Set `false` for a diagnostic probe, so it does not replace the failure it is investigating. Default true. */
  recordFailure?: boolean
  /** Extra request headers for this call. They never replace `Authorization` or `Content-Type`. */
  headers?: Record<string, string>
}

function buildInit(method: string, body: unknown, raw: RawOptions = {}): RequestInit {
  const hasBody = body !== undefined
  const signal =
    raw.signal ?? (raw.timeout === false ? undefined : AbortSignal.timeout(global.fetchTimout))
  return {
    method,
    headers: {
      ...raw.headers,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      Authorization: raw.token ?? global.token
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
    ...(raw.cache ? { cache: raw.cache } : {}),
    ...(signal ? { signal } : {})
  }
}

function isOk(res: Response, okStatuses?: number[]): boolean {
  return okStatuses ? okStatuses.includes(res.status) : res.ok
}

interface Envelope {
  message?: string
  code?: string
  requestId?: string
  nonJson: boolean
}

/**
 * Read the error envelope of a failed Response. Every error response from this
 * API carries the normative envelope `{error, message, requestId}` (see
 * `main_oss.py`'s `validation_handler` / `http_exception_handler`) — `message` is always
 * a flat, human-readable string: a service-raised `HTTPException`'s detail verbatim (e.g.
 * the integrations SSRF check's "URL resolves to disallowed address ..."), or a generic
 * "Invalid request" for schema-level failures (the raw per-field detail is logged
 * server-side, not returned). Falls back to the status line if the body isn't JSON or
 * doesn't carry `message`.
 */
async function readEnvelope(res: Response): Promise<Envelope> {
  const headerId = res.headers?.get('X-Request-ID') ?? undefined
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown; requestId?: unknown }
    const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
    return {
      message: text(body?.message),
      code: text(body?.error),
      requestId: safeRequestId(body?.requestId) ?? safeRequestId(headerId),
      nonJson: false
    }
  } catch {
    // Body wasn't JSON — the status line and header id are all there is.
    return { requestId: safeRequestId(headerId), nonJson: true }
  }
}

/** Keep the failed request in the global store, whatever the caller does with the error. */
function recordFailure(record: FailureRecord): void {
  global.lastFailure = record
}

function recordNetworkFailure(method: string, path: string, url: string, err: unknown): void {
  const name = (err as { name?: string } | null)?.name
  if (name === 'AbortError') return // the caller cancelled it; nothing failed
  recordFailure({ kind: 'network', method, path, url, timeout: name === 'TimeoutError' })
}

/** Record a failing response and return its human-readable detail. */
async function recordHttpFailure(
  method: string,
  path: string,
  url: string,
  res: Response
): Promise<string> {
  const envelope = await readEnvelope(res)
  const retryAfterHeader = res.headers?.get('Retry-After')
  recordFailure({
    kind: 'http',
    method,
    path,
    url,
    status: res.status,
    code: envelope.code,
    requestId: envelope.requestId,
    message: envelope.message,
    nonJson: envelope.nonJson,
    ...(retryAfterHeader && Number.isFinite(Number(retryAfterHeader))
      ? { retryAfter: Number(retryAfterHeader) }
      : {})
  })
  return envelope.message ?? `${res.status} ${res.statusText}`.trim()
}

/**
 * Low-level request: applies the auth header, content-type and timeout, then
 * returns the raw `Response`. Status checking, body parsing and error handling
 * are the caller's responsibility. Use only for bespoke flows that the
 * `apiJson` / `apiOk` helpers cannot express (custom status branches such as
 * 424, or non-JSON bodies like blob downloads). Throws on network/timeout
 * errors, like `fetch`. `raw` overrides the base URL, token, signal and timeout for the
 * event stream and the backup modules.
 */
export async function apiFetch(
  method: string,
  path: string,
  body?: unknown,
  raw: RawOptions = {}
): Promise<Response> {
  const url = (raw.baseURL ?? global.apiURL) + path
  let res: Response
  try {
    res = await fetch(url, buildInit(method, body, raw))
  } catch (err) {
    if (raw.recordFailure !== false) recordNetworkFailure(method, path, url, err)
    throw err
  }
  // The caller keeps the body; the record is filled from a copy. Recording is
  // best-effort and never changes the outcome of the request.
  if (!res.ok && raw.recordFailure !== false) {
    try {
      recordHttpFailure(method, path, url, res.clone()).catch(() => undefined)
    } catch {
      // No copy to read: the record stays as it was.
    }
  }
  return res
}

/** Parse a success body; a body that is not JSON is recorded as a failure (a proxy or app error page) and rethrown. */
async function parseJsonBody<T>(
  res: Response,
  method: string,
  path: string,
  url: string
): Promise<T> {
  try {
    return (await res.json()) as T
  } catch (err) {
    recordFailure({ kind: 'http', method, path, url, status: res.status, nonJson: true })
    throw err
  }
}

/**
 * Send a request and return the parsed JSON body, or `null` on any failure.
 * Use for GET/POST/PATCH calls that return a resource.
 */
export async function apiJson<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
  opts: ApiOptions = {}
): Promise<T | null> {
  const { busy = true, okStatuses, notFoundAsNull = false, noErrorNotify = false } = opts
  const releaseBusy = busy ? global.acquireBusy() : undefined
  const url = global.apiURL + path
  try {
    const res = await fetch(url, buildInit(method, body))
    logDebug('apiClient', method, path, res.status)
    if (notFoundAsNull && res.status === 404) return null
    if (!isOk(res, okStatuses)) {
      const detail = await recordHttpFailure(method, path, url, res)
      logError('apiClient ' + method + ' ' + path, res.status, detail)
      if (!noErrorNotify) global.messageError = detail
      return null
    }
    return await parseJsonBody<T>(res, method, path, url)
  } catch (err) {
    if (!(err instanceof SyntaxError)) recordNetworkFailure(method, path, url, err)
    logError('apiClient ' + method + ' ' + path, err)
    if (!noErrorNotify) {
      global.messageError = `${method} ${path} failed`
    }
    return null
  } finally {
    releaseBusy?.()
  }
}

/**
 * Send a request and return whether it succeeded, ignoring any response body.
 * Use for DELETE (204) and fire-and-forget writes that report only success.
 */
export async function apiOk(
  method: string,
  path: string,
  body?: unknown,
  opts: ApiOptions = {}
): Promise<boolean> {
  const { busy = true, okStatuses, noErrorNotify = false } = opts
  const releaseBusy = busy ? global.acquireBusy() : undefined
  const url = global.apiURL + path
  try {
    const res = await fetch(url, buildInit(method, body))
    logDebug('apiClient', method, path, res.status)
    const ok = isOk(res, okStatuses)
    if (!ok) {
      const detail = await recordHttpFailure(method, path, url, res)
      if (!noErrorNotify) global.messageError = detail
    }
    return ok
  } catch (err) {
    recordNetworkFailure(method, path, url, err)
    logError('apiClient ' + method + ' ' + path, err)
    if (!noErrorNotify) {
      global.messageError = `${method} ${path} failed`
    }
    return false
  } finally {
    releaseBusy?.()
  }
}
