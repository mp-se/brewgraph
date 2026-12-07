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

import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import BatchBrewfatherRefreshFragment from '../BatchBrewfatherRefreshFragment.vue'

const mocks = vi.hoisted(() => ({
  global: { disabled: false, messageSuccess: '', messageError: '' },
  config: { isTempC: true },
  brewfatherStore: { getBatchById: vi.fn() },
  batchStore: { batchList: [], patchBatchFields: vi.fn() },
  yeastStrainStore: {
    strains: [
      { id: '1', productId: 'SAFALE-US-05', name: 'Safale American US-05', laboratory: 'Fermentis' }
    ]
  }
}))

vi.mock('@/modules/pinia', () => mocks)
vi.mock('@/ui', () => ({ logDebug: vi.fn() }))

const brewfatherBatch = {
  name: 'Brewfather IPA',
  style: 'American IPA',
  brewer: 'Magnus',
  og: 1.065,
  fg: 1.012,
  ibu: 42,
  ebc: 12,
  volume: 20,
  carbonation: 2.4,
  yeasts: [
    {
      name: 'Safale American',
      laboratory: 'Fermentis',
      productId: 'US-05',
      attenuation: 81,
      minTemp: 15,
      maxTemp: 22,
      flocculation: 'Medium',
      type: 'Ale'
    },
    { name: 'Brett C', laboratory: 'Omega' }
  ]
}

const fullBatch = {
  name: 'a', style: 'b', brewer: 'c', og: 1, fg: 1, ibu: 1, ebc: 1, volume: 1, carbonationVolumes: 1,
  notes: 'n', yeast: 'y', yeastProductId: 'p', yeastAttenuationMin: 1, yeastAttenuationMax: 2,
  yeastTempMin: 1, yeastTempMax: 2, yeastFlocculation: 'low', yeastType: 'ale'
}

function mountFragment(current = {}, extra = {}) {
  return mount(BatchBrewfatherRefreshFragment, {
    props: { batchId: 'b1', brewfatherBatchId: 'bf1', current, ...extra }
  })
}

async function open(wrapper) {
  await wrapper.find('[data-testid="brewfather-refresh-button"]').trigger('click')
  await flushPromises()
}

describe('BatchBrewfatherRefreshFragment', () => {
  beforeEach(() => {
    mocks.global.messageSuccess = ''
    mocks.config.isTempC = true
    mocks.brewfatherStore.getBatchById.mockReset()
    mocks.brewfatherStore.getBatchById.mockResolvedValue({ source: brewfatherBatch, error: '' })
    mocks.batchStore.patchBatchFields.mockReset()
    mocks.batchStore.patchBatchFields.mockResolvedValue({ id: 'b1' })
  })

  it('reads the one batch by its Brewfather id and previews the fields it has empty', async () => {
    const wrapper = mountFragment({ ...fullBatch, style: '', ibu: null, yeastTempMin: null })
    expect(wrapper.find('[data-testid="brewfather-refresh-dialog"]').exists()).toBe(false)
    await open(wrapper)

    expect(mocks.brewfatherStore.getBatchById).toHaveBeenCalledWith('bf1')
    const text = wrapper.find('[data-testid="brewfather-refresh-entries"]').text()
    expect(text).toContain('American IPA')
    expect(text).toContain('42')
    expect(text).toContain('15 °C')
    expect(text).toContain('Additional yeast: Brett C (Omega)')
    expect(text).not.toContain('Brewfather IPA')
    expect(wrapper.find('[data-testid="brewfather-refresh-apply"]').exists()).toBe(true)
  })

  it('shows temperatures in the configured unit', async () => {
    mocks.config.isTempC = false
    const wrapper = mountFragment({ ...fullBatch, yeastTempMin: null })
    await open(wrapper)
    expect(wrapper.find('[data-testid="brewfather-refresh-yeastTempMin"]').text()).toBe('59 °F')
  })

  it('says nothing to update and offers no Apply when every field is set', async () => {
    const wrapper = mountFragment({ ...fullBatch, notes: 'n\nAdditional yeast: Brett C (Omega)' })
    await open(wrapper)
    expect(wrapper.find('[data-testid="brewfather-refresh-nothing"]').text()).toBe('Nothing to update')
    const apply = wrapper.find('[data-testid="brewfather-refresh-apply"]')
    expect(apply.attributes('disabled')).toBeDefined()
    expect(apply.attributes('title')).toBe('Nothing to update')
  })

  it('locks the trigger with its reason, and is enabled without one', () => {
    const locked = mountFragment({}, { reason: 'The batch is archived' })
    const trigger = locked.find('[data-testid="brewfather-refresh-button"]')
    expect(trigger.attributes('disabled')).toBeDefined()
    expect(trigger.attributes('title')).toBe('The batch is archived')
    expect(mountFragment({}).find('[data-testid="brewfather-refresh-button"]').attributes('disabled')).toBeUndefined()
  })

  it('writes only the offered fields in one update and reports them', async () => {
    const wrapper = mountFragment({ ...fullBatch, style: '', ibu: null })
    await open(wrapper)
    await wrapper.find('[data-testid="brewfather-refresh-apply"]').trigger('click')
    await flushPromises()

    expect(mocks.batchStore.patchBatchFields).toHaveBeenCalledTimes(1)
    expect(mocks.batchStore.patchBatchFields).toHaveBeenCalledWith('b1', {
      style: 'American IPA',
      ibu: 42,
      notes: 'n\nAdditional yeast: Brett C (Omega)'
    })
    const [result] = wrapper.emitted('refreshed')[0]
    expect(result.fields).toEqual({
      style: 'American IPA',
      ibu: 42,
      notes: 'n\nAdditional yeast: Brett C (Omega)'
    })
    expect(mocks.global.messageSuccess).toBe('Batch refreshed from Brewfather')
  })

  it('changes nothing on Cancel', async () => {
    const wrapper = mountFragment({ ...fullBatch, style: '' })
    await open(wrapper)
    await wrapper.find('[data-testid="brewfather-refresh-cancel"]').trigger('click')
    expect(mocks.batchStore.patchBatchFields).not.toHaveBeenCalled()
    expect(wrapper.emitted('refreshed')).toBeUndefined()
  })

  it('links a suggested strain and writes the link with the other offered fields', async () => {
    const wrapper = mountFragment({ ...fullBatch, yeastProductId: '', notes: 'n\nAdditional yeast: Brett C (Omega)' })
    await open(wrapper)
    expect(wrapper.find('[data-testid="brewfather-refresh-nothing"]').exists()).toBe(true)

    await wrapper.find('[data-testid="brewfather-refresh-suggestion"]').trigger('click')
    expect(wrapper.find('[data-testid="brewfather-refresh-yeastProductId"]').text()).toBe('SAFALE-US-05')
    await wrapper.find('[data-testid="brewfather-refresh-apply"]').trigger('click')
    await flushPromises()

    expect(mocks.batchStore.patchBatchFields).toHaveBeenCalledWith('b1', {
      yeastProductId: 'SAFALE-US-05'
    })
  })

  it('shows the failure message of a refused read and offers no Apply', async () => {
    mocks.brewfatherStore.getBatchById.mockResolvedValue({
      source: null,
      error: 'Brewfather keys are not defined, unable to fetch data.'
    })
    const wrapper = mountFragment({})
    await open(wrapper)
    expect(wrapper.find('[data-testid="brewfather-refresh-error"]').text()).toBe(
      'Brewfather keys are not defined, unable to fetch data.'
    )
    expect(wrapper.find('[data-testid="brewfather-refresh-apply"]').attributes('disabled')).toBeDefined()
  })

  it('leaves the batch unchanged when the write is refused', async () => {
    mocks.batchStore.patchBatchFields.mockResolvedValue(null)
    const wrapper = mountFragment({ ...fullBatch, style: '' })
    await open(wrapper)
    await wrapper.find('[data-testid="brewfather-refresh-apply"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('refreshed')).toBeUndefined()
    expect(mocks.global.messageSuccess).toBe('')
  })

  it('is disabled while the app is busy', () => {
    const wrapper = mount(BatchBrewfatherRefreshFragment, {
      props: { batchId: 'b1', brewfatherBatchId: 'bf1', current: {}, disabled: true }
    })
    expect(wrapper.find('[data-testid="brewfather-refresh-button"]').attributes('disabled')).toBeDefined()
  })
})
