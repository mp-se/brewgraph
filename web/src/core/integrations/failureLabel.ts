/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Plain-language wording for an integration target's `lastFailureCode`, the
 * redacted category the API records for a failed delivery: `outbound_blocked`,
 * `http_<status>`, `timeout`, `connection_failed` or `delivery_failed`.
 */
export function integrationFailureLabel(code: string | null | undefined): string {
  if (!code) return ''
  if (code === 'http_404') return 'the destination answered 404 (check the address)'
  const status = /^http_(\d{3})$/.exec(code)
  if (status) return `the destination answered ${status[1]}`
  switch (code) {
    case 'timeout':
      return 'the destination did not answer in time'
    case 'connection_failed':
      return 'could not connect to the destination'
    case 'outbound_blocked':
      return 'destination blocked'
    default:
      return 'delivery failed'
  }
}
