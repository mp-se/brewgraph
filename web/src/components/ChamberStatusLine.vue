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
  <span data-test="chamber-status-text">{{ text }}</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getFormattedTemperature } from '@/modules/utils'
import type { ChamberStatus, ChamberStep } from '@/modules/classes/Batch'

// The one wording of the chamber control status line, shared by the batch's fermentation
// control page and the chamber controller's device page. Everything comes from the batch's
// chamberStatus, which the server resolves with the function the controller's poll uses;
// the steps only supply the display name and length of the step the status already names.
const props = withDefaults(
  defineProps<{ status?: ChamberStatus | null; steps?: ChamberStep[] }>(),
  { status: null, steps: () => [] }
)

const NO_TARGET_REASONS: Record<string, string> = {
  no_chamber_controller: 'no chamber controller is selected on the batch',
  not_accepting_ingest: 'the batch does not accept readings',
  no_step_today: 'no step covers today'
}

const text = computed(() => {
  const status = props.status
  const prefix = 'Chamber control: ON — '
  if (!status) return prefix + 'waiting for the status'
  if (status.reason !== 'controlling') {
    return (
      prefix +
      'the controller gets no target (mode R): ' +
      (NO_TARGET_REASONS[status.reason] ?? status.reason)
    )
  }
  const step = props.steps.find((s) => s.id === status.stepId)
  const name = step?.name ? ` (${step.name})` : ''
  const days = step?.days ? ` of ${step.days}` : ''
  const mode = status.mode === 'B' ? 'Beer' : 'Chamber'
  return (
    `${prefix}Step ${status.stepNumber} of ${status.stepCount}${name}, ` +
    `day ${status.dayOfStep}${days}, target ${getFormattedTemperature(status.targetTemperature)}, mode ${mode}`
  )
})
</script>
