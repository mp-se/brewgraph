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
  Refresh from Brewfather: re-reads the batch's Brewfather batch and previews only the
  fields the batch has empty. Apply writes those fields in one update; Cancel changes
  nothing. What is offered is decided by `brewfatherRefreshOffer` in the client core.
-->
<template>
  <span>
    <app-button
      type="button"
      variant="outline-secondary" class="app-width-3"
      data-testid="brewfather-refresh-button"
      :disabled="disabled || !!reason"
      :title="reason || undefined"
      :aria-label="reason ? `Refresh from Brewfather. ${reason}` : undefined"
      @click="openDialog"
    >Refresh from Brewfather</app-button>

    <q-dialog v-model="dialogOpen"><q-card v-if="dialogOpen" class="app-dialog-card" data-testid="brewfather-refresh-dialog">
      <q-card-section class="row items-center q-pb-none">
        <div class="text-h6">Refresh from Brewfather</div><q-space />
        <q-btn icon="close" flat round dense v-close-popup aria-label="Close" />
      </q-card-section>
      <q-card-section>
        <p v-if="loading" data-testid="brewfather-refresh-loading">Reading the batch from Brewfather...</p>
        <p v-else-if="error" class="text-negative" data-testid="brewfather-refresh-error">{{ error }}</p>
        <template v-else-if="offer">
          <p v-if="!canApply" data-testid="brewfather-refresh-nothing">Nothing to update</p>
          <template v-else>
            <p>Brewfather has these values for fields this batch has empty:</p>
            <dl class="brewfather-refresh__list" data-testid="brewfather-refresh-entries">
              <template v-for="entry in entries" :key="entry.field">
                <dt>{{ entry.label }}</dt>
                <dd :data-testid="'brewfather-refresh-' + entry.field">{{ shown(entry) }}</dd>
              </template>
            </dl>
          </template>
          <div v-if="offer.suggestions.length" class="q-mt-sm" data-testid="brewfather-refresh-suggestions">
            <div class="app-field-help text-grey-7">Not linked to the yeast library, link to:</div>
            <app-button
              v-for="strain in offer.suggestions"
              :key="strain.id ?? strain.productId"
              type="button"
              dense
              class="q-mr-xs q-mt-xs"
              data-testid="brewfather-refresh-suggestion"
              :variant="chosen === strain ? 'secondary' : 'outline-secondary'"
              @click="chosen = chosen === strain ? null : strain"
            >{{ strain.name }} ({{ strain.laboratory }})</app-button>
          </div>
        </template>
      </q-card-section>
      <q-card-actions align="right" class="app-dialog-actions">
        <q-btn flat no-caps label="Cancel" data-testid="brewfather-refresh-cancel" v-close-popup />
        <q-btn
          no-caps color="primary" label="Apply"
          data-testid="brewfather-refresh-apply"
          :disabled="applying || !canApply"
          :title="canApply ? undefined : 'Nothing to update'"
          @click="apply"
        />
      </q-card-actions>
    </q-card></q-dialog>
  </span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { batchStore, brewfatherStore, config, global, yeastStrainStore } from '@/modules/pinia'
import { logDebug } from '@/ui'
import { roundValue, tempToF } from '@/modules/utils'
import {
  brewfatherRefreshOffer,
  withStrainLink,
  type BrewfatherRefreshOffer,
  type RefreshableFields,
  type RefreshEntry
} from '@brewgraph/core'

const props = defineProps<{
  batchId: string
  brewfatherBatchId: string
  /** The batch's own values for the refreshable fields, as the editor holds them. */
  current: Partial<RefreshableFields>
  disabled?: boolean
  /** Why the refresh cannot be used right now; the button is locked and shows it. */
  reason?: string
}>()

const emit = defineEmits<{
  refreshed: [
    result: {
      fields: Partial<RefreshableFields>
      batch: unknown
      yeastSource: BrewfatherRefreshOffer['yeastSource']
    }
  ]
}>()

type Strain = { id?: string; productId: string | null; name: string; laboratory: string | null }

const dialogOpen = ref(false)
const loading = ref(false)
const applying = ref(false)
const error = ref('')
const offer = ref<BrewfatherRefreshOffer<Strain> | null>(null)
const chosen = ref<Strain | null>(null)

const entries = computed<RefreshEntry[]>(() => {
  if (!offer.value) return []
  const link = chosen.value?.productId
  const base = offer.value.entries
  if (!link || base.some((e) => e.field === 'yeastProductId')) return base
  return [...base, { field: 'yeastProductId', label: 'Yeast library link', value: link, kind: 'text' }]
})
const canApply = computed(() => entries.value.length > 0)

function shown(entry: RefreshEntry): string | number {
  if (entry.kind === 'percent') return `${entry.value} %`
  if (entry.kind === 'temperature') {
    const celsius = Number(entry.value)
    return config.isTempC ? `${celsius} °C` : `${roundValue(tempToF(celsius), 1)} °F`
  }
  return entry.value
}

async function openDialog() {
  dialogOpen.value = true
  loading.value = true
  error.value = ''
  offer.value = null
  chosen.value = null
  const result = await brewfatherStore.getBatchById(props.brewfatherBatchId)
  loading.value = false
  if (!result.source) {
    error.value = result.error
    return
  }
  const ownBatches = (batchStore.batchList ?? []).map((b: { yeast: string; yeastProductId: string }) => ({
    yeast: b.yeast,
    yeastProductId: b.yeastProductId
  }))
  offer.value = brewfatherRefreshOffer<Strain>(
    props.current,
    result.source,
    yeastStrainStore.strains ?? [],
    ownBatches
  )
}

async function apply() {
  if (!offer.value || !canApply.value) return
  const fields = withStrainLink(offer.value.patch, chosen.value)
  logDebug('BatchBrewfatherRefreshFragment.apply()', fields)
  applying.value = true
  // A refused write (validation, ...) leaves the batch as it was; the store reports the server's message.
  const updated = await batchStore.patchBatchFields(props.batchId, fields)
  applying.value = false
  dialogOpen.value = false
  if (!updated) return
  global.messageSuccess = 'Batch refreshed from Brewfather'
  emit('refreshed', { fields, batch: updated, yeastSource: offer.value.yeastSource })
}

defineExpose({ openDialog, apply })
</script>

<style scoped>
.brewfather-refresh__list {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
  margin: 0;
}

.brewfather-refresh__list dt {
  font-weight: 500;
}

.brewfather-refresh__list dd {
  margin: 0;
  white-space: pre-line;
}
</style>
