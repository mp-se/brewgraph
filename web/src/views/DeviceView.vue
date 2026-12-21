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
    <AppPageHeader title="Device" />
    <template v-if="device != null">
      <form
        @submit.prevent="save"
        class="app-validation legacy-device-form"
        :class="{ 'was-validated': showValidation }"
        novalidate
      >
        <div class="row q-col-gutter-md device-form-grid">
          <div class="col-md-6">
            <AppTextInput
              v-model="device.name"
              label="Name"
              width="11"
              help="Name of the device."
              :disabled="global.disabled"
              required
            >
            </AppTextInput>
          </div>
          <div class="col-md-6" v-show="!device.isIspindel">
            <AppTextInput
              v-model="device.chipId"
              label="Chip ID"
              width="10"
              maxlength="6"
              help="This is the 6 character hexadecimal ID that identifies the device"
              :disabled="global.disabled"
              pattern="[0-9a-fA-F]{6}"
              placeholder="ABC123"
            >
            </AppTextInput>
          </div>
          <div class="col-md-4">
            <AppTextInput
              v-model="device.mdns"
              label="mDNS"
              width="11"
              help="This is the mDNS name of the device."
              :disabled="global.disabled"
              placeholder="device.local"
            >
            </AppTextInput>
          </div>
          <div class="col-md-5">
            <AppTextInput
              v-model="device.url"
              type="url"
              label="Device URL"
              width="11"
              help="URL to the device to fetch data and configuration from. E.g. http://"
              :disabled="global.disabled"
              placeholder="http://device.local"
            >
            </AppTextInput>
            <div v-if="urlError" class="app-field-help text-negative" data-testid="device-url-error">
              {{ urlError }}
            </div>
          </div>

          <div class="col-md-2" v-show="device.canCollectLogs">
            <AppToggle
              v-model="device.collectLogs"
              label="Collect logs"
              help=""
              :disabled="global.disabled"
            >
            </AppToggle>
          </div>

          <div class="col-md-12">
            <AppTextInput
              v-model="device.description"
              label="Description"
              width="11"
              help="Notes and description about the device"
              :disabled="global.disabled"
            >
            </AppTextInput>
          </div>
          <div class="col-12">
            <DeviceClassificationFields
              :device="device"
              :disabled="global.disabled"
              @update:chip-family="device.chipFamily = $event"
              @update:device-type="device.deviceType = $event"
              @update:device-color="device.deviceColor = $event"
              :chip-family-options="chipFamilyOptions"
              :device-type-options="deviceTypeOptions"
              :device-color-options="deviceColorOptions"
            />
            <div v-if="deviceTypeError" class="app-field-help text-negative" data-testid="device-type-error">
              {{ deviceTypeError }}
            </div>
          </div>
          <div class="col-md-6" v-show="device.isPressuremon || device.isChamber">
            <AppSelect
              v-model="device.vesselId"
              :options="vesselOptions"
              label="Vessel"
              help="Vessel this device reports pressure/temperature readings for — works whether the vessel is on tap or in storage"
              :disabled="global.disabled"
            ></AppSelect>
          </div>
          <div class="col-md-12" v-show="device.supportsConfigFetch">
            <AppTextInput
              :model-value="configPayload()"
              readonly
              label="Configuration"
              width="12"
              help="Copy of the device configuration, can be used as backup, use fetch to collect it"
              disabled
            >
            </AppTextInput>
          </div>
        </div>

        <div class="row q-col-gutter-sm" v-if="device.failedIngestCounter > 0">
          <div class="col-md-12">
            <AppMessage
              :dismissable="false"
              :message="
                device.failedIngestCounter +
                ' readings dropped since last successful ingest'
              "
              alert="warning"
            />
          </div>
        </div>

        <DeviceChamberBlock
          v-if="!isNew() && device.isChamber"
          :batch="linkedBatch"
          :steps="activeFermentationSteps ?? []"
        />

        <div class="row q-col-gutter-sm" v-if="activeFermentationSteps != null">
          <div class="col-md-12">
            <hr />
          </div>
          <div class="row">
            <div class="col-md-12">
              <p class="text-subtitle1">Active Fermentation Steps</p>
              <FermentationStepFragment
                :fermentationSteps="activeFermentationSteps"
                :tempUnit="config.tempUnit"
                :editable="false"
              ></FermentationStepFragment>
            </div>
          </div>
        </div>

        <div class="row q-col-gutter-sm device-action-toolbar">
          <div class="col-md-12">
            <hr />
          </div>
          <div class="col-md-12 app-button-row">
            <app-button
              type="submit"
              variant="primary" class="app-width-2"
              :disabled="global.disabled || isSaving || !deviceChanged() || !device.name || !!deviceTypeError || !!urlError"
              :aria-busy="isSaving"
            >
              <span
                v-if="isSaving"
                class="app-spinner app-spinner--small"
                role="status"
                aria-hidden="true"
              ></span>
              <q-icon name="save" /> Save
            </app-button>
            <router-link :to="{ name: 'device-list' }">
              <app-button type="button" variant="secondary" class="app-width-2">
                <q-icon name="cancel" /> Cancel
              </app-button>
            </router-link>
          </div>
          <div class="col-md-12 app-button-row">
            <router-link
              v-if="isGravityDevice && !isNew()"
              :to="{ name: 'device-gravity-formula', params: { id: device.id } }"
            >
              <app-button
                type="button"
                variant="outline-secondary" class="app-width-2"
                data-testid="gravity-formula-link"
              >
                <q-icon name="functions" /> Formula editor
              </app-button>
            </router-link>
            <app-button
              v-else-if="isGravityDevice"
              type="button"
              variant="outline-secondary" class="app-width-2"
              data-testid="gravity-formula-link"
              disabled
              :title="SAVE_FIRST"
              :aria-label="'Formula editor. ' + SAVE_FIRST"
            >
              <q-icon name="functions" /> Formula editor
            </app-button>
            <app-button
              v-if="canIssueToken"
              type="button"
              variant="outline-secondary" class="app-width-2"
              data-testid="regenerate-token-button"
              :disabled="global.disabled || !hasDirectDeviceToken"
              :title="hasDirectDeviceToken ? 'Regenerate API token. This immediately rotates the token and invalidates the previous device configuration.' : SAVE_FIRST"
              :aria-label="hasDirectDeviceToken ? 'Regenerate API token. This immediately rotates the token and invalidates the previous device configuration.' : 'Regenerate token. ' + SAVE_FIRST"
              @click="regenToken"
            >
              <q-icon name="refresh" /> Regenerate token
            </app-button>

            <app-button
              v-if="device.supportsConfigFetch"
              type="button"
              variant="outline-secondary" class="app-width-2"
              @click="fetchConfigFromDevice()"
              :disabled="global.disabled || !device.configFetchReady || !!urlError"
              :title="fetchConfigBlocker || undefined"
              :aria-label="fetchConfigBlocker ? 'Fetch config. ' + fetchConfigBlocker : undefined"
            >
              <q-icon name="download" /> Fetch config
            </app-button>
            <div v-if="fetchConfigBlocker" class="app-field-help" data-testid="fetch-config-reason">
              {{ fetchConfigBlocker }}
            </div>

            <a href="https://www.gravitymon.com/flasher/index.html" target="_blank" rel="noopener noreferrer">
              <app-button type="button" variant="outline-secondary" class="app-width-2">
                <q-icon name="bolt" /> Flash Device
              </app-button>
            </a>

            <CodeViewModal
              @click="viewConfig()"
              :model-value="render"
              title="Device configuration"
              button="View config"
              :disabled="global.disabled || !configPayload()"
            />

            <AppConfirmDialog
              :callback="deleteFermentationStepsCallback"
              message="Do you really want to delete the fermentation steps"
              id="deleteFermentationSteps"
              title="Delete"
              :disabled="global.disabled"
            />

            <app-button
              type="button"
              variant="outline-secondary" class="app-width-2"
              data-testid="delete-steps-button"
              @click="deleteFermentationSteps()"
              :disabled="global.disabled || activeFermentationSteps == null"
              :title="activeFermentationSteps == null ? 'No fermentation steps' : undefined"
              :aria-label="activeFermentationSteps == null ? 'Delete steps. No fermentation steps' : undefined"
            >
              Delete steps
            </app-button>
          </div>
        </div>

        <section v-if="device.isKegmon" class="device-kegmon-credentials q-mt-sm">
          <div class="app-legacy-card">
            <div class="app-legacy-card__header">Kegmon credentials</div>
            <div class="app-legacy-card__body">
              <p class="q-mb-sm">
                Kegmon authenticates with the API token owned by its Tap, not this Device record.
              </p>
              <router-link
                :to="kegmonTapId ? { name: 'tap', params: { id: kegmonTapId } } : { name: 'tap-list' }"
              >
                <app-button type="button" variant="secondary">
                  {{ kegmonTapId ? 'Open associated Tap' : 'Open Taps' }}
                </app-button>
              </router-link>
            </div>
          </div>
        </section>

        <div class="row q-col-gutter-sm q-mt-sm device-connection-details" v-if="hasDirectDeviceToken">
          <DeviceSetupFragment
            :device-type="device.deviceType"
            :token="device.token"
            :has-readings="!!device.lastSeenAt"
          />
        </div>
      </form>
    </template>
    <template v-else>
      <AppMessage
        :dismissable="false"
        :message="'Unable to find device with id ' + $route.params.id"
        alert="danger"
      />
      <div class="row q-col-gutter-sm">
        <div class="col-md-12"></div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { config, global, deviceStore, vesselStore, batchStore } from '@/modules/pinia'
import { storeToRefs } from 'pinia'
import { validateCurrentForm } from '@/modules/utils'
import { urlError as urlRuleError } from '@brewgraph/core'
import {
  Device,
  deviceTypeOptions,
  deviceColorOptions,
  chipFamilyOptions,
  CHIP_FAMILY_ESP8266
} from '@/modules/classes'
import FermentationStepFragment from '@/fragments/FermentationStepFragment.vue'
import DeviceSetupFragment from '@/fragments/DeviceSetupFragment.vue'
import DeviceChamberBlock from '@/components/DeviceChamberBlock.vue'
import router from '@/modules/router'
import { logDebug, logInfo } from '@/ui'
import AppPageHeader from '@/components/AppPageHeader.vue'
import DeviceClassificationFields from '@/components/DeviceClassificationFields.vue'
import CodeViewModal from '@/components/CodeViewModal.vue'
import { deviceConfigText, fetchDeviceConfigV1 } from '@/modules/deviceConfigFetch'
import { describeFormulaFill, fillFormulaFromConfig } from '@/modules/backup/deviceConfigFormula'
import type { StoredDevice } from '@/modules/deviceStore'
import type { StoredBatch } from '@/modules/batchStore'
import type { ChamberStep } from '@/modules/classes/Batch'
import type { EditorFermentationStep } from '@/core/fermentation/steps'

const render = ref('{}')
const device = ref<StoredDevice | null>(null)
const deviceSaved = ref<StoredDevice | null>(null)
// The step rows the API returns serve both the chamber block and the read-only step list.
type ActiveStep = ChamberStep & EditorFermentationStep
const activeFermentationSteps = ref<ActiveStep[] | null>(null)
// The batch the chamber controller is linked to; its chamberStatus feeds the Chamber control block.
const linkedBatch = ref<StoredBatch | null>(null)
const showValidation = ref(false)
const isSaving = ref(false)
const isGravityDevice = computed(() => ['gravitymon', 'ispindel'].includes(device.value?.deviceType ?? '') ||
  (!device.value?.deviceType && !!device.value?.id))

function deviceChanged() {
  logDebug('DeviceView.deviceChanged()')

  if (device.value == null || deviceSaved.value == null) return false

  global.deviceChanged = !Device.compare(device.value, deviceSaved.value)
  return global.deviceChanged
}

// Show the brewer what the device actually returned, not the storage wrappers around it.
const configPayload = () => deviceConfigText(device.value?.config)

const viewConfig = () => {
  render.value = configPayload()
}

const vesselOptions = computed(() => {
  const opts: { label: string; value: string | null }[] = [{ label: '-- Disabled --', value: null }]
  vesselStore.vesselList.forEach((v) => {
    opts.push({ label: v.name, value: v.id })
  })
  return opts
})

const SAVE_FIRST = 'Save the device first'

// Whether this kind of device authenticates with its own token; whether one is issued yet is
// what hasDirectDeviceToken adds.
const canIssueToken = computed(() => !!device.value?.canIngest && !device.value.isKegmon)

const hasDirectDeviceToken = computed(
  () => !!device.value?.token && device.value.canIngest && !device.value.isKegmon
)

const kegmonTapId = computed(() => {
  const d = device.value
  if (!d?.isKegmon || !d.vesselId) return null
  return vesselStore.vesselList.find((v) => v.id === d.vesselId)?.tapId ?? null
})

function isNew() {
  return router.currentRoute.value.params.id == 'new' ? true : false
}

const { updatedDeviceData } = storeToRefs(global)
watch(updatedDeviceData, async () => {
  if (!device.value?.id || isNew()) return
  const currentId = device.value.id
  const updated = deviceStore.deviceList.find((d) => d.id === currentId)
  // An SSE refresh may arrive just after create/save. Keep the rendered form and
  // its baseline in step; otherwise a successful save appears dirty again.
  // Preserve in-progress edits when another client changes this device.
  if (updated && deviceSaved.value && Device.compare(device.value, deviceSaved.value)) {
    device.value = updated
    deviceSaved.value = Device.fromJson(updated.toJson())
    global.deviceChanged = false
  }
  const steps = await deviceStore.getFermentationSteps(device.value.id)
  if (steps && steps.length > 0) activeFermentationSteps.value = steps as ActiveStep[]
})

// The block follows the same batch events as the batch page.
const { updatedBatchData } = storeToRefs(global)
watch(updatedBatchData, () => {
  const linkedId = linkedBatch.value?.id
  if (!linkedId) return
  const updated = batchStore.batchList.find((b) => b.id === linkedId)
  if (updated) linkedBatch.value = updated
})

onMounted(async () => {
  logDebug('DeviceView.onMounted()')

  await vesselStore.getVesselList()
  device.value = null
  activeFermentationSteps.value = null
  showValidation.value = true
  if (isNew()) {
    deviceSaved.value = new Device()
    device.value = new Device()
  } else {
    const id = String(router.currentRoute.value.params.id)
    const fromStore = deviceStore.deviceList.find((d) => d.id === id)
    const result = fromStore ?? (await deviceStore.getDevice(id))
    if (result) {
      deviceSaved.value = Device.fromJson(result.toJson())
      device.value = result
      const steps = await deviceStore.getFermentationSteps(result.id)
      if (steps && steps.length > 0) {
        activeFermentationSteps.value = steps as ActiveStep[]
      }
      linkedBatch.value =
        result.isChamber && result.batchId ? await batchStore.getBatch(result.batchId) : null
      await nextTick()
      if (router.currentRoute.value.query.tab === 'chamber') {
        document.getElementById('chamber-control')?.scrollIntoView?.()
      }
    } else {
      // global.messageError = "Failed to load device " + id
    }
  }
})

watch(
  () => device.value?.deviceType,
  () => {
    if (device.value?.isIspindel) {
      device.value.chipFamily = CHIP_FAMILY_ESP8266
    }
  }
)


async function fetchConfigFromDevice() {
  logInfo('DeviceView.fetchConfigFromDevice()')

  global.clearMessages()
  const releaseBusy = global.acquireBusy()
  try {
    validateUrl()
    await fetchConfigEspFwkV1() // Applies to Kegmon 1.x and Gravitymon 2.x
  } finally {
    releaseBusy()
  }
}

async function fetchConfigEspFwkV1() {
  if (!device.value) return false
  const fetched = await fetchDeviceConfigV1(device.value, (...args) => deviceStore.proxyRequest(...args), (message) => {
    global.messageError = message
  })
  if (fetched) fillFormulaFromFetchedConfig()
  return fetched
}

// The fetched configuration fills the formula fields of a device that has no formula and no
// calibration points; the values reach the stored device through the ordinary save.
function fillFormulaFromFetchedConfig() {
  if (!device.value) return
  const fill = fillFormulaFromConfig(device.value)
  Object.assign(device.value, fill.fields)
  const filled = describeFormulaFill(fill)
  if (filled) global.messageSuccess = filled
  if (fill.problems.length) global.messageError = 'Device configuration: ' + fill.problems.join('; ')
}

const DEVICE_URL_MAX_LENGTH = 80

// The same rule the API applies to `url`, checked on what is sent (validateUrl adds the
// trailing slash). The server's own message stays next to the field until the URL is edited.
const serverUrlError = ref('')
watch(
  () => device.value?.url,
  () => {
    serverUrlError.value = ''
  }
)

// The API accepts only registered device types, so the form requires a choice.
const deviceTypeError = computed(() => {
  const type = device.value?.deviceType
  return device.value && !deviceTypeOptions.some((o) => o.value === type)
    ? 'Select a device type'
    : ''
})

// Why Fetch config is unavailable; empty when the device can be fetched from.
const fetchConfigBlocker = computed(() => {
  const d = device.value
  if (!d || !d.supportsConfigFetch || d.configFetchReady) return ''
  return 'Needs the device URL and a 6-character chip ID'
})

const urlError = computed(() => {
  const url = device.value?.url ?? ''
  if (!url) return ''
  const sent = url.endsWith('/') || url.length < 7 ? url : url + '/'
  return (
    urlRuleError(sent, { field: 'url', maxLength: DEVICE_URL_MAX_LENGTH }) ?? serverUrlError.value
  )
})

function keepServerUrlError() {
  if (global.messageError.startsWith('url ')) serverUrlError.value = global.messageError
}

function validateUrl() {
  if (!device.value) return
  device.value.url =
    device.value.url.endsWith('/') || device.value.url.length < 7
      ? device.value.url
      : device.value.url + '/'
}

const save = async () => {
  logDebug('DeviceView.save()')

  validateUrl()
  if (!device.value || deviceTypeError.value) return
  if (!validateCurrentForm()) return

  global.clearMessages()
  isSaving.value = true
  try {
    if (isNew()) {
      const result = await deviceStore.addDevice(device.value)
      if (!result) keepServerUrlError()
      logDebug('DeviceView.addDevice()', 'Add device', result)
      if (result) {
        device.value = result
        deviceSaved.value = Device.fromJson(result.toJson())
        global.deviceChanged = false
        await router.push({ name: 'device', params: { id: result.id } })
        await nextTick()
        // The route transition can refresh the new device. Capture the final
        // displayed values, not the pre-navigation response, as the baseline.
        deviceSaved.value = Device.fromJson(device.value.toJson())
        global.deviceChanged = false
      } else {
        global.messageError = 'Failed to add device'
      }
    } else {
      const saved = await deviceStore.updateDevice(device.value)
      if (!saved) keepServerUrlError()
      logDebug('DeviceView.saveDevice()', 'Update device', saved)
      if (saved) {
        // The API can normalise persisted fields. Adopt its response as both the
        // displayed value and save baseline so the button/leave guard cannot stay
        // dirty after a successful request.
        device.value = saved
        deviceSaved.value = Device.fromJson(saved.toJson())
        global.deviceChanged = false
        global.messageSuccess = 'Saved device'
      } else {
        global.messageError = 'Failed to save device'
      }
    }
  } finally {
    isSaving.value = false
  }
}

async function regenToken() {
  logDebug('DeviceView.regenToken()')
  if (!device.value) return
  const newToken = await deviceStore.regenerateToken(device.value.id)
  if (newToken) {
    device.value.token = newToken
    global.messageSuccess = 'Token regenerated'
  } else {
    global.messageError = 'Failed to regenerate token'
  }
}

function deleteFermentationSteps() {
  logDebug('DeviceView.deleteFermentationSteps()')
  document.getElementById('deleteFermentationSteps')?.click()
}

async function deleteFermentationStepsCallback() {
  logDebug('DeviceView.deleteFermentationStepsCallback()')

  if (!device.value) return
  const success = await deviceStore.deleteFermentationSteps(device.value.id)
  logDebug('DeviceView.deleteFermentationSteps()', success)
  if (success) {
    global.messageSuccess = 'Fermentation steps removed'
    activeFermentationSteps.value = null
  } else {
    global.messageError = 'Failed to remove fermentation steps'
  }
}

const chipIdValid = ref(true)

function validateChipId() {
  const id = device.value?.chipId ?? ''
  chipIdValid.value = /^[0-9a-f]{6}$/.test(id)
  return chipIdValid.value
}

defineExpose({
  device,
  chipIdValid,
  validateChipId,
  fetchConfigFromDevice,
  validateUrl,
  urlError,
  deviceTypeError,
  fetchConfigBlocker,
  deviceChanged,
  isNew,
  isSaving,
  save,
  deleteFermentationSteps
})
</script>
