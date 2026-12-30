<!-- Copyright (c) 2024-2026 Magnus Persson SPDX-License-Identifier: GPL-3.0-only -->
<template>
  <div class="row q-col-gutter-md batch-editor-actions">
    <div class="col-md-12 batch-editor-section-divider"><hr /></div>
    <div class="col-md-12 app-button-row" data-testid="batch-primary-actions">
      <app-button
        type="submit"
        variant="primary" class="app-width-2"
        :disabled="disabled || saving || !hasChanges || !batchName || isArchived"
        :aria-busy="saving"
      >
        <span v-if="saving" class="app-spinner app-spinner--small" role="status" aria-hidden="true"></span>
        <q-icon name="save" /> Save
      </app-button>
      <router-link :to="{ name: 'batch-list' }">
        <app-button type="button" variant="secondary" class="app-width-2">
          <q-icon name="cancel" /> Cancel
        </app-button>
      </router-link>
    </div>
    <div class="col-md-12">
      <section class="batch-editor-actions__secondary" data-testid="batch-secondary-actions" aria-labelledby="batch-secondary-actions-title">
        <h2 id="batch-secondary-actions-title" class="batch-editor-actions__title">Import and status</h2>
        <div class="app-button-row">
          <BatchBeerXmlImportFragment @imported="$emit('imported', $event)" />
          <BatchBrewfatherLinkFragment
            @linked="$emit('linked', $event)"
            @cleared="$emit('cleared')"
          />
          <BatchBrewersFriendImportFragment
            :disabled="disabled || isArchived"
            @imported="$emit('brewers-friend-imported', $event)"
          />
          <BatchBrewfatherRefreshFragment
            :batch-id="String(batchId)"
            :brewfather-batch-id="brewfatherBatchId"
            :current="refreshCurrent"
            :disabled="disabled"
            :reason="refreshReason"
            @refreshed="$emit('refreshed', $event)"
          />
          <app-button
            v-if="!isArchived"
            type="button"
            variant="outline-secondary" class="app-width-2"
            data-testid="batch-archive-button"
            :disabled="disabled || isNew"
            :title="isNew ? NEW_REASON : undefined"
            :aria-label="isNew ? `Archive. ${NEW_REASON}` : undefined"
            @click="$emit('archive')"
          >
            <q-icon name="archive" /> Archive
          </app-button>
          <app-button
            v-else
            type="button"
            variant="outline-secondary" class="app-width-2"
            :disabled="disabled"
            @click="$emit('unarchive')"
          >
            <q-icon name="upload" /> Un-archive
          </app-button>
          <router-link
            v-if="!fermentationControlReason"
            :to="{ name: 'batch-fermentation-control', params: { id: batchId } }"
          >
            <app-button
              type="button"
              variant="outline-secondary" class="app-width-3"
              data-testid="batch-fermentation-control-button"
            >
              Fermentation Control
            </app-button>
          </router-link>
          <app-button
            v-else
            type="button"
            variant="outline-secondary" class="app-width-3"
            data-testid="batch-fermentation-control-button"
            disabled
            :title="fermentationControlReason"
            :aria-label="`Fermentation Control. ${fermentationControlReason}`"
          >
            Fermentation Control
          </app-button>
        </div>
        <div v-if="hints.length" class="app-field-help q-mt-xs" data-testid="batch-locked-hints">
          <div v-for="hint in hints" :key="hint">{{ hint }}</div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import BatchBeerXmlImportFragment from '@/fragments/BatchBeerXmlImportFragment.vue'
import BatchBrewersFriendImportFragment from '@/fragments/BatchBrewersFriendImportFragment.vue'
import BatchBrewfatherLinkFragment from '@/fragments/BatchBrewfatherLinkFragment.vue'
import BatchBrewfatherRefreshFragment from '@/fragments/BatchBrewfatherRefreshFragment.vue'
import type {
  BeerXmlImport,
  BrewersFriendBatchFields,
  RefreshableFields,
  YeastSource
} from '@brewgraph/core'
import type { StoredBrewfatherBatch } from '@/modules/brewfatherStore'

interface Props {
  disabled?: boolean
  saving?: boolean
  hasChanges?: boolean
  batchName?: string
  isNew?: boolean
  isArchived?: boolean
  canFermentationControl?: boolean
  fermentationControlDisabled?: boolean
  batchId?: string | number
  brewfatherBatchId?: string
  /** The batch's own values for the fields a Brewfather refresh may fill. */
  refreshCurrent?: Partial<RefreshableFields>
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false,
  saving: false,
  hasChanges: false,
  batchName: '',
  isNew: false,
  isArchived: false,
  canFermentationControl: false,
  fermentationControlDisabled: false,
  batchId: '',
  brewfatherBatchId: '',
  refreshCurrent: () => ({})
})

const NEW_REASON = 'Save the batch first'

// Why Refresh from Brewfather cannot be used right now; empty when it can.
const refreshReason = computed(() => {
  if (props.isNew) return NEW_REASON
  if (props.isArchived) return 'The batch is archived'
  if (!props.brewfatherBatchId) return 'The batch is not linked to Brewfather'
  return ''
})

// Why Fermentation Control cannot be opened right now; empty when it can.
const fermentationControlReason = computed(() => {
  if (props.isNew) return NEW_REASON
  if (!props.canFermentationControl) return 'Needs a chamber device and fermentation steps'
  if (props.fermentationControlDisabled) return 'Save or discard your changes first'
  return ''
})

const hints = computed(() =>
  [
    refreshReason.value && `Refresh from Brewfather: ${refreshReason.value}`,
    fermentationControlReason.value && `Fermentation Control: ${fermentationControlReason.value}`
  ].filter(Boolean)
)

defineEmits<{
  archive: []
  unarchive: []
  imported: [batch: BeerXmlImport]
  linked: [batch: StoredBrewfatherBatch]
  cleared: []
  'brewers-friend-imported': [fields: BrewersFriendBatchFields]
  refreshed: [result: { fields: Partial<RefreshableFields>; batch: unknown; yeastSource: YeastSource }]
}>()
</script>

<style scoped>
.batch-editor-actions {
  margin-top: 24px;
}

.batch-editor-actions__secondary {
  border-top: 1px solid var(--border);
  padding-top: 12px;
}

.batch-editor-actions__title {
  margin: 0 0 8px;
  font-size: 0.75rem;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.batch-editor-section-divider {
  padding-top: 4px;
  padding-bottom: 4px;
}
</style>
