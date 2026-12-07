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
  The one row-action control of every list screen: a compact filled icon button using the shared
  `AppButton` variant and density props, with a tooltip and an aria-label that both carry `label`.
  `kind` picks the colour by meaning and is the same on every screen: primary
  edits, negative deletes, positive opens gravity data, warning pressure data, info temperature
  data, and anything else (links, logs, exports, overflow) is secondary. Extra attributes (`to`,
  `disable`, `data-testid`, click handlers) fall through to the button, so a link row action is
  `to="..."`; a default slot takes a `q-menu` for an overflow trigger.
-->
<template>
  <app-button
    v-bind="$attrs"
    :variant="kind"
    dense
    class="app-row-action"
    :disable="locked"
    :aria-label="described"
    :title="reason || undefined"
  >
    <q-icon :name="icon" />
    <q-tooltip>{{ described }}</q-tooltip>
    <slot />
  </app-button>
</template>

<script setup lang="ts">
import { computed, useAttrs } from 'vue'

export type RowActionKind = 'primary' | 'negative' | 'positive' | 'warning' | 'info' | 'secondary'

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{ icon: string; label: string; kind?: RowActionKind; reason?: string }>(),
  { kind: 'secondary', reason: '' }
)
const attrs = useAttrs()

// An action that cannot be used right now stays in place, disabled, and says why.
const locked = computed(
  () => Boolean(props.reason) || (attrs.disable !== undefined && attrs.disable !== false)
)
const described = computed(() => (props.reason ? `${props.label}: ${props.reason}` : props.label))
</script>
