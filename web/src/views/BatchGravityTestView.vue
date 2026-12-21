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
    <p class="text-h6">Batch Gravity Test List - '{{ batchName }}'</p>
    <hr />

    <p>Testing page for gravity related development</p>

    <q-markup-table>
      <thead>
        <tr>
          <th scope="col" class="col-sm-2">Day</th>
          <th scope="col" class="col-sm-1">Points</th>
          <th scope="col" class="col-sm-1">First</th>
          <th scope="col" class="col-sm-1">Last</th>
          <th scope="col" class="col-sm-1">Min</th>
          <th scope="col" class="col-sm-1">Max</th>
          <th scope="col" class="col-sm-1">L first</th>
          <th scope="col" class="col-sm-1">L last</th>
          <th scope="col" class="col-sm-1">Delta first</th>
          <th scope="col" class="col-sm-1">Delta last</th>
          <th scope="col" class="col-sm-1">Velocity</th>
          <th scope="col" class="col-sm-1">Min/Max</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in data" :key="item.day">
          <td>{{ item.day }}</td>
          <td>{{ item.points }}</td>
          <td>{{ new Number(item.first).toFixed(4) }}</td>
          <td>{{ new Number(item.last).toFixed(4) }}</td>
          <td>{{ new Number(item.min).toFixed(4) }}</td>
          <td>{{ new Number(item.max).toFixed(4) }}</td>
          <td>{{ new Number(item.linearFirst).toFixed(4) }}</td>
          <td>{{ new Number(item.linearLast).toFixed(4) }}</td>

          <td>{{ new Number(Math.abs(item.linearFirst - item.first)).toFixed(4) }}</td>
          <td>{{ new Number(Math.abs(item.linearLast - item.last)).toFixed(4) }}</td>

          <td>{{ new Number(item.linearLast - item.linearFirst).toFixed(4) }}</td>
          <td>{{ new Number(item.min - item.max).toFixed(4) }}</td>
        </tr>
      </tbody>
    </q-markup-table>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { gravityStore, batchStore } from '@/modules/pinia'
import router from '@/modules/router'
import { logDebug, logError } from '@/ui'
import regression from 'regression'

interface GravityPoint {
  gravity: number
  created: string
}

interface DayVelocity {
  day: string
  first: number
  last: number
  min: number
  max: number
  points: number
  linear: string
  linearFirst: number
  linearLast: number
}

const gravityList = ref<GravityPoint[] | null>(null)
const batchName = ref('')
const data = ref<DayVelocity[]>([])

const batchId = () => router.currentRoute.value.params.id as string

onMounted(async () => {
  logDebug('BatchGravityTestView.onMounted()')

  gravityList.value = null

  const b = await batchStore.getBatch(batchId())
  if (b) batchName.value = b.name

  const gl = (await gravityStore.getGravityListForBatch(batchId())) as GravityPoint[] | null
  if (gl) {
    gravityList.value = gl
    data.value = test(gravityList.value, 30)
  } else {
    logError('BatchGravityTestView.onMounted()', 'Failed to load gravity', batchId())
  }
})

function filterOutliers(data: GravityPoint[], limit: number) {
  if (!data || data.length === 0) return []
  let count = 0
  const newList: GravityPoint[] = []

  let lastAccepted = data[0]
  newList.push(lastAccepted)

  for (let i = 1; i < data.length; i++) {
    const g = data[i]

    if (Math.abs(g.gravity - lastAccepted.gravity) > limit) {
      logDebug('Current: ' + g.gravity + ' Previous Accepted: ' + lastAccepted.gravity)
      count++
    } else {
      newList.push(g)
      lastAccepted = g
    }
  }

  logDebug('Outliers removed: ' + count)
  return newList
}

function test(gList: GravityPoint[], window?: number) {
  if (!gList || gList.length === 0) return []
  const result: DayVelocity[] = []

  const map = new Map<string, GravityPoint[]>()

  if (window === undefined) window = 96 // assume 15 minutes per day

  gList = filterOutliers(gList, 0.002)

  // Prepare data for gravity velocity, one array per day
  gList.forEach((g) => {
    const dateStr = g.created.substring(0, 10)
    if (!map.has(dateStr)) map.set(dateStr, [])
    map.get(dateStr)!.push(g)
  })

  // Calculate the velocity for each day
  Array.from(map.keys()).forEach((day) => {
    const linear: [number, number][] = []
    let i = 0

    map.get(day)!.forEach((g) => {
      linear.push([i, g.gravity])
      i++
    })

    const linearResult = regression.linear(linear.slice(-window), { precision: 12 })

    const res = {
      day: day,
      first: linear[0][1],
      last: linear[linear.length - 1][1],
      min: Math.min(...linear.map((point) => point[1])),
      max: Math.max(...linear.map((point) => point[1])),
      points: linear.length,
      linear: linearResult.string,
      linearFirst: linearResult.predict(0)[1],
      linearLast: linearResult.predict(96)[1]
    }
    result.push(res)
  })

  return result
}
</script>
