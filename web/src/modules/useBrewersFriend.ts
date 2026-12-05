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
 * Brewer's Friend brew sessions, read through the app's own server.
 *
 * Brewer's Friend does not allow a browser to call its API, so the app's server makes the call
 * with the key from its own configuration (`BREWERS_FRIEND_API_KEY`). The browser never holds
 * the key; the server reports only whether one is configured, in the settings response.
 */
import { computed } from 'vue'
import { config } from '@/modules/pinia'
import { apiFetch } from '@/modules/apiClient'
import { logDebug, logError } from '@/ui'
import {
  BREWERS_FRIEND_PAGE_SIZE,
  brewersFriendMessage,
  type BrewersFriendSession,
  type BrewersFriendSessionRow
} from '@brewgraph/core'

const ROUTE = 'integrations/brewers-friend/brew-sessions'

export type BrewersFriendResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string }

function failure(code: string, message: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message }
}

async function request<T>(path: string): Promise<BrewersFriendResult<T>> {
  logDebug('useBrewersFriend', 'GET', path)
  try {
    const res = await apiFetch('GET', path)
    if (res.ok) return { ok: true, value: (await res.json()) as T }
    const body = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null
    const code = typeof body?.error === 'string' ? body.error : ''
    // The app's own API key being refused is not a Brewer's Friend problem; show the server's text.
    if (res.status === 401 || code === 'unauthorized') {
      return failure('unauthorized', typeof body?.message === 'string' ? body.message : 'Unauthorized')
    }
    return failure(code, brewersFriendMessage(code))
  } catch (err) {
    logError('useBrewersFriend', (err as { name?: string } | null)?.name ?? 'error')
    return failure('unavailable', 'Unable to reach the BrewGraph server.')
  }
}

export function useBrewersFriend() {
  /** Whether the server has a Brewer's Friend key; the import is offered only then. */
  const configured = computed(() => config.brewersFriendConfigured)

  /** One page of the account's brew sessions; an account with none is an empty page. */
  function listSessions(
    offset = 0,
    limit = BREWERS_FRIEND_PAGE_SIZE
  ): Promise<BrewersFriendResult<{ count: number; brewSessions: BrewersFriendSessionRow[] }>> {
    return request(`${ROUTE}?limit=${limit}&offset=${offset}`)
  }

  async function getSession(id: string): Promise<BrewersFriendResult<BrewersFriendSession>> {
    const result = await request<{ brewSession: BrewersFriendSession }>(
      `${ROUTE}/${encodeURIComponent(id)}`
    )
    return result.ok ? { ok: true, value: result.value.brewSession } : result
  }

  return { configured, listSessions, getSession }
}
