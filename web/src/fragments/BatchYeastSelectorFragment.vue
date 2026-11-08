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
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { global, yeastStrainStore } from '@/modules/pinia'
import AppAutocomplete from '@/ui/AppAutocomplete.vue'

const yeast = defineModel('yeast', { type: String, default: '' })
const yeastProductId = defineModel('yeastProductId', { type: String, default: '' })

// A batch can carry a yeast that is not in the library (Brewfather sync, BeerXML import);
// it is shown by name until the user picks a library strain.
const selected = computed(() => (yeast.value || yeastProductId.value
  ? { productId: yeastProductId.value, name: yeast.value }
  : null))

const searchStrains = (query) => yeastStrainStore.search(query)

function onSelect(strain) {
  yeast.value = strain?.name ?? ''
  yeastProductId.value = strain?.productId ?? ''
}
</script>
