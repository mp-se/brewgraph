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
  Import from Brewer's Friend: lists the account's brew sessions (20 per page, more on request
  until a short page) and reads the chosen one. The caller fills the batch form from the mapped
  fields; nothing is saved here. Shown only while the server has a Brewer's Friend key.
-->
<template>
  <span v-if="configured">
    <app-button
      type="button"
      variant="outline-secondary" class="app-width-2"
      data-testid="brewers-friend-import-button"
      :disabled="disabled"
      @click="openDialog"
    >Brewer's Friend</app-button>

    <q-dialog v-model="dialogOpen"><q-card v-if="dialogOpen" class="app-dialog-card" data-testid="brewers-friend-dialog">
      <q-card-section class="row items-center q-pb-none">
        <div class="text-h6">Import from Brewer's Friend</div><q-space />
        <q-btn icon="close" flat round dense v-close-popup aria-label="Close" />
      </q-card-section>
      <q-card-section>
        <p v-if="error" class="text-negative" role="alert" data-testid="brewers-friend-error">{{ error }}</p>
        <p v-if="loading && !sessions.length" data-testid="brewers-friend-loading">Reading brew sessions...</p>
        <p v-else-if="!sessions.length && !error" data-testid="brewers-friend-empty">{{ BREWERS_FRIEND_EMPTY }}</p>
        <q-list v-else-if="sessions.length" separator data-testid="brewers-friend-sessions">
          <q-item
            v-for="session in sessions"
            :key="String(session.id)"
            clickable
            :disable="choosing"
            :data-testid="'brewers-friend-session-' + session.id"
            @click="choose(session)"
          >
            <q-item-section>
              <div>{{ session.recipeTitle || "Brewer's Friend session " + session.id }}</div>
              <div class="app-field-help text-grey-7">
                {{ [session.batchCode, session.userDate, session.phase].filter(Boolean).join(' · ') }}
              </div>
            </q-item-section>
          </q-item>
        </q-list>
        <div v-if="hasMore" class="q-mt-sm">
          <app-button
            type="button"
            variant="outline-secondary"
            data-testid="brewers-friend-more"
            :disabled="loading"
            @click="loadPage"
          >Load more</app-button>
        </div>
      </q-card-section>
      <q-card-actions align="right" class="app-dialog-actions">
        <q-btn flat no-caps label="Cancel" data-testid="brewers-friend-cancel" v-close-popup />
      </q-card-actions>
    </q-card></q-dialog>
  </span>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useBrewersFriend } from '@/modules/useBrewersFriend'
import {
  BREWERS_FRIEND_EMPTY,
  BREWERS_FRIEND_PAGE_SIZE,
  mapBrewersFriendSession,
  type BrewersFriendBatchFields,
  type BrewersFriendSessionRow
} from '@brewgraph/core'

defineProps<{ disabled?: boolean }>()

const emit = defineEmits<{ imported: [fields: BrewersFriendBatchFields] }>()

const { configured, listSessions, getSession } = useBrewersFriend()

const dialogOpen = ref(false)
const loading = ref(false)
const choosing = ref(false)
const error = ref('')
const sessions = ref<BrewersFriendSessionRow[]>([])
const hasMore = ref(false)

async function loadPage() {
  loading.value = true
  error.value = ''
  const result = await listSessions(sessions.value.length, BREWERS_FRIEND_PAGE_SIZE)
  loading.value = false
  if (!result.ok) {
    error.value = result.message
    return
  }
  sessions.value.push(...result.value.brewSessions)
  hasMore.value = result.value.brewSessions.length >= BREWERS_FRIEND_PAGE_SIZE
}

async function openDialog() {
  dialogOpen.value = true
  sessions.value = []
  hasMore.value = false
  await loadPage()
}

async function choose(row: BrewersFriendSessionRow) {
  choosing.value = true
  error.value = ''
  const result = await getSession(String(row.id))
  choosing.value = false
  if (!result.ok) {
    error.value = result.message
    return
  }
  dialogOpen.value = false
  emit('imported', mapBrewersFriendSession(result.value))
}

defineExpose({ openDialog, choose })
</script>
