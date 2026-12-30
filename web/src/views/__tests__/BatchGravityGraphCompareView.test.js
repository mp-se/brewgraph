/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 *
 * This file is part of BrewGraph. For open source use it is licensed under
 * the GNU General Public License v3.0. For commercial use without source
 * disclosure, a separate Commercial License is required.
 * See LICENSE for details.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import BatchGravityGraphCompareView from '../BatchGravityGraphCompareView.vue'
import { nextTick } from 'vue'

const mockStores = vi.hoisted(() => ({
  batch: {
    getBatch: vi.fn(),
    batchList: []
  },
  gravity: {
    getGravityListForBatch: vi.fn()
  },
  config: {
    isGravitySG: true,
    isTempC: true,
    precision: { gravity: 4 },
    $subscribe: vi.fn(),
    $patch: vi.fn()
  },
  global: {
    disabled: false,
    messageError: '',
    $subscribe: vi.fn(),
    $patch: vi.fn()
  },
  analytics: {
    gravity: { max: 1.05, min: 1.01 },
    date: {
      firstDate: null,
      lastDate: null,
      first: '2023-01-01T10:00:00Z',
      last: '2023-01-03T10:00:00Z'
    }
  },
  router: {
    currentRoute: {
      value: {
        params: { id: '1' }
      }
    }
  }
}))

vi.mock('@/modules/pinia', () => ({
  config: mockStores.config,
  gravityStore: mockStores.gravity,
  batchStore: mockStores.batch,
  global: mockStores.global,
  default: {}
}))

vi.mock('@/modules/router', () => ({
  default: mockStores.router
}))

vi.mock('@/ui', async (importActual) => {
  const actual = await importActual()
  return {
    ...actual,
    logDebug: vi.fn(),
    logInfo: vi.fn(),
    logError: vi.fn()
  }
})

vi.mock('@/modules/utils', () => ({
  gravityToPlato: vi.fn((g) => (g - 1) * 250),
  tempToF: vi.fn((c) => (c * 9) / 5 + 32),
  getGravityDataAnalytics: vi.fn(() => mockStores.analytics)
}))

const mockChartInstance = {
  options: {
    scales: {
      x: { min: null, max: null },
      y: { min: null, max: null }
    },
    plugins: { zoom: {} }
  },
  config: {
    options: {
      scales: {
        x: { min: null, max: null },
        y: { min: null, max: null }
      }
    }
  },
  update: vi.fn(),
  destroy: vi.fn(),
  data: { datasets: [] },
  getContext: vi.fn(() => ({}))
}

vi.mock('chart.js', () => {
  return {
    Chart: vi.fn().mockImplementation(function () {
      // Chart instance created
      return mockChartInstance
    }),
    registerables: []
  }
})

import { Chart } from 'chart.js'
Chart.register = vi.fn()

vi.mock('chartjs-plugin-zoom', () => ({
  default: {}
}))

describe('BatchGravityGraphCompareView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()

    mockStores.batch.batchList = [
      { id: '1', name: 'Batch 1' },
      { id: '2', name: 'Batch 2' },
      { id: '3', name: 'Batch 3' }
    ]
    mockStores.batch.getBatch.mockResolvedValue({ id: '1', name: 'Batch 1' })
    mockStores.gravity.getGravityListForBatch.mockResolvedValue([
      { id: 1, gravity: 1.05, created: '2023-01-01T10:00:00Z', active: true },
      { id: 2, gravity: 1.045, created: '2023-01-02T10:00:00Z', active: true }
    ])

    const mockCanvas = document.createElement('canvas')
    mockCanvas.id = 'gravityChart'
    mockCanvas.getContext = vi.fn(() => ({}))
    document.body.appendChild(mockCanvas)
  })

  afterEach(() => {
    const canvas = document.getElementById('gravityChart')
    if (canvas) document.body.removeChild(canvas)
  })

  const mountWrapper = async () => {
    // Reset chart state
    const wrapper = mount(BatchGravityGraphCompareView, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot></slot></a>' },
          AppSelect: {
            template:
              '<select :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)"><option v-for="o in options" :value="o.value">{{o.label}}</option></select>',
            props: ['modelValue', 'options']
          }
        }
      }
    })

    await nextTick()
    await nextTick()
    return wrapper
  }

  it('initializes and loads batch list on mount', async () => {
    const wrapper = await mountWrapper()
    expect(wrapper.vm.batchList.length).toBe(3)
    expect(wrapper.vm.batchList[0].label).toBe('Batch 1')
  })

  it('updates graph when batch selection changes', async () => {
    const wrapper = await mountWrapper()

    wrapper.vm.batchId1 = '1'
    await nextTick()
    await nextTick()

    expect(mockStores.gravity.getGravityListForBatch).toHaveBeenCalledWith('1')
    expect(mockChartInstance.update).toHaveBeenCalled()
  })

  it('handles multiple batch comparisons', async () => {
    const wrapper = await mountWrapper()

    wrapper.vm.batchId1 = '1'
    wrapper.vm.batchId2 = '2'
    await nextTick()
    await nextTick()

    expect(mockStores.gravity.getGravityListForBatch).toHaveBeenCalled()
  })

  it('exercises time alignment adjustments', async () => {
    const wrapper = await mountWrapper()
    wrapper.vm.batchId1 = '1'
    await nextTick()

    wrapper.vm.timeAdjustment = 'start'
    await nextTick()
    expect(mockChartInstance.update).toHaveBeenCalled()

    wrapper.vm.timeAdjustment = 'end'
    await nextTick()
    expect(mockChartInstance.update).toHaveBeenCalled()
  })

  it('handles empty gravity lists gracefully', async () => {
    mockStores.gravity.getGravityListForBatch.mockResolvedValue([])
    const wrapper = await mountWrapper()

    wrapper.vm.batchId1 = '1'
    await nextTick()

    expect(wrapper.vm.gravityData1.length).toBe(0)
  })

  it('uses the configured gravity precision for plotted values', async () => {
    mockStores.config.precision.gravity = 2
    const wrapper = await mountWrapper()

    expect(wrapper.vm.mapGravityData([{ gravity: 1.046, created: '2023-01-01T10:00:00Z' }], null, null, 0)[0].y)
      .toBe(1.05)
    mockStores.config.precision.gravity = 4
  })

  it('leaves a gap for a reading without gravity', async () => {
    const wrapper = await mountWrapper()

    const points = wrapper.vm.mapGravityData(
      [
        { gravity: 1.05, created: '2023-01-01T10:00:00Z' },
        { gravity: null, created: '2023-01-01T11:00:00Z' },
        { gravity: 1.04, created: '2023-01-01T12:00:00Z' }
      ],
      null,
      null,
      0
    )

    expect(points.map((p) => p.x)).toEqual(['2023-01-01T10:00:00Z', '2023-01-01T12:00:00Z'])
  })
})
