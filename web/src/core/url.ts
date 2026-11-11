/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * The rule every user-typed URL field follows, with the wording of the API's
 * `validate_http_url`: a scheme from the allowed set, a host, no whitespace or
 * control characters, no `user:pass@` credentials, within the field's length.
 * Syntax only; the API additionally checks where a destination points.
 */

export interface UrlRuleOptions {
  /** Allowed schemes without the colon; defaults to http and https. */
  schemes?: readonly string[]
  maxLength?: number
  /** Name used in the message; defaults to "URL". */
  field?: string
}

/** The message for the first rule the URL breaks, or null when it passes. */
export function urlError(value: string, options: UrlRuleOptions = {}): string | null {
  const { schemes = ['http', 'https'], maxLength, field = 'URL' } = options
  if (maxLength !== undefined && value.length > maxLength) {
    return `${field} must be at most ${maxLength} characters`
  }
  // eslint-disable-next-line no-control-regex
  if (/[\s\x00-\x1f\x7f]/.test(value)) {
    return `${field} must not contain spaces or control characters`
  }
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(value)?.[1].toLowerCase() ?? ''
  if (!schemes.includes(scheme)) {
    return `${field} must start with ${schemes.map((s) => `${s}://`).join(' or ')}`
  }
  const authority = /^[^:]+:\/\/([^/?#]*)/.exec(value)?.[1] ?? ''
  if (authority.includes('@')) return `${field} must not contain a username or password`
  const portMatch = /^(\[[^\]]*\]|[^:]*)(?::(.*))?$/.exec(authority)
  const host = portMatch?.[1] ?? ''
  const port = portMatch?.[2]
  if (host.startsWith('[') ? !/^\[[0-9A-Fa-f:.]+\]$/.test(host) : host.includes('[') || host.includes(']')) {
    return `${field} is not a valid URL`
  }
  if (port !== undefined && port !== '' && (!/^\d+$/.test(port) || Number(port) > 65535)) {
    return `${field} is not a valid URL`
  }
  if (host === '' || host === '[]') return `${field} must include a host name`
  if (port === '0') return `${field} has an invalid port`
  return null
}

export function isValidHttpUrl(value: string, options: UrlRuleOptions = {}): boolean {
  return urlError(value, options) === null
}

const BREWFATHER_HOST = 'log.brewfather.net'
const BREWFATHER_PATHS: Record<string, string> = {
  ispindel_forward: '/ispindel',
  brewfather_forward: '/stream'
}

/**
 * The message when a built-in forwarding type points at Brewfather's log host with the
 * wrong path or without an id, else null. `custom_forward` is not path-checked.
 */
export function brewfatherUrlError(
  integrationType: string,
  value: string,
  field = 'config.url'
): string | null {
  const expected = BREWFATHER_PATHS[integrationType]
  if (!expected || urlError(value) !== null) return null
  const parsed = new URL(value)
  if (parsed.hostname.toLowerCase() !== BREWFATHER_HOST) return null
  const hasId = parsed.searchParams.getAll('id').some((id) => id !== '')
  if (parsed.pathname === expected && hasId) return null
  return `${field} for type=${integrationType} on ${BREWFATHER_HOST} must be http://${BREWFATHER_HOST}${expected}?id=<id>`
}
