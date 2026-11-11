/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, expect, it } from 'vitest'
import { integrationFailureLabel } from './failureLabel'

describe('integrationFailureLabel', () => {
  it.each([
    ['http_404', 'the destination answered 404 (check the address)'],
    ['http_500', 'the destination answered 500'],
    ['http_401', 'the destination answered 401'],
    ['timeout', 'the destination did not answer in time'],
    ['connection_failed', 'could not connect to the destination'],
    ['outbound_blocked', 'destination blocked'],
    ['delivery_failed', 'delivery failed'],
    ['something_new', 'delivery failed']
  ])('labels %s', (code, label) => {
    expect(integrationFailureLabel(code)).toBe(label)
  })

  it.each([null, undefined, ''])('returns an empty label for %s', (code) => {
    expect(integrationFailureLabel(code)).toBe('')
  })
})
