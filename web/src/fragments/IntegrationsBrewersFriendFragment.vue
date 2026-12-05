<!--
  Copyright (c) 2024-2026 Magnus Persson
  SPDX-License-Identifier: GPL-3.0-only
  BrewGraph — https://github.com/mp-se/brewgraph

  This file is part of BrewGraph. For open source use it is licensed under
  the GNU General Public License v3.0. For commercial use without source
  disclosure, a separate Commercial License is required.
  See LICENSE for details.
-->

<!--
  Brewer's Friend availability. The API key is set on the server as the BREWERS_FRIEND_API_KEY
  environment variable of the API container and is never entered or kept in the browser; the
  batch editor offers the import once the server has one.
-->
<template>
  <section data-testid="brewers-friend-section" aria-labelledby="brewers-friend-title">
    <p id="brewers-friend-title" class="text-subtitle1">Brewer's Friend import</p>

    <p v-if="!configured" class="text-grey-7" data-testid="brewers-friend-not-configured">
      {{ BREWERS_FRIEND_NOT_CONFIGURED }}
    </p>

    <div v-else class="row q-gutter-sm q-mt-sm items-center">
      <app-button
        type="button"
        variant="secondary"
        data-testid="brewers-friend-test"
        :disabled="global.disabled || testing"
        @click="test"
      >Test connection</app-button>
      <span
        v-if="status"
        role="status"
        :class="status.ok ? 'text-positive' : 'text-negative'"
        data-testid="brewers-friend-status"
      >{{ status.text }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { global } from '@/modules/pinia'
import { useBrewersFriend } from '@/modules/useBrewersFriend'
import { BREWERS_FRIEND_CONNECTED, BREWERS_FRIEND_NOT_CONFIGURED } from '@brewgraph/core'

const { configured, listSessions } = useBrewersFriend()

const testing = ref(false)
const status = ref<{ ok: boolean; text: string } | null>(null)

async function test() {
  testing.value = true
  status.value = null
  const result = await listSessions(0, 1)
  testing.value = false
  status.value = result.ok
    ? { ok: true, text: BREWERS_FRIEND_CONNECTED }
    : { ok: false, text: result.message }
}
</script>
