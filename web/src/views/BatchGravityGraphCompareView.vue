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
  <div class="app-page">
    <p></p>
    <p class="text-h6">Batch Gravity Graph Compare</p>
    <hr />

    <div class="row">
      <div class="col-md-12">
        <p class="text-weight-regular">
          Compare up to 3 batches of gravity data on the same graph. Select batches
        </p>
      </div>

      <div class="col-md-3">
        <AppSelect v-model="batchId1" :options="batchList" label="Batch 1" with="4"></AppSelect>
      </div>

      <div class="col-md-3">
        <AppSelect v-model="batchId2" :options="batchList" label="Batch 2" with="4"></AppSelect>
      </div>

      <div class="col-md-3">
        <AppSelect v-model="batchId3" :options="batchList" label="Batch 3" with="4"></AppSelect>
      </div>

      <div class="col-md-3">
        <AppSelect
          v-model="timeAdjustment"
          :options="timeAdjustmentOptions"
          label="Time Adjustment"
          with="4"
        >
        </AppSelect>
      </div>

      <div class="col-md-12">
        <canvas id="gravityChart"></canvas>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { Chart, registerables } from 'chart.js'
import type { ChartConfiguration } from 'chart.js'
import zoomPlugin from 'chartjs-plugin-zoom'
import 'date-fns'
import 'chartjs-adapter-date-fns'
import { config, gravityStore, batchStore } from '@/modules/pinia'
import { gravityToPlato } from '@/modules/utils'
import { decimalsFor } from '@/modules/useUnitConversion'
import { logDebug, logError } from '@/ui'
import type { StoredGravity } from '@/modules/gravityStore'

let chart: Chart<'line', GravityPoint[]> | null = null // Do not use ref for this, will cause stack overflow...

Chart.register(...registerables, zoomPlugin)

interface GravityPoint {
  x: string | Date
  y: number
}

const batchList = ref<{ value: string; label: string }[]>([])
const timeAdjustmentOptions = ref([
  { value: 'none', label: 'No adjustment' },
  { value: 'start', label: 'Align by start date' },
  { value: 'end', label: 'Align by end date' }
])

const batchId1 = ref<string | number>(0)
const batchId2 = ref<string | number>(0)
const batchId3 = ref<string | number>(0)
const timeAdjustment = ref('none')

const gravityList1 = ref<StoredGravity[] | null>(null)
const gravityList2 = ref<StoredGravity[] | null>(null)
const gravityList3 = ref<StoredGravity[] | null>(null)

const gravityData1 = ref<GravityPoint[]>([])
const gravityData2 = ref<GravityPoint[]>([])
const gravityData3 = ref<GravityPoint[]>([])

watch(batchId1, () => {
  updateGraph()
})

watch(batchId2, () => {
  updateGraph()
})

watch(batchId3, () => {
  updateGraph()
})

watch(timeAdjustment, () => {
  createGraph()
})

async function updateGraph() {
  gravityList1.value = []
  gravityList2.value = []
  gravityList3.value = []

  if (batchId1.value != 0) {
    const gl1 = await gravityStore.getGravityListForBatch(String(batchId1.value))
    if (gl1) {
      gravityList1.value = gl1
      gravityList1.value?.sort((a, b) => Date.parse(a.created) - Date.parse(b.created))
    }
  }

  if (batchId2.value != 0) {
    const gl2 = await gravityStore.getGravityListForBatch(String(batchId2.value))
    if (gl2) {
      gravityList2.value = gl2
      gravityList2.value?.sort((a, b) => Date.parse(a.created) - Date.parse(b.created))
    }
  }

  if (batchId3.value != 0) {
    const gl3 = await gravityStore.getGravityListForBatch(String(batchId3.value))
    if (gl3) {
      gravityList3.value = gl3
      gravityList3.value?.sort((a, b) => Date.parse(a.created) - Date.parse(b.created))
    }
  }

  createGraph()
}

function createGraph() {
  // Calculate minimum and maximum timestamps for each batch
  const minTime1 =
    gravityList1.value && gravityList1.value.length > 0
      ? Math.min(...gravityList1.value.map((g) => Date.parse(g.created)))
      : null
  const maxTime1 =
    gravityList1.value && gravityList1.value.length > 0
      ? Math.max(...gravityList1.value.map((g) => Date.parse(g.created)))
      : null

  const minTime2 =
    gravityList2.value && gravityList2.value.length > 0
      ? Math.min(...gravityList2.value.map((g) => Date.parse(g.created)))
      : null
  const maxTime2 =
    gravityList2.value && gravityList2.value.length > 0
      ? Math.max(...gravityList2.value.map((g) => Date.parse(g.created)))
      : null

  const minTime3 =
    gravityList3.value && gravityList3.value.length > 0
      ? Math.min(...gravityList3.value.map((g) => Date.parse(g.created)))
      : null
  const maxTime3 =
    gravityList3.value && gravityList3.value.length > 0
      ? Math.max(...gravityList3.value.map((g) => Date.parse(g.created)))
      : null

  // Calculate durations and find max
  const duration1 = maxTime1 && minTime1 ? maxTime1 - minTime1 : 0
  const duration2 = maxTime2 && minTime2 ? maxTime2 - minTime2 : 0
  const duration3 = maxTime3 && minTime3 ? maxTime3 - minTime3 : 0
  const maxDuration = Math.max(duration1, duration2, duration3)

  gravityData1.value = mapGravityData(gravityList1.value, minTime1, maxTime1, maxDuration)
  gravityData2.value = mapGravityData(gravityList2.value, minTime2, maxTime2, maxDuration)
  gravityData3.value = mapGravityData(gravityList3.value, minTime3, maxTime3, maxDuration)

  try {
    const chartOptions: ChartConfiguration<'line', GravityPoint[]> = {
      type: 'line',
      data: {
        datasets: []
      },
      options: {
        scales: {
          x: {
            type: 'time',
            time: {
              unit: 'hour',
              displayFormats: {
                hour: 'E HH:mm',
                day: 'HH:mm',
                week: 'E HH:mm',
                month: 'd HH:mm'
              }
            }
          },
          yGravity: {
            type: 'linear',
            position: 'left',
            title: {
              display: true,
              text: 'Gravity'
            }
          }
        },
        animation: false,
        plugins: {
          tooltip: {
            enabled: true
          },
          zoom: {
            pan: {
              enabled: true,
              mode: 'xy'
            },
            zoom: {
              wheel: {
                enabled: true
              },
              pinch: {
                enabled: true
              },
              mode: 'xy'
            }
          }
        }
      }
    }

    if (gravityData1.value.length > 0) {
      chartOptions.data.datasets.push({
        label: 'Batch 1',
        data: gravityData1.value,
        borderColor: 'blue',
        backgroundColor: 'blue',
        yAxisID: 'yGravity',
        pointRadius: 0,
        cubicInterpolationMode: 'monotone',
        tension: 0.4
      })
    }

    if (gravityData2.value.length > 0) {
      chartOptions.data.datasets.push({
        label: 'Batch 2',
        data: gravityData2.value,
        borderColor: 'green',
        backgroundColor: 'green',
        yAxisID: 'yGravity',
        pointRadius: 0,
        cubicInterpolationMode: 'monotone',
        tension: 0.4
      })
    }

    if (gravityData3.value.length > 0) {
      chartOptions.data.datasets.push({
        label: 'Batch 3',
        data: gravityData3.value,
        borderColor: 'red',
        backgroundColor: 'red',
        yAxisID: 'yGravity',
        pointRadius: 0,
        cubicInterpolationMode: 'monotone',
        tension: 0.4
      })
    }

    if (document.getElementById('gravityChart') == null) {
      logError('BatchGravityGraphCompareView.onMounted()', 'Unable to find the chart canvas')
    } else {
      if (chart != null) {
        chart.destroy()
      }
      chart = new Chart((document.getElementById('gravityChart') as HTMLCanvasElement).getContext('2d')!, chartOptions)
      chart.update()
    }
  } catch (err) {
    logDebug('BatchGravityGraphCompareView.onMounted()', err)
  }
}

onMounted(() => {
  logDebug('BatchGravityGraphCompareView.onMounted()')

  batchStore.batchList.forEach((b) => {
    batchList.value.push({
      value: b.id,
      label: b.name
    })
  })
})

function mapGravityData(
  gList: StoredGravity[] | null,
  minTime: number | null,
  maxTime: number | null,
  maxDuration: number
) {
  const result: GravityPoint[] = []

  if (gList == null) {
    return result
  }

  gList.forEach((g) => {
    if (g.gravity == null) return // a reading without gravity leaves a gap
    let x: string | Date = g.created

    if (timeAdjustment.value !== 'none' && minTime != null && maxTime != null) {
      const referenceDate = new Date('2000-01-01T00:00:00Z').getTime()
      let timeInMs = 0

      if (timeAdjustment.value === 'start') {
        // Align by start date
        timeInMs = Date.parse(g.created) - minTime
      } else if (timeAdjustment.value === 'end') {
        // Align by end date
        const currentDuration = maxTime - minTime
        const offset = maxDuration - currentDuration
        timeInMs = offset + (Date.parse(g.created) - minTime)
      }

      const normalizedDate = new Date(referenceDate + timeInMs)
      x = normalizedDate
    }

    result.push({
      x: x,
      y: parseFloat(
        new Number(config.isGravitySG ? g.gravity : gravityToPlato(g.gravity)).toFixed(decimalsFor('gravity'))
      )
    })
  })

  return result
}
</script>
