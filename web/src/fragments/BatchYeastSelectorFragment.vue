<!--
  Copyright (c) 2024-2026 Magnus Persson
  SPDX-License-Identifier: GPL-3.0-only
  BrewGraph — https://github.com/mp-se/brewgraph

  This file is part of BrewGraph. For open source use it is licensed under
  the GNU General Public License v3.0. For commercial use without source
  disclosure, a separate Commercial License is required.
  See LICENSE for details.
-->

<template>
  <div>
    <AppAutocomplete
      :model-value="selected"
      label="Yeast"
      test-id="yeast-autocomplete"
      value-key="productId"
      label-key="name"
      :search="searchStrains"
      :disabled="global.disabled"
      empty-text="No strains found"
      clearable
      @update:model-value="onSelect"
    >
      <template #option="{ option }">
        <span><strong>{{ option.productId }}</strong> {{ option.name }}
          <small class="text-grey-7 q-ml-xs">{{ option.laboratory }}</small></span>
      </template>
    </AppAutocomplete>
    <div v-if="yeastProductId" class="app-field-help text-grey-7">ID: {{ yeastProductId }}</div>
    <div v-else-if="yeast" class="app-field-help text-grey-7" data-testid="yeast-unlinked">
      Not linked to the yeast library
      <template v-if="suggestions.length">
        — link to:
        <app-button
          v-for="strain in suggestions"
          :key="strain.id"
          type="button"
          variant="outline-secondary"
          dense
          class="q-ml-xs"
          data-testid="yeast-suggestion"
          :disabled="global.disabled"
          @click="link(strain)"
        >{{ strain.name }} ({{ strain.laboratory }})</app-button>
      </template>
    </div>

    <div class="row q-col-gutter-sm q-mt-xs" data-testid="yeast-profile">
      <div class="col-6 col-md-2">
        <AppInputNumber
          v-model="attenuationMin"
          nullable
          label="Attenuation min"
          unit="%"
          min="0"
          max="100"
          step="1"
          :disabled="global.disabled"
        />
      </div>
      <div class="col-6 col-md-2">
        <AppInputNumber
          v-model="attenuationMax"
          nullable
          label="Attenuation max"
          unit="%"
          min="0"
          max="100"
          step="1"
          :disabled="global.disabled"
        />
      </div>
      <div class="col-6 col-md-2">
        <AppInputNumber
          v-model="tempMinDisplay"
          nullable
          label="Temperature min"
          :unit="tempUnit"
          :step="stepFor('temperature')"
          :disabled="global.disabled"
        />
      </div>
      <div class="col-6 col-md-2">
        <AppInputNumber
          v-model="tempMaxDisplay"
          nullable
          label="Temperature max"
          :unit="tempUnit"
          :step="stepFor('temperature')"
          :disabled="global.disabled"
        />
      </div>
      <div class="col-6 col-md-2">
        <AppSelect
          v-model="flocculationValue"
          label="Flocculation"
          :options="FLOCCULATION_OPTIONS"
          :disabled="global.disabled"
        />
      </div>
      <div class="col-6 col-md-2">
        <AppSelect
          v-model="typeValue"
          label="Type"
          :options="TYPE_OPTIONS"
          :disabled="global.disabled"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { batchStore, config, global, yeastStrainStore } from '@/modules/pinia'
import { stepFor } from '@/modules/useUnitConversion'
import { roundValue, tempToC, tempToF } from '@/modules/utils'
import {
  YEAST_FLOCCULATIONS,
  YEAST_TYPES,
  normalizeFlocculation,
  normalizeYeastType,
  searchStrains as searchLibrary,
  suggestStrains
} from '@brewgraph/core'
import AppAutocomplete from '@/ui/AppAutocomplete.vue'
import type { YeastStrain } from '@/modules/yeastStrainStore'

// A library strain, or the name and product identifier a batch already carries.
type StrainOption = Pick<YeastStrain, 'productId' | 'name'> & Partial<YeastStrain>

const yeast = defineModel('yeast', { type: String, default: '' })
const yeastProductId = defineModel('yeastProductId', { type: String, default: '' })
const attenuationMin = defineModel('yeastAttenuationMin', { type: Number, default: null })
const attenuationMax = defineModel('yeastAttenuationMax', { type: Number, default: null })
const tempMin = defineModel('yeastTempMin', { type: Number, default: null })
const tempMax = defineModel('yeastTempMax', { type: Number, default: null })
const flocculation = defineModel('yeastFlocculation', { type: String, default: null })
const yeastType = defineModel('yeastType', { type: String, default: null })

// What an import source named: its manufacturer filters the strain list, and its product
// identifier and name drive the suggestions. Without a source the yeast text is the name.
const props = defineProps({
  sourceManufacturer: { type: String, default: '' },
  sourceProductId: { type: String, default: '' },
  sourceName: { type: String, default: '' }
})

const FLOCCULATION_OPTIONS = [
  { value: '', label: '-' },
  ...YEAST_FLOCCULATIONS.map((value) => ({ value, label: value.replace('_', ' ') }))
]
const TYPE_OPTIONS = [{ value: '', label: '-' }, ...YEAST_TYPES.map((value) => ({ value, label: value }))]

// A batch can carry a yeast that is not in the library (Brewfather sync, BeerXML import);
// it is shown by name until the user picks a library strain.
const selected = computed<StrainOption | null>(() => (yeast.value || yeastProductId.value
  ? { productId: yeastProductId.value, name: yeast.value }
  : null))

function searchStrains(query: string) {
  return searchLibrary(yeastStrainStore.strains ?? [], query, {
    manufacturer: props.sourceManufacturer,
    suggestions: suggestions.value
  })
}

const suggestions = computed(() => {
  if (!yeast.value || yeastProductId.value) return []
  const ownBatches = (batchStore?.batchList ?? []).map((b) => ({
    yeast: b.yeast,
    yeastProductId: b.yeastProductId
  }))
  return suggestStrains(
    {
      manufacturer: props.sourceManufacturer,
      productId: props.sourceProductId,
      name: props.sourceName || yeast.value
    },
    yeastStrainStore.strains ?? [],
    ownBatches
  )
})

// A strain's values are copied into the batch; the brewer may then change them, and the
// batch does not follow later library updates.
function copyProfile(strain: StrainOption) {
  attenuationMin.value = strain.attenuationMin ?? null
  attenuationMax.value = strain.attenuationMax ?? null
  tempMin.value = strain.tempMinC ?? null
  tempMax.value = strain.tempMaxC ?? null
  flocculation.value = normalizeFlocculation(strain.flocculation)
  yeastType.value = normalizeYeastType(strain.type)
}

// Picking from the list adopts the library name; linking a suggestion keeps the brewer's text.
function onSelect(strain: StrainOption | null | undefined) {
  yeast.value = strain?.name ?? ''
  yeastProductId.value = strain?.productId ?? ''
  if (strain) copyProfile(strain)
}

function link(strain: StrainOption) {
  yeastProductId.value = strain.productId ?? ''
  copyProfile(strain)
}

const tempUnit = computed(() => (config.isTempC ? '°C' : '°F'))

function temperatureModel(source: { value: number | null }) {
  return computed({
    get() {
      if (source.value === null || source.value === undefined) return null
      return roundValue(config.isTempC ? source.value : tempToF(source.value), 1)
    },
    set(shown: number | '' | null | undefined) {
      source.value = shown === null || shown === '' || shown === undefined
        ? null
        : config.isTempC ? shown : tempToC(shown)
    }
  })
}
const tempMinDisplay = temperatureModel(tempMin)
const tempMaxDisplay = temperatureModel(tempMax)

const flocculationValue = computed({
  get: () => flocculation.value ?? '',
  set: (v) => { flocculation.value = v || null }
})
const typeValue = computed({
  get: () => yeastType.value ?? '',
  set: (v) => { yeastType.value = v || null }
})
</script>
