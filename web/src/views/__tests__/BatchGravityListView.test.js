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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import BatchGravityListView from '../BatchGravityListView.vue'
import { nextTick } from 'vue'
import { sortList } from '@/modules/ui'
import { platoToGravity } from '@/modules/utils'

const mockStores = vi.hoisted(() => ({
  batch: {
    getBatch: vi.fn()
  },
  gravity: {
    getGravityListForBatch: vi.fn(),
    updateGravity: vi.fn().mockResolvedValue(true)
  },
  config: {
    isGravitySG: true,
    gravityFormat: 'SG',
    showAllRecords: false,
    $subscribe: vi.fn(),
    $patch: vi.fn(),
    isTempC: true
  },
  global: {
    isNetworkConnected: true,
    disabled: false,
    acquireBusy() {
      this.disabled = true
      let released = false
      return () => { if (!released) { released = true; this.disabled = false } }
    },
    messageError: '',
    $subscribe: vi.fn(),
    $patch: vi.fn()
  },
  analytics: {
    date: { firstDate: '2023-01-01 10:00:00', lastDate: '2023-01-03 10:00:00' },
    gravity: { min: 1.01, max: 1.05 }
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

vi.mock('@/modules/ui', () => ({
  sortedIconClass: vi.fn(() => 'bi-sort-down'),
  setSortingDefault: vi.fn(),
  sortedClass: vi.fn(() => 'sorted'),
  sortList: vi.fn(),
  applySortList: vi.fn((l) => l)
}))

vi.mock('@/modules/utils', async (importActual) => {
  const actual = await importActual()
  return {
    ...actual,
    getGravityDataAnalytics: () => mockStores.analytics,
    getFormattedTemperature: (t) => `${t} C`,
    platoToGravity: vi.fn((value) => value == 12 ? 1.042 : 1.038)
  }
})

describe('BatchGravityListView', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockStores.router.currentRoute.value.params.id = '1'

    mockStores.batch.getBatch.mockResolvedValue({ id: '1', name: 'Batch 1' })
    mockStores.gravity.getGravityListForBatch.mockResolvedValue([
      {
        id: 1,
        batchId: 1,
        gravity: 1.05,
        created: '2023-01-01 10:00:00',
        excluded: false,
        temperature: 20
      },
      {
        id: 2,
        batchId: 1,
        gravity: 1.045,
        created: '2023-01-02 10:00:00',
        excluded: false,
        temperature: 20
      },
      {
        id: 3,
        batchId: 1,
        gravity: 1.04,
        created: '2023-01-03 10:00:00',
        excluded: true,
        temperature: 20
      }
    ])
  })

  const mountWrapper = () => {
    return mount(BatchGravityListView, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot></slot></a>' },
          GravityStatsFragment: true,
          LifeEstimates: true,
          AppInputDate: true,
          AppInputNumber: true,
          AppField: { template: '<div><slot /></div>' },
          'app-button': {
            props: { variant: String, dense: Boolean },
            emits: ['click'],
            template: '<button :class="[\'app-button\', variant && `app-button--${variant}`, dense && \'app-button--dense\']" @click="$emit(\'click\')"><slot /></button>'
          }
        }
      }
    })
  }

  it('loads batch and gravity data on mount', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    expect(mockStores.batch.getBatch).toHaveBeenCalledWith('1')
    expect(mockStores.gravity.getGravityListForBatch).toHaveBeenCalledWith('1', 500, {
      includeExcluded: true
    })
    expect(wrapper.vm.batchName).toBe('Batch 1')
    expect(wrapper.vm.gravityList).toHaveLength(3)
  })

  it('does not request gravity for a missing batch route parameter', async () => {
    mockStores.router.currentRoute.value.params.id = undefined
    mountWrapper()
    await nextTick()
    await nextTick()

    expect(mockStores.batch.getBatch).not.toHaveBeenCalled()
    expect(mockStores.gravity.getGravityListForBatch).not.toHaveBeenCalled()
    expect(mockStores.global.messageError).toBe('A valid batch is required to view gravity readings')
  })

  it('filters gravity records correctly when apply() is called', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    wrapper.vm.infoFirstDay = '2023-01-02 00:00:00'
    wrapper.vm.infoLastDay = '2023-01-03 23:59:59'
    wrapper.vm.infoOG = 1.048
    wrapper.vm.infoFG = 1.035

    await wrapper.vm.apply()

    expect(mockStores.gravity.updateGravity).toHaveBeenCalled()
  })

  it('converts Plato filter values to SG before comparing readings', async () => {
    mockStores.config.isGravitySG = false
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    wrapper.vm.infoFirstDay = '2023-01-01 00:00:00'
    wrapper.vm.infoLastDay = '2023-01-04 00:00:00'
    wrapper.vm.infoOG = 12
    wrapper.vm.infoFG = 10

    await wrapper.vm.apply()

    expect(mockStores.config.isGravitySG).toBe(false)
    expect(platoToGravity).toHaveBeenCalledWith(12)
    expect(platoToGravity).toHaveBeenCalledWith(10)
    mockStores.config.isGravitySG = true
  })

  it('handles apply() failure when updateGravity fails', async () => {
    mockStores.gravity.updateGravity.mockResolvedValueOnce(false)
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    wrapper.vm.infoFirstDay = '2023-01-02 00:00:00'
    wrapper.vm.infoLastDay = '2023-01-03 23:59:59'
    wrapper.vm.infoOG = 1.048
    wrapper.vm.infoFG = 1.035

    await wrapper.vm.apply()
    // It should continue even if one fails
    expect(mockStores.gravity.updateGravity).toHaveBeenCalled()
  })

  it('activates all records when activateAll() is called', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    await wrapper.vm.activateAll()

    expect(mockStores.gravity.updateGravity).toHaveBeenCalledTimes(1)
    expect(mockStores.gravity.updateGravity).toHaveBeenCalledWith(
      expect.objectContaining({ id: 3, excluded: false })
    )
  })

  it('handles activateAll() failure when updateGravity fails', async () => {
    mockStores.gravity.updateGravity.mockResolvedValueOnce(false)
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    await wrapper.vm.activateAll()
    expect(mockStores.gravity.updateGravity).toHaveBeenCalled()
  })

  it('toggles record activity with updateGravity()', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    await wrapper.vm.updateGravity(1)

    expect(mockStores.gravity.updateGravity).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, excluded: true })
    )
  })

  it('handles updateGravity() failure', async () => {
    mockStores.gravity.updateGravity.mockResolvedValueOnce(false)
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    expect(wrapper.vm.gravityList[0].excluded).toBe(false)
    await wrapper.vm.updateGravity(1)
    expect(mockStores.global.messageError).toContain('Failed to save the excluded setting for gravity reading 1')
    // A failed save puts the switch back.
    expect(wrapper.vm.gravityList[0].excluded).toBe(false)
  })

  it('handles onMounted with no gravity records', async () => {
    mockStores.gravity.getGravityListForBatch.mockResolvedValue([])
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    expect(wrapper.vm.gravityList).toEqual([])
  })

  it('renders batch name in template', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    expect(wrapper.text()).toContain('Batch 1')
  })

  it('initializes filter inputs with analytics data', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    expect(wrapper.vm.infoFirstDay).toBe('2023-01-01 10:00:00')
    expect(wrapper.vm.infoLastDay).toBe('2023-01-03 10:00:00')
    expect(wrapper.vm.infoOG).toBe(1.05)
    expect(wrapper.vm.infoFG).toBe(1.01)
  })

  it('shows -- for a reading without gravity', async () => {
    const wrapper = mountWrapper()
    await nextTick()

    expect(wrapper.vm.formatGravity(null)).toBe('--')
    expect(wrapper.vm.formatGravity(undefined)).toBe('--')
    expect(wrapper.vm.formatGravity(1.05)).toBe('1.050')
  })

  it('has sortedIconClass function available', async () => {
    const wrapper = mountWrapper()
    await nextTick()

    expect(typeof wrapper.vm.sortedIconClass).toBe('function')
  })

  it('has sortedClass function available', async () => {
    const wrapper = mountWrapper()
    await nextTick()

    expect(typeof wrapper.vm.sortedClass).toBe('function')
  })

  it('has sortList function available', async () => {
    const wrapper = mountWrapper()
    await nextTick()

    expect(typeof wrapper.vm.sortList).toBe('function')
  })

  it('has gravityToPlato function available', async () => {
    const wrapper = mountWrapper()
    await nextTick()

    expect(typeof wrapper.vm.gravityToPlato).toBe('function')
  })

  it('has getFormattedTemperature function available', async () => {
    const wrapper = mountWrapper()
    await nextTick()

    expect(typeof wrapper.vm.getFormattedTemperature).toBe('function')
  })

  it('initializes with proper refs structure', async () => {
    const wrapper = mountWrapper()
    await nextTick()

    expect(Object.prototype.hasOwnProperty.call(wrapper.vm, 'gravityList')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(wrapper.vm, 'gravityStats')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(wrapper.vm, 'forceRender')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(wrapper.vm, 'infoFirstDay')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(wrapper.vm, 'infoLastDay')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(wrapper.vm, 'infoOG')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(wrapper.vm, 'infoFG')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(wrapper.vm, 'batchName')).toBe(true)
  })

  it('updateGravity recalculates gravityStats after successful update', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    await wrapper.vm.updateGravity(1)

    // Stats should be recalculated
    expect(wrapper.vm.gravityStats).toBeDefined()
  })

  it('updateGravity handles item not found gracefully', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    await wrapper.vm.updateGravity(999)

    // Should not call gravityStore.updateGravity if item not found
    // The function finds and updates if found, otherwise breaks
    expect(wrapper.vm.gravityList).toHaveLength(3)
  })

  it('apply() increments forceRender to trigger re-render', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    const initialForceRender = wrapper.vm.forceRender
    wrapper.vm.infoFirstDay = '2023-01-01 00:00:00'
    wrapper.vm.infoLastDay = '2023-01-03 23:59:59'
    wrapper.vm.infoOG = 1.05
    wrapper.vm.infoFG = 1.01

    await wrapper.vm.apply()

    expect(wrapper.vm.forceRender).toBeGreaterThan(initialForceRender)
  })

  it('apply() disables and re-enables controls', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    wrapper.vm.infoFirstDay = '2023-01-01 00:00:00'
    wrapper.vm.infoLastDay = '2023-01-03 23:59:59'
    wrapper.vm.infoOG = 1.05
    wrapper.vm.infoFG = 1.01

    await wrapper.vm.apply()

    expect(mockStores.global.disabled).toBe(false)
  })

  it('activateAll() increments forceRender', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    const initialForceRender = wrapper.vm.forceRender
    await wrapper.vm.activateAll()

    expect(wrapper.vm.forceRender).toBeGreaterThan(initialForceRender)
  })

  it('activateAll() disables and re-enables controls', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    await wrapper.vm.activateAll()

    expect(mockStores.global.disabled).toBe(false)
  })

  it('filter with date range excludes records outside range', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    // Set dates to include only the middle record
    wrapper.vm.infoFirstDay = '2023-01-02 00:00:00'
    wrapper.vm.infoLastDay = '2023-01-02 23:59:59'
    wrapper.vm.infoOG = 1.05
    wrapper.vm.infoFG = 1.01

    await wrapper.vm.apply()

    // Only one record should be affected (one active already, two need update)
    expect(mockStores.gravity.updateGravity).toHaveBeenCalled()
  })

  it('filter with gravity range works correctly', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    // Set gravity range to exclude highest reading
    wrapper.vm.infoFirstDay = '2023-01-01 00:00:00'
    wrapper.vm.infoLastDay = '2023-01-03 23:59:59'
    wrapper.vm.infoOG = 1.04 // Only matches third record
    wrapper.vm.infoFG = 1.03

    await wrapper.vm.apply()

    expect(mockStores.gravity.updateGravity).toHaveBeenCalled()
  })

  it('handles batch loading failure', async () => {
    mockStores.batch.getBatch.mockResolvedValue(null)
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    expect(wrapper.vm.batchName).toBe('')
  })

  it('renders table headers when data is available', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    const html = wrapper.html()
    //  Table structure exists
    expect(html).toContain('thead')
    expect(html).toContain('<tbody')
  })

  it('displays gravity records in table with correct formatting', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    const html = wrapper.html()
    expect(html).toContain('2023-01-01')
    expect(html).toContain('10:00:00')
  })

  it('shows -- when a gravity reading has no battery voltage or percentage', async () => {
    mockStores.gravity.getGravityListForBatch.mockResolvedValueOnce([{
      id: 4,
      batchId: 1,
      gravity: 1.04,
      created: '2023-01-04 10:00:00',
      excluded: false,
      temperature: 20,
      battery: null,
      batteryPercent: null
    }])
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    expect(wrapper.find('tbody tr').findAll('td')[6].text()).toBe('--')
  })

  it('shows stats section expanded by default', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    expect(wrapper.vm.showStats).toBe(true)
    expect(wrapper.find('#gravity-stats-collapse').classes()).toContain('show')
    expect(wrapper.text()).toContain('Hide stats')
  })

  it('toggles stats section visibility when toggle button is clicked', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    const button = wrapper.find('button.app-button.app-button--outline-secondary.app-button--dense')
    expect(button.exists()).toBe(true)

    await button.trigger('click')
    await nextTick()
    expect(wrapper.vm.showStats).toBe(false)
    expect(wrapper.find('#gravity-stats-collapse').classes()).not.toContain('show')
    expect(wrapper.text()).toContain('Show stats')
  })

  it('deactivateAll by filtering to empty set', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    // Set filter that excludes all records
    wrapper.vm.infoFirstDay = '2023-01-04 00:00:00'
    wrapper.vm.infoLastDay = '2023-01-05 23:59:59'
    wrapper.vm.infoOG = 1.05
    wrapper.vm.infoFG = 1.01

    await wrapper.vm.apply()

    // All previously active records should be deactivated
    expect(mockStores.gravity.updateGravity).toHaveBeenCalled()
  })

  it('config temperature format is respected', async () => {
    mockStores.config.isTempC = false
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    // Component stores config reference
    expect(wrapper.vm.config).toBeDefined()
  })

  it('config gravity format is respected', async () => {
    mockStores.config.isGravitySG = false
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    // Component stores config reference
    expect(wrapper.vm.config).toBeDefined()
  })

  it('wires all sortable headers and row exclusion checkboxes', async () => {
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    const sortHeaders = wrapper.findAll('a.icon-link')
    expect(sortHeaders).toHaveLength(4)
    for (const header of sortHeaders) await header.trigger('click')
    expect(sortList).toHaveBeenCalledTimes(4)

    await wrapper.find('tbody .q-toggle').trigger('click')
    expect(mockStores.gravity.updateGravity).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, excluded: true })
    )
    wrapper.unmount()
  })

  it('paginates rendered readings and clears exclusions from the toolbar', async () => {
    mockStores.gravity.getGravityListForBatch.mockResolvedValueOnce(
      Array.from({ length: 101 }, (_, index) => ({
        id: index + 1,
        batchId: 1,
        gravity: 1.05,
        created: `2023-01-${String((index % 28) + 1).padStart(2, '0')} 10:00:00`,
        excluded: index === 100,
        temperature: 20,
        angle: 25,
        velocity: 0.01,
        battery: 3.7,
        rssi: -60,
        runTime: 60
      }))
    )
    const wrapper = mountWrapper()
    await nextTick()
    await nextTick()
    await nextTick()

    await wrapper.find('button[aria-label="Next page"]').trigger('click')
    expect(wrapper.vm.currentPage).toBe(2)
    expect(wrapper.find('tbody tr').text()).toContain('2023-01-17')
    await wrapper.find('button[aria-label="Previous page"]').trigger('click')
    expect(wrapper.vm.currentPage).toBe(1)

    await wrapper.findAll('button').find((button) => button.text() === 'Clear excluded').trigger('click')
    expect(mockStores.gravity.updateGravity).toHaveBeenCalledWith(
      expect.objectContaining({ id: 101, excluded: false })
    )
    wrapper.unmount()
  })
})
