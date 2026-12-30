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
  <div class="app-page app-page--form">
    <AppPageHeader title="Vessel" />

    <template v-if="vessel != null">
      <form
        @submit.prevent="save"
        class="app-validation"
        :class="{ 'was-validated': showValidation }"
        novalidate
      >
        <div class="row q-col-gutter-sm">
          <div class="col-md-6">
            <AppTextInput
              v-model="vessel.name"
              label="Name"
              help=""
              :disabled="global.disabled"
              required
            />
          </div>
          <div class="col-md-6">
            <AppSelect
              v-model="vessel.batchId"
              :options="batchOptions"
              label="Batch"
              help=""
              :disabled="global.disabled || !isNew()"
            />
          </div>
          <div class="col-md-2">
            <AppInputNumber
              v-model="vessel.vesselNumber"
              width="8"
              label="Vessel #"
              min="1"
              max="9999"
              step="1"
              help=""
              :disabled="global.disabled"
            />
          </div>
          <div class="col-md-4">
            <AppSelect
              v-model="vessel.vesselType"
              :options="[
                { label: 'Keg', value: 'keg' },
                { label: 'Bottle', value: 'bottles' }
              ]"
              label="Type"
              help=""
              :disabled="global.disabled || !isNew()"
            />
          </div>
          <div class="col-md-4">
            <AppSelect
              v-model="vessel.status"
              :options="vesselStatusOptions"
              label="Status"
              help=""
              :disabled="global.disabled"
            />
          </div>
          <div class="col-md-4">
            <AppInputDate
              v-model="vessel.fillDate"
              label="Fill date"
              :disabled="global.disabled"
            />
          </div>
          <div class="col-md-4">
            <AppInputNumber
              v-model="totalVolumeDisplay"
              width="5"
              label="Total volume"
              :unit="volumeUnit"
              min="0"
              :max="volumeMaxL(200)"
              :step="volumeStep"
              help=""
              :disabled="global.disabled"
            />
          </div>
          <div class="col-md-4">
            <AppInputNumber
              v-model="volumeRemainingDisplay"
              width="5"
              label="Volume remaining"
              :unit="volumeUnit"
              :max="volumeMaxL(200)"
              :step="volumeStep"
              help=""
              :disabled="global.disabled"
            />
          </div>
          <div class="col-md-4">
            <AppTextInput
              v-model="vessel.location"
              label="Location"
              help=""
              :disabled="global.disabled"
            />
          </div>

          <template v-if="vessel.vesselType === VESSEL_TYPE_BOTTLE">
            <div class="col-md-4">
              <AppInputNumber
                v-model="bottleVolumeDisplay"
                width="5"
                label="Bottle size"
                :unit="volumeUnit"
                min="0"
                :max="volumeMaxL(3)"
                :step="volumeStep"
                help=""
                :disabled="global.disabled"
              />
            </div>
            <div class="col-md-4">
              <AppInputNumber
                v-model="vessel.bottleCount"
                width="5"
                label="Bottle count"
                unit=""
                min="0"
                max="1000"
                step="1"
                help=""
                :disabled="global.disabled"
              />
            </div>
            <div class="col-md-4">
              <AppInputNumber
                v-model="vessel.bottlesRemaining"
                width="5"
                label="Bottles remaining"
                unit=""
                min="0"
                max="1000"
                step="1"
                help=""
                :disabled="global.disabled"
              />
            </div>
          </template>

          <div class="col-md-12" data-testid="vessel-beer-section">
            <p class="text-subtitle2 q-mb-none">Beer information</p>
            <p v-if="batchLinked" class="text-caption text-grey-7" data-testid="vessel-beer-source">
              Beer information comes from batch {{ linkedBatchName }}.
            </p>
          </div>
          <div class="col-md-6">
            <AppTextInput
              v-model="vessel.beerName"
              label="Beer name"
              maxlength="60"
              :help="beerFieldsReason"
              :disabled="global.disabled || batchLinked"
              data-testid="vessel-beer-name"
            />
          </div>
          <div class="col-md-6">
            <AppTextInput
              v-model="vessel.beerStyle"
              label="Style"
              maxlength="60"
              :help="beerFieldsReason"
              :disabled="global.disabled || batchLinked"
              data-testid="vessel-beer-style"
            />
          </div>
          <div class="col-md-4">
            <AppInputNumber
              v-model="vessel.beerAbv"
              width="5"
              label="ABV"
              unit="%"
              min="0"
              max="100"
              step="0.1"
              :help="beerFieldsReason"
              :disabled="global.disabled || batchLinked"
              data-testid="vessel-beer-abv"
            />
          </div>
          <div class="col-md-4">
            <AppInputNumber
              v-model="vessel.beerIbu"
              width="5"
              label="IBU"
              unit=""
              min="0"
              max="1000"
              step="1"
              :help="beerFieldsReason"
              :disabled="global.disabled || batchLinked"
              data-testid="vessel-beer-ibu"
            />
          </div>
          <div class="col-md-4">
            <AppInputNumber
              v-model="vessel.beerEbc"
              width="5"
              label="EBC"
              unit=""
              min="0"
              max="1000"
              step="1"
              :help="beerFieldsReason"
              :disabled="global.disabled || batchLinked"
              data-testid="vessel-beer-ebc"
            />
          </div>

          <div class="col-md-12">
            <AppTextInput v-model="vessel.notes" label="Notes" help="" :disabled="global.disabled" />
          </div>
        </div>

        <!-- Pour recording — only for existing kegs currently on tap -->
        <template v-if="!isNew() && vessel.vesselType === VESSEL_TYPE_KEG && vessel.isOnTap">
          <div class="row q-col-gutter-sm q-mt-sm">
            <div class="col-md-12"><hr /></div>
            <div class="col-md-12"><p class="text-subtitle2">Record Pour</p></div>
            <div class="col-md-4">
              <AppInputNumber
                v-model="pourDisplayAmount"
                width="5"
                label="Pour amount"
                :unit="pourUnit"
                min="0.1"
                :max="pourMax"
                :step="pourStep"
                help=""
                :disabled="global.disabled"
              />
            </div>
            <div class="col-md-12">
              <app-button
                type="button"
                variant="positive"
                :disabled="global.disabled || isRecordingPour"
                :aria-busy="isRecordingPour"
                @click="recordPour()"
              >
                <span
                  v-if="isRecordingPour"
                  class="app-spinner app-spinner--small"
                  role="status"
                  aria-hidden="true"
                ></span>
                Record Pour
              </app-button>
            </div>
          </div>
        </template>

        <template v-if="!isNew() && vessel.vesselType === VESSEL_TYPE_BOTTLE && vessel.isOnTap">
          <div class="row q-col-gutter-sm q-mt-sm">
            <div class="col-md-12"><hr /></div>
            <div class="col-md-12"><p class="text-subtitle2">Record Pour</p></div>
            <div class="col-md-4">
              <AppInputNumber
                v-model="bottleConsumed"
                width="5"
                label="Bottles consumed"
                unit=""
                min="1"
                max="500"
                step="1"
                help=""
                :disabled="global.disabled"
              />
            </div>
            <div class="col-md-12">
              <app-button
                type="button"
                variant="positive"
                :disabled="global.disabled || isRecordingBottlePour"
                :aria-busy="isRecordingBottlePour"
                @click="recordBottlePour()"
              >
                <span
                  v-if="isRecordingBottlePour"
                  class="app-spinner app-spinner--small"
                  role="status"
                  aria-hidden="true"
                ></span>
                Record Pour
              </app-button>
            </div>
          </div>
        </template>

        <!-- Device Setup — pair a pressure/chamber device to this vessel, e.g. -->
        <!-- while it sits in cold storage with no active batch. -->
        <template v-if="!isNew()">
          <div class="row q-col-gutter-sm q-mt-sm">
            <div class="col-md-12"><hr /></div>
            <div class="col-md-12"><p class="text-subtitle2">Devices</p></div>
            <div class="col-md-6">
              <AppSelect
                v-model="selectedPressureDeviceId"
                label="Pressure Device"
                :options="pressureDeviceOptions"
                help=""
                :disabled="global.disabled"
              ></AppSelect>
              <div v-if="selectedPressureDevice" class="text-caption text-grey-7 q-mt-xs">
                <DeviceColorSwatch :color="selectedPressureDevice.deviceColor" class="q-mr-xs" />
                {{ selectedPressureDevice.deviceColor }}
              </div>
            </div>
            <div class="col-md-6">
              <AppSelect
                v-model="selectedChamberDeviceId"
                label="Chamber Device"
                :options="tempControlDeviceOptions"
                help=""
                :disabled="global.disabled"
              ></AppSelect>
              <div v-if="selectedChamberDevice" class="text-caption text-grey-7 q-mt-xs">
                <DeviceColorSwatch :color="selectedChamberDevice.deviceColor" class="q-mr-xs" />
                {{ selectedChamberDevice.deviceColor }}
              </div>
            </div>
          </div>
        </template>

        <!-- Ingest URL and token of the paired devices; collapsed until asked for. -->
        <div v-if="!isNew() && (selectedPressureDevice || selectedChamberDevice)" class="row q-col-gutter-sm q-mt-sm" data-testid="device-setup">
          <div class="col-md-12">
            <div class="app-legacy-card">
              <div
                class="app-legacy-card__header row justify-between items-center"
                style="cursor: pointer"
                data-testid="device-setup-toggle"
                @click="deviceSetupOpen = !deviceSetupOpen"
              >
                <span>Device Setup</span>
                <q-icon :name="deviceSetupOpen ? 'expand_less' : 'expand_more'" />
              </div>
              <div v-if="deviceSetupOpen" class="app-legacy-card__body row q-col-gutter-sm">
                <div v-if="selectedPressureDevice" class="col-md-6">
                  <DeviceSetupFragment
                    :key="selectedPressureDevice.id"
                    :device-type="selectedPressureDevice.deviceType"
                    :token="selectedPressureDevice.token"
                    :has-readings="!!selectedPressureDevice.lastSeenAt"
                  />
                </div>
                <div v-if="selectedChamberDevice" class="col-md-6">
                  <DeviceSetupFragment
                    :key="selectedChamberDevice.id"
                    :device-type="selectedChamberDevice.deviceType"
                    :token="selectedChamberDevice.token"
                    :has-readings="!!selectedChamberDevice.lastSeenAt"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="row q-col-gutter-sm q-mt-sm">
          <div class="col-md-12"><hr /></div>
          <div class="col-md-12 app-button-row">
            <app-button
              type="submit"
              variant="primary" class="app-width-2"
              :disabled="global.disabled || isSaving || !vesselChanged() || !vessel.name"
              :aria-busy="isSaving"
            >
              <span
                v-if="isSaving"
                class="app-spinner app-spinner--small"
                role="status"
                aria-hidden="true"
              ></span>
              <q-icon name="save" /> Save</app-button>
            <router-link :to="{ name: 'vessel-list' }">
              <app-button type="button" variant="secondary" class="app-width-2">
                <q-icon name="cancel" /> Cancel
              </app-button>
            </router-link>
            <EmptyVesselButton
              :vessel="vessel"
              :unsaved="isNew()"
              :disabled="global.disabled"
              @emptied="onEmptied"
            />
          </div>
        </div>
      </form>
    </template>

    <template v-else>
      <div class="row q-col-gutter-sm">
        <div class="col-md-12">
          <p class="text-subtitle1">Loading...</p>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { global, vesselStore, batchStore, deviceStore, pourStore } from '@/modules/pinia'
import { storeToRefs } from 'pinia'
import { logDebug } from '@/ui'
import router from '@/modules/router'
import {
  StorageVessel,
  vesselStatusOptions,
  VESSEL_TYPE_KEG,
  VESSEL_TYPE_BOTTLE
} from '@/modules/classes'
import type { StoredVessel } from '@/modules/vesselStore'
import AppPageHeader from '@/components/AppPageHeader.vue'
import EmptyVesselButton from '@/components/EmptyVesselButton.vue'
import DeviceColorSwatch from '@/components/DeviceColorSwatch.vue'
import DeviceSetupFragment from '@/fragments/DeviceSetupFragment.vue'
import { useDeviceOptions } from '@/modules/useDeviceOptions'
import {
  useVolumeConversion,
  usePourVolumeConversion,
  volumeMaxL
} from '@/modules/useUnitConversion'

const vessel = ref<StoredVessel | null>(null)
const vesselSaved = ref<StoredVessel | null>(null)
const showValidation = ref(false)
const isSaving = ref(false)
const isRecordingPour = ref(false)
const isRecordingBottlePour = ref(false)
const pourAmount = ref(0.5)
const bottleConsumed = ref(1)
const route = useRoute()
const { updatedVesselData } = storeToRefs(global)

const { pressureDeviceOptions, tempControlDeviceOptions, updateDeviceOptions } = useDeviceOptions()
const selectedPressureDeviceId = ref<string | null>(null)
const selectedChamberDeviceId = ref<string | null>(null)
const savedPressureDeviceId = ref<string | null>(null)
const savedChamberDeviceId = ref<string | null>(null)
const deviceSetupOpen = ref(false)
const selectedPressureDevice = computed(() =>
  deviceStore.devices.find((device) => device.id === selectedPressureDeviceId.value) ?? null
)
const selectedChamberDevice = computed(() =>
  deviceStore.devices.find((device) => device.id === selectedChamberDeviceId.value) ?? null
)

function loadDeviceAssignments(vesselId: string) {
  const pressureDev = deviceStore.devices.find(
    (d) => d.vesselId === vesselId && d.deviceType === 'pressuremon'
  )
  const chamberDev = deviceStore.devices.find(
    (d) => d.vesselId === vesselId && d.deviceType === 'chamber_controller'
  )
  selectedPressureDeviceId.value = pressureDev?.id ?? null
  selectedChamberDeviceId.value = chamberDev?.id ?? null
  savedPressureDeviceId.value = selectedPressureDeviceId.value
  savedChamberDeviceId.value = selectedChamberDeviceId.value
}

// Every device that stops serving a vessel because of the pending selection: the previous
// holder of a role on this vessel, and the earlier vessel of a device that is moved here.
function pendingReleases(vesselId: string | null) {
  const releases: string[] = []
  const roles = [
    { newId: selectedPressureDeviceId.value, oldId: savedPressureDeviceId.value },
    { newId: selectedChamberDeviceId.value, oldId: savedChamberDeviceId.value }
  ]
  for (const { newId, oldId } of roles) {
    if (newId === oldId) continue
    const oldDev = oldId ? deviceStore.devices.find((d) => d.id === oldId) : undefined
    if (oldDev) releases.push(`${oldDev.name || oldDev.chipId || 'The device'} will no longer report for this vessel.`)
    const newDev = newId ? deviceStore.devices.find((d) => d.id === newId) : undefined
    if (newDev?.vesselId && newDev.vesselId !== vesselId) {
      const from = vesselStore.vesselList.find((v) => v.id === newDev.vesselId)?.name ?? 'another vessel'
      releases.push(`${newDev.name || newDev.chipId || 'The device'} will be released from ${from}.`)
    }
  }
  return releases
}

function confirmReleases(vesselId: string | null) {
  return pendingReleases(vesselId).every((message) => window.confirm(message + ' Continue?'))
}

async function syncDeviceAssignments(vesselId: string) {
  const roles = [
    { newId: selectedPressureDeviceId.value, oldId: savedPressureDeviceId.value },
    { newId: selectedChamberDeviceId.value, oldId: savedChamberDeviceId.value }
  ]
  for (const { newId, oldId } of roles) {
    if (newId === oldId) continue
    if (oldId) {
      const oldDev = deviceStore.devices.find((d) => d.id === oldId)
      if (oldDev) {
        oldDev.vesselId = null
        await deviceStore.updateDevice(oldDev)
      }
    }
    if (newId) {
      const newDev = deviceStore.devices.find((d) => d.id === newId)
      if (newDev) {
        newDev.vesselId = vesselId
        await deviceStore.updateDevice(newDev)
      }
    }
  }
  savedPressureDeviceId.value = selectedPressureDeviceId.value
  savedChamberDeviceId.value = selectedChamberDeviceId.value
}

watch(updatedVesselData, () => {
  const currentId = vessel.value?.id
  if (!currentId || isNew()) return
  const updated = vesselStore.vesselList.find((v) => v.id === currentId)
  if (updated) vessel.value = updated
})

const {
  displayValue: totalVolumeDisplay,
  unit: volumeUnit,
  step: volumeStep
} = useVolumeConversion(vessel, 'totalVolume')
const { displayValue: volumeRemainingDisplay } = useVolumeConversion(vessel, 'volumeRemaining')
const { displayValue: bottleVolumeDisplay } = useVolumeConversion(vessel, 'bottleVolume')
const {
  displayValue: pourDisplayAmount,
  unit: pourUnit,
  step: pourStep,
  max: pourMax
} = usePourVolumeConversion(pourAmount)

const batchOptions = computed(() => {
  const opts: { label: string; value: string }[] = [{ label: '— no batch (empty vessel) —', value: '' }]
  // Archived batches are read-only server-side (StorageVesselService rejects linking a
  // new vessel to one, 409), so offering them here would be a dead-end selection.
  batchStore.batchList
    .filter((b) => b.status !== 'archived')
    .forEach((b) => {
      opts.push({ label: b.name, value: b.id })
    })
  return opts
})

const batchLinked = computed(() => !!vessel.value?.batchId)
const linkedBatchName = computed(
  () =>
    batchStore.batchList.find((b) => b.id === vessel.value?.batchId)?.name ||
    vessel.value?.batchName ||
    'the linked batch'
)
const beerFieldsReason = computed(() => (batchLinked.value ? 'Linked to a batch' : ''))

// A clean vessel holds no beer and loses its own beer information on the server, so entering
// a beer name makes it a filled one.
watch(
  () => vessel.value?.beerName,
  (beerName) => {
    if (beerName && vessel.value?.status === 'clean') vessel.value.status = 'filled'
  }
)

watch(
  () => vessel.value?.batchId,
  (newBatchId) => {
    if (!vessel.value) return
    // A new vessel is `clean` (empty) until it holds a batch; follow the batch choice unless the
    // user has already picked another status.
    if (isNew()) {
      if (newBatchId && vessel.value.status === 'clean') vessel.value.status = 'filled'
      else if (!newBatchId && vessel.value.status === 'filled' && !vessel.value.beerName)
        vessel.value.status = 'clean'
    }
    if (!newBatchId) return
    if (!vessel.value.name) {
      const batch = batchStore.batchList.find((b) => b.id === newBatchId)
      if (batch) vessel.value.name = batch.name
    }
  }
)

function vesselChanged() {
  if (vessel.value == null || vesselSaved.value == null) {
    global.vesselChanged = false
    return false
  }
  const assignmentsChanged =
    selectedPressureDeviceId.value !== savedPressureDeviceId.value ||
    selectedChamberDeviceId.value !== savedChamberDeviceId.value
  global.vesselChanged = assignmentsChanged || !StorageVessel.compare(vessel.value, vesselSaved.value)
  return global.vesselChanged
}

function isNew() {
  return route.params.id === 'new'
}

function getVesselIdFromRoute() {
  const raw = route.params.id
  if (raw == null) return null
  const id = String(raw).trim()
  if (!id || id === 'undefined' || id === 'null' || id === 'new') return null
  return id
}

onMounted(async () => {
  logDebug('VesselView.onMounted()')
  showValidation.value = true
  updateDeviceOptions()
  await batchStore.getBatchList()

  if (isNew()) {
    const today = new Date().toISOString().split('T')[0]
    const queryBatchId = Array.isArray(route.query.batchId)
      ? route.query.batchId[0]
      : route.query.batchId
    const defaultBatch = batchStore.batchList.find((b) => b.id === queryBatchId)
    vessel.value = new StorageVessel({
      batchId: queryBatchId || '',
      name: defaultBatch?.name ?? '',
      vesselType: 'keg',
      fillDate: today,
      status: queryBatchId ? 'filled' : 'clean',
      totalVolume: 19.0,
      volumeRemaining: 19.0
    })
    // Treat the defaults shown on first render as the baseline. The old empty
    // baseline made a new vessel look edited before the user touched anything.
    vesselSaved.value = StorageVessel.fromJson(vessel.value.toJson())
  } else {
    const vesselId = getVesselIdFromRoute()
    if (!vesselId) {
      global.messageError = 'Invalid vessel id'
      vessel.value = new StorageVessel({})
      return
    }

    const fromStore = vesselStore.vesselList.find((v) => v.id === vesselId)
    const result = fromStore ?? (await vesselStore.getVessel(vesselId))
    if (result) {
      vessel.value = result
      vesselSaved.value = StorageVessel.fromJson(result.toJson())
      loadDeviceAssignments(result.id)
    } else {
      global.messageError = 'Failed to load vessel'
    }
  }
})

const save = async () => {
  logDebug('VesselView.save()')
  if (!vessel.value) return
  if (!confirmReleases(isNew() ? null : vessel.value.id)) return
  global.clearMessages()

  isSaving.value = true
  try {
    if (isNew()) {
      const result = await vesselStore.addVessel(vessel.value)
      if (result) {
        vessel.value = result
        await syncDeviceAssignments(vessel.value.id)
        vesselSaved.value = StorageVessel.fromJson(vessel.value.toJson())
        global.vesselChanged = false
        router.push({ name: 'vessel', params: { id: vessel.value.id } })
      } else {
        global.messageError = 'Failed to add vessel'
      }
    } else {
      const result = await vesselStore.updateVessel(vessel.value)
      if (result) {
        vessel.value = result
        await syncDeviceAssignments(vessel.value.id)
        vesselSaved.value = StorageVessel.fromJson(vessel.value.toJson())
        global.vesselChanged = false
        global.messageSuccess = 'Vessel saved'
      } else {
        global.messageError = 'Failed to save vessel'
      }
    }
  } finally {
    isSaving.value = false
  }
}

function onEmptied(result: StoredVessel) {
  vessel.value = result
  vesselSaved.value = StorageVessel.fromJson(result.toJson())
  global.messageSuccess = 'Vessel emptied'
}

async function recordPour() {
  logDebug('VesselView.recordPour()', vessel.value?.id, pourAmount.value)
  isRecordingPour.value = true
  try {
    if (!vessel.value) return
    const result = await pourStore.recordPour(vessel.value.id, pourAmount.value)
    if (result) {
      global.messageSuccess = 'Pour recorded'
    } else {
      global.messageError = 'Failed to record pour'
    }
  } finally {
    isRecordingPour.value = false
  }
}

async function recordBottlePour() {
  logDebug('VesselView.recordBottlePour()', vessel.value?.id, bottleConsumed.value)
  isRecordingBottlePour.value = true
  try {
    if (!vessel.value) return
    const result = await pourStore.recordBottlePour(vessel.value.id, bottleConsumed.value)
    if (result) {
      global.messageSuccess = 'Pour recorded'
    } else {
      global.messageError = 'Failed to record pour'
    }
  } finally {
    isRecordingBottlePour.value = false
  }
}

defineExpose({
  vessel,
  selectedPressureDeviceId,
  selectedChamberDeviceId,
  loadDeviceAssignments,
  deviceSetupOpen,
  pendingReleases,
  syncDeviceAssignments,
  isNew,
  isSaving,
  save
})
</script>
