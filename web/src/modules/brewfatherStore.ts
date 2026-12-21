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

import { defineStore } from 'pinia'
import { logDebug, logError } from '@/ui'
import { BrewfatherBatch } from '@/modules/classes'
import { apiFetch } from '@/modules/apiClient'
import { brewfatherRawToRefreshSource, type BrewfatherRefreshSource } from '@brewgraph/core'
import type { PiniaModel } from '@/modules/piniaModel'

export type StoredBrewfatherBatch = PiniaModel<BrewfatherBatch>

export const useBrewfatherStore = defineStore('brewfatherStore', {
  state: () => ({
    batches: [] as StoredBrewfatherBatch[],
    valid: false
  }),
  getters: {
    isValid(): boolean {
      return this.valid
    },
    batchList(): StoredBrewfatherBatch[] {
      return this.batches
    }
  },
  actions: {
    /*
     * Reads one batch from Brewfather by its id (the server passes Brewfather's own payload
     * through) and maps it to what a refresh reads. A failure carries the message to show:
     * the server's own for a refused request (keys not configured, Brewfather unreachable, ...).
     */
    async getBatchById(
      id: string
    ): Promise<{ source: BrewfatherRefreshSource | null; error: string }> {
      logDebug('brewfatherStore.getBatchById()', id)
      const noBatch = 'Brewfather has no batch with this ID'
      try {
        const res = await apiFetch('GET', 'brewfather/batch/' + encodeURIComponent(id))
        if (res.status === 404) return { source: null, error: noBatch }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { message?: unknown } | null
          const message = typeof body?.message === 'string' ? body.message : ''
          return { source: null, error: message || `${res.status} ${res.statusText}`.trim() }
        }
        const raw = (await res.json()) as Record<string, unknown> | null
        // Brewfather answers an unknown id with a body that is not a batch.
        if (!raw || typeof raw._id !== 'string') return { source: null, error: noBatch }
        return { source: brewfatherRawToRefreshSource(raw), error: '' }
      } catch (err) {
        logError('brewfatherStore.getBatchById()', err)
        return { source: null, error: 'Unable to reach the BrewGraph server.' }
      }
    },

    async getBatchList(): Promise<boolean> {
      if (this.isValid) {
        logDebug('brewfatherStore.getBatchList()', 'Cache is valid, skipping fetch!')
        return true
      }

      logDebug('brewfatherStore.getBatchList()')
      try {
        const res = await apiFetch(
          'GET',
          'brewfather/batch?planning=true&brewing=true&fermenting=true&completed=true&archived=false'
        )
        logDebug('brewfatherStore.getBatchList()', res.status)

        if (res.status === 424) {
          logDebug(
            'brewfatherStore.getBatchList()',
            'Brewfather keys not configured, returning empty array'
          )
          this.batches = []
          this.valid = true
          setTimeout(
            () => {
              this.valid = false
            },
            60 * 5 * 1000
          )
          return true
        }

        if (!res.ok) throw res
        const json = await res.json()
        this.batches = []

        json.forEach((b: Record<string, unknown>) => {
          this.batches.push(BrewfatherBatch.fromJson(b))
        })

        this.valid = true
        setTimeout(
          () => {
            this.valid = false
          },
          60 * 5 * 1000
        )
        return true
      } catch (err) {
        logError('brewfatherStore.getBatchList()', err)
        return false
      }
    }
  }
})
