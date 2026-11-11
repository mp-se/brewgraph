/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, expect, it } from 'vitest'
import { brewfatherUrlError, isValidHttpUrl, urlError } from './url'

describe('urlError', () => {
  it.each([
    'http://example.com/x',
    'https://example.com:8443/x?y=1',
    'http://192.168.1.5',
    'http://[2001:db8::1]:80/'
  ])('accepts %s', (url) => {
    expect(urlError(url, { field: 'url' })).toBeNull()
    expect(isValidHttpUrl(url)).toBe(true)
  })

  it.each([
    ['', 'url must start with http:// or https://'],
    ['//spindel?id=1', 'url must start with http:// or https://'],
    ['javascript:alert(1)', 'url must start with http:// or https://'],
    ['file:///etc/passwd', 'url must start with http:// or https://'],
    ['ftp://example.com/x', 'url must start with http:// or https://'],
    ['http://', 'url must include a host name'],
    ['http:///path', 'url must include a host name'],
    ['http://:80/x', 'url must include a host name'],
    ['http://user:pass@example.com/', 'url must not contain a username or password'],
    ['http://user@example.com/', 'url must not contain a username or password'],
    ['http://exa mple.com/', 'url must not contain spaces or control characters'],
    ['http://example.com/\n', 'url must not contain spaces or control characters'],
    ['http://example.com:abc/', 'url is not a valid URL'],
    ['http://example.com:99999/', 'url is not a valid URL'],
    ['http://[::1/', 'url is not a valid URL']
  ])('rejects %j', (url, message) => {
    expect(urlError(url, { field: 'url' })).toBe(message)
    expect(isValidHttpUrl(url)).toBe(false)
  })

  it('names the field and honours schemes and length', () => {
    expect(urlError('http://example.com', { field: 'link', schemes: ['https'] })).toBe(
      'link must start with https://'
    )
    expect(urlError('http://example.com/long', { field: 'url', maxLength: 20 })).toBe(
      'url must be at most 20 characters'
    )
    expect(urlError('nope')).toBe('URL must start with http:// or https://')
  })
})

describe('brewfatherUrlError', () => {
  const expected = 'http://log.brewfather.net/ispindel?id=<id>'

  it.each([
    ['ispindel_forward', 'http://log.brewfather.net/ispindel?id=abc'],
    ['ispindel_forward', 'https://log.brewfather.net/ispindel?id=abc&x=1'],
    ['brewfather_forward', 'http://log.brewfather.net/stream?id=abc'],
    ['custom_forward', 'https://log.brewfather.net/anything'],
    ['ispindel_forward', 'https://8.8.8.8/other-path']
  ])('accepts %s %s', (type, url) => {
    expect(brewfatherUrlError(type, url)).toBeNull()
  })

  it.each([
    'http://log.brewfather.net//spindel?id=abc',
    'http://log.brewfather.net/ispindel',
    'http://log.brewfather.net/ispindel?id=',
    'http://log.brewfather.net/ispindel/?id=1',
    'http://log.brewfather.net/stream?id=1'
  ])('rejects ispindel_forward %s and names the expected form', (url) => {
    expect(brewfatherUrlError('ispindel_forward', url)).toContain(expected)
  })

  it('expects /stream for brewfather_forward and ignores malformed URLs', () => {
    expect(
      brewfatherUrlError('brewfather_forward', 'http://log.brewfather.net/ispindel?id=1')
    ).toContain('http://log.brewfather.net/stream?id=<id>')
    expect(brewfatherUrlError('ispindel_forward', 'not a url')).toBeNull()
  })
})
