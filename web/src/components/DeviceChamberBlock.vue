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
  <section id="chamber-control" class="device-chamber-block q-mt-sm" data-test="chamber-block">
    <p class="text-subtitle1">Chamber control</p>
    <template v-if="batch">
      <p v-if="batch.chamberControlActive" class="q-mb-xs" data-test="chamber-active">
        <ChamberStatusLine :status="batch.chamberStatus" :steps="steps" />
        &mdash;
        <router-link :to="{ name: 'batch', params: { id: batch.id } }" data-test="chamber-batch-link">
          {{ batch.name }}
        </router-link>
      </p>
      <p v-else class="q-mb-xs" data-test="chamber-off">
        Chamber control is off for {{ batch.name }}. Activate it on the batch page.
        <router-link :to="{ name: 'batch', params: { id: batch.id } }" data-test="chamber-batch-link">
          Open batch
        </router-link>
      </p>
    </template>
    <p v-else class="q-mb-xs" data-test="chamber-no-batch">
      This controller is not linked to a batch. Link it on a batch (Devices, chamber controller) to
      control the temperature.
    </p>
    <p class="text-grey-7 text-caption">
      The controller gets the target of the current step of its batch's schedule on each check-in.
      Steps with no device are controlled by the batch's chamber controller.
    </p>
  </section>
</template>

<script setup lang="ts">
import ChamberStatusLine from '@/components/ChamberStatusLine.vue'
import type { Batch } from '@/modules/classes'
import type { PiniaModel } from '@/modules/piniaModel'
import type { ChamberStep } from '@/modules/classes/Batch'

withDefaults(defineProps<{ batch?: PiniaModel<Batch> | null; steps?: ChamberStep[] }>(), {
  batch: null,
  steps: () => []
})
</script>
