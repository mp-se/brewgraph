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

// The vessel form's own beer fields, through the real input components (nothing stubbed).
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import VesselView from '../VesselView.vue'
import { StorageVessel } from '@/modules/classes'
import { AppInputNumber, AppSelect, AppTextInput } from '@/ui'

const { mockRoute, globalMock, vesselStoreMock, batchStoreMock, deviceStoreMock } = vi.hoisted(
  () => ({
    mockRoute: { params: { id: 'vessel-1' }, query: {} },
    globalMock: {
      disabled: false,
      clearMessages: vi.fn(),
      messageSuccess: '',
      messageError: '',
      vesselChanged: false,
      updatedVesselData: 0
    },
    vesselStoreMock: { vesselList: [], getVessel: vi.fn(), addVessel: vi.fn(), updateVessel: vi.fn() },
    batchStoreMock: {
      batchList: [{ id: 'batch-1', name: 'Batch 1' }],
      getBatchList: vi.fn().mockResolvedValue([])
    },
    deviceStoreMock: { devices: [], updateDevice: vi.fn() }
  })
)

vi.mock('pinia', () => ({ storeToRefs: () => ({ updatedVesselData: ref(0) }) }))
vi.mock('vue-router', () => ({ useRoute: () => mockRoute }))
vi.mock('@/modules/pinia', () => ({
  global: globalMock,
  vesselStore: vesselStoreMock,
  batchStore: batchStoreMock,
  deviceStore: deviceStoreMock,
  pourStore: { recordPour: vi.fn(), recordBottlePour: vi.fn() },
  config: { isTempC: true, isPressurePSI: false, isPressureBAR: false }
}))
vi.mock('@/modules/router', () => ({
  default: { currentRoute: { value: mockRoute }, push: vi.fn() }
}))

const vesselFor = (overrides = {}) =>
  new StorageVessel({
    id: 'vessel-1',
    name: 'Keg 1',
    vesselType: 'keg',
    status: 'filled',
    fillDate: '2026-01-01',
    totalVolume: 19,
    volumeRemaining: 19,
    ...overrides
  })

const mountForm = async () => {
  const wrapper = mount(VesselView, {
    global: {
      stubs: { 'router-link': true },
      components: { AppInputNumber, AppSelect, AppTextInput }
    }
  })
  await vi.waitUntil(() => wrapper.vm.vessel != null)
  await flushPromises()
  return wrapper
}

const field = (wrapper, testid) => wrapper.find(`[data-testid="${testid}"]`)

describe('VesselView own beer information', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    globalMock.disabled = false
    mockRoute.params = { id: 'vessel-1' }
    vesselStoreMock.vesselList = []
  })

  it('edits the own beer fields of a vessel without a batch and sends them on save', async () => {
    vesselStoreMock.vesselList = [vesselFor()]
    vesselStoreMock.updateVessel.mockImplementation(async (v) => v)
    const wrapper = await mountForm()

    for (const id of ['name', 'style', 'abv', 'ibu', 'ebc']) {
      expect(field(wrapper, `vessel-beer-${id}`).attributes('disabled')).toBeUndefined()
    }
    expect(wrapper.find('[data-testid="vessel-beer-source"]').exists()).toBe(false)

    await wrapper.find('input[data-testid="vessel-beer-name"]').setValue('House Lager')
    await wrapper.find('input[data-testid="vessel-beer-style"]').setValue('Helles')
    await wrapper.find('input[data-testid="vessel-beer-abv"]').setValue('4.9')

    expect(wrapper.vm.vesselChanged()).toBe(true)
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(vesselStoreMock.updateVessel).toHaveBeenCalledTimes(1)
    const sent = vesselStoreMock.updateVessel.mock.calls[0][0].toJson()
    expect(sent).toMatchObject({
      beerName: 'House Lager',
      beerStyle: 'Helles',
      beerAbv: 4.9,
      beerIbu: null,
      beerEbc: null
    })
  })

  it('locks the own beer fields with a reason while a batch is linked and names the batch', async () => {
    vesselStoreMock.vesselList = [
      vesselFor({ batchId: 'batch-1', beerName: 'Kept for later', beerAbv: 4.1 })
    ]
    const wrapper = await mountForm()

    for (const id of ['name', 'style', 'abv', 'ibu', 'ebc']) {
      expect(wrapper.find(`input[data-testid="vessel-beer-${id}"]`).attributes('disabled')).toBeDefined()
    }
    expect(wrapper.text()).toContain('Linked to a batch')
    expect(wrapper.find('[data-testid="vessel-beer-source"]').text()).toBe(
      'Beer information comes from batch Batch 1.'
    )
    // Stored own values are kept in the form, not cleared.
    expect(wrapper.vm.vessel.beerName).toBe('Kept for later')
    expect(wrapper.vm.vessel.toJson()).toMatchObject({ beerName: 'Kept for later', beerAbv: 4.1 })
  })

  it('makes a clean new vessel filled once it is given a beer name', async () => {
    mockRoute.params = { id: 'new' }
    const wrapper = await mountForm()
    expect(wrapper.vm.vessel.status).toBe('clean')

    await wrapper.find('input[data-testid="vessel-beer-name"]').setValue('House Lager')

    expect(wrapper.vm.vessel.status).toBe('filled')
    expect(wrapper.vm.vessel.toJson()).toMatchObject({ beerName: 'House Lager', batchId: null })
  })
})
