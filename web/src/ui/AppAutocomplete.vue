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
  <div class="app-form-field app-autocomplete">
    <label v-if="label" :for="inputId" class="app-field-label">{{ label }}</label>
    <QSelect
      :model-value="modelValue"
      :for="inputId"
      :options="visible"
      :option-value="optionValue"
      :option-label="optionLabel"
      :disable="disabled"
      :clearable="clearable"
      :aria-label="label"
      :data-testid="testId"
      use-input
      hide-selected
      fill-input
      outlined
      dense
      hide-bottom-space
      input-debounce="0"
      :virtual-scroll-slice-size="maxResults"
      :popup-content-class="'app-autocomplete__menu'"
      @filter="onFilter"
      @update:model-value="emit('update:modelValue', $event ?? null)"
    >
      <template #option="{ opt, itemProps }">
        <QItem v-bind="itemProps">
          <QItemSection>
            <slot name="option" :option="opt">{{ optionLabel(opt) }}</slot>
          </QItemSection>
        </QItem>
      </template>
      <template #no-option>
        <QItem>
          <QItemSection class="app-autocomplete__empty">{{ emptyText }}</QItemSection>
        </QItem>
      </template>
    </QSelect>
  </div>
</template>

<script setup lang="ts" generic="Option extends Record<string, unknown>">
import { computed, getCurrentInstance, ref } from 'vue'
import { QItem, QItemSection, QSelect } from 'quasar'

const props = withDefaults(defineProps<{
  modelValue: Option | null
  options?: Option[]
  search?: (query: string) => Option[]
  valueKey?: string
  labelKey?: string
  label?: string
  emptyText?: string
  disabled?: boolean
  clearable?: boolean
  testId?: string
  maxResults?: number
}>(), { options: () => [], valueKey: 'value', labelKey: 'label', emptyText: 'No results found', maxResults: 50 })
const emit = defineEmits<{ 'update:modelValue': [value: Option | null] }>()

const inputId = `app-autocomplete-${getCurrentInstance()?.uid ?? 0}`
const query = ref<string | null>(null)

const optionValue = (option: Option) => option[props.valueKey]
const optionLabel = (option: Option | null) => (option ? String(option[props.labelKey] ?? '') : '')

// The visible list is recomputed per keystroke and capped, so a list with hundreds of entries
// renders only the first matches.
const visible = computed<Option[]>(() => {
  if (query.value === null) return []
  const needle = query.value.trim().toLowerCase()
  const found = props.search
    ? props.search(query.value)
    : props.options.filter((o) => !needle || optionLabel(o).toLowerCase().includes(needle))
  return found.slice(0, props.maxResults)
})

function onFilter(value: string, update: (callback: () => void) => void) {
  update(() => { query.value = value })
}
</script>
