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
  <dialog id="spinner" class="loading">
    <div class="app-page text-center q-py-md">
      <div v-if="!loadingError">
        <div class="app-spinner q-mb-md" role="status" style="width: 3rem; height: 3rem">
          <span class="sr-only">Loading...</span>
        </div>
        <p class="q-mb-sm text-weight-medium">{{ loadingStep }}</p>
        <div class="app-progress" style="height: 6px">
          <div
            class="app-progress__bar"
            role="progressbar"
            :style="{ width: (loadingStepIndex / loadingTotalSteps) * 100 + '%' }"
          ></div>
        </div>
        <p class="text-grey-7 q-mt-xs" style="font-size: 0.75rem">
          Step {{ loadingStepIndex }} of {{ loadingTotalSteps }}
        </p>
      </div>
      <div v-else>
        <q-icon name="warning" class="text-negative" size="2.5rem" />
        <p class="text-weight-bold text-negative q-mt-sm q-mb-xs">Startup failed</p>
        <div class="text-left q-mb-md" style="font-size: 0.85rem" data-testid="startup-diagnosis">
          <p class="q-mb-xs">Failed step: {{ failedStep }}</p>
          <template v-if="diagnosis">
            <p class="text-weight-medium q-mb-xs">{{ diagnosis.title }}</p>
            <p class="q-mb-xs">{{ diagnosis.detail }}</p>
            <p class="q-mb-xs">{{ diagnosis.next }}</p>
            <p v-if="diagnosis.hint" class="q-mb-xs">
              <code>{{ diagnosis.hint }}</code>
            </p>
          </template>
          <p v-else class="q-mb-xs">Checking what went wrong…</p>
          <p class="q-mb-xs">API address: {{ global.apiURL }}</p>
          <p class="q-mb-none">Fix the cause, then reload the page.</p>
        </div>
        <app-button variant="outline-primary" dense :disabled="checking" @click="checkAgain()">
          Check again
        </app-button>
        <app-button variant="outline-secondary" dense @click="hideSpinner()">Dismiss</app-button>
      </div>
    </div>
  </dialog>

  <div v-if="!global.initialized" class="app-page text-center">
    <AppMessage
      message="Initializing BrewGraph interface"
      class="text-h5"
      :dismissable="false"
      alert="info"
    ></AppMessage>
  </div>

  <AppMenuBar v-if="showChrome" :disabled="global.disabled" brand="BrewGraph" />

  <div v-if="showChrome" class="app-page">
    <div><p></p></div>
    <AppMessage v-if="global.isError" :close="close" :dismissable="true" :message="global.messageError" alert="danger" />
    <AppMessage v-if="global.isWarning" :close="close" :dismissable="true" :message="global.messageWarning" alert="warning" />
    <AppMessage v-if="global.isSuccess" :close="close" :dismissable="true" :message="global.messageSuccess" alert="success" />
    <AppMessage v-if="global.isInfo" :close="close" :dismissable="true" :message="global.messageInfo" alert="info" />
  </div>

  <router-view v-if="global.initialized" />
  <AppFooter v-if="showChrome" :text="'(c) 2024-2026 Magnus Persson, ui version ' + global.uiVersion + ' (' + global.uiBuild + ')'" />
</template>

<script setup lang="ts">
import AppMenuBar from '@/components/AppMenuBar.vue'
import AppFooter from '@/components/AppFooter.vue'
import { onMounted, onUnmounted, watch, ref, computed } from 'vue'
import {
  global,
  preferences,
  config,
  batchStore,
  deviceStore,
  tapStore,
  vesselStore,
  yeastStrainStore,
  saveConfigState
} from '@/modules/pinia'
import { logDebug } from '@/ui'
import { useEventStream } from '@/modules/useEventStream'
import { diagnose } from '@/modules/startupProbes'
import type { Classification } from '@/modules/failureClassification'

const eventStream = useEventStream()
const loadingStep = ref('Starting up…')
const loadingStepIndex = ref(0)
const loadingTotalSteps = 5
const loadingError = ref(false)
const failedStep = ref('')
const diagnosis = ref<Classification | null>(null)
const checking = ref(false)
let failedIndex = 0

const showChrome = computed(() => global.initialized)

const disabled = computed(() => global.disabled)

const close = (alert) => {
  logDebug('App.close()', alert)

  if (alert == 'danger') global.messageError = ''
  else if (alert == 'warning') global.messageWarning = ''
  else if (alert == 'success') global.messageSuccess = ''
  else if (alert == 'info') global.messageInfo = ''
}

watch(disabled, () => {
  logDebug('App.watch(disabled)')

  if (global.disabled) document.body.style.cursor = 'wait'
  else document.body.style.cursor = 'default'
})

function connect() {
  eventStream.connect()
}

onUnmounted(() => {
  eventStream.disconnect()
})

onMounted(async () => {
  logDebug('App.onMounted()')

  logDebug(
    'App.onMounted()',
    preferences.batchListFilterDevice,
    preferences.batchListFilterActive,
    preferences.batchListFilterData,
    preferences.deviceListFilterDeviceType,
    preferences.showChamberTemps,
    preferences.showKegmonTaps
  )

  // Load from API's
  if (!global.initialized) {
    logDebug('App.onMounted()', 'Initializing')
    showSpinner()
    await runStartup(0)
  } else {
    connect()
  }
})

const startupSteps = [
  {
    label: 'Loading configuration…',
    run: async () => {
      const ok = await config.load()
      if (ok) saveConfigState()
      return ok
    }
  },
  { label: 'Loading devices…', run: () => deviceStore.getDeviceList() },
  { label: 'Loading batches…', run: () => batchStore.getBatchList() },
  { label: 'Loading taps…', run: () => tapStore.getTapList() },
  { label: 'Loading vessels…', run: () => vesselStore.getVesselList() },
  { label: 'Loading yeast strains…', run: () => yeastStrainStore.load() }
]

// Run the startup steps from `from`; on a failure stop, name the step and diagnose it.
async function runStartup(from) {
  for (let i = from; i < startupSteps.length; i++) {
    const step = startupSteps[i]
    loadingStep.value = step.label
    loadingStepIndex.value = i + 1
    global.lastFailure = null
    const ok = await step.run()
    logDebug('App.onMounted()', step.label, ok)
    if (!ok) {
      failedIndex = i
      failedStep.value = step.label.replace('…', '')
      loadingError.value = true
      diagnosis.value = await diagnose()
      return
    }
  }

  loadingError.value = false
  global.initialized = true
  hideSpinner()
  connect()
}

// Re-probe the web server and the API, then run the failed step (and the rest) again.
async function checkAgain() {
  checking.value = true
  try {
    diagnosis.value = null
    // A failing step diagnoses itself once, after the step ran again.
    await runStartup(failedIndex)
  } finally {
    checking.value = false
  }
}

function showSpinner() {
  logDebug('App.showSpinner()')
  document.querySelector<HTMLDialogElement>('#spinner')?.showModal()
}

function hideSpinner() {
  logDebug('App.hideSpinner()')
  document.querySelector<HTMLDialogElement>('#spinner')?.close()
}
</script>

<style>
.loading {
  position: fixed;
  width: 480px;
  max-width: 94vw;
  box-sizing: border-box;
  padding: 20px;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  border: 0;
  border-radius: 8px;
}

dialog::backdrop {
  background-color: black;
  opacity: 60%;
}
</style>
