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

// deps ../DeviceChamberBlock.vue ../ChamberStatusLine.vue

import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import DeviceChamberBlock from '../DeviceChamberBlock.vue'

vi.mock('@/modules/utils', () => ({
  getFormattedTemperature: (t) => `${Number(t).toFixed(1)} °C`
}))

const RouterLinkStub = {
  props: ['to'],
  template: '<a class="router-link-stub" :data-to="JSON.stringify(to)"><slot /></a>'
}

const render = (props) =>
  mount(DeviceChamberBlock, { props, global: { stubs: { 'router-link': RouterLinkStub } } })

const active = {
  id: 'b1',
  name: 'Pale Ale',
  chamberControlActive: true,
  chamberStatus: {
    mode: 'F',
    targetTemperature: 12,
    reason: 'controlling',
    stepId: 's1',
    stepNumber: 1,
    stepCount: 3,
    dayOfStep: 2
  }
}

describe('DeviceChamberBlock', () => {
  it('shows the shared status line and a link to the batch while control is active', () => {
    const wrapper = render({ batch: active, steps: [{ id: 's1', name: 'Primary', days: 2 }] })
    expect(wrapper.find('[data-test="chamber-status-text"]').text()).toBe(
      'Chamber control: ON — Step 1 of 3 (Primary), day 2 of 2, target 12.0 °C, mode Chamber'
    )
    const link = wrapper.find('[data-test="chamber-batch-link"]')
    expect(link.text()).toBe('Pale Ale')
    expect(JSON.parse(link.attributes('data-to'))).toEqual({ name: 'batch', params: { id: 'b1' } })
  })

  it('says control is off and links to the batch', () => {
    const wrapper = render({ batch: { ...active, chamberControlActive: false, chamberStatus: null } })
    expect(wrapper.find('[data-test="chamber-off"]').text()).toContain(
      'Chamber control is off for Pale Ale. Activate it on the batch page.'
    )
    expect(wrapper.find('[data-test="chamber-status-text"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="chamber-batch-link"]').exists()).toBe(true)
  })

  it('says the controller is not linked when there is no batch', () => {
    const wrapper = render({ batch: null })
    expect(wrapper.find('[data-test="chamber-no-batch"]').text()).toContain(
      'not linked to a batch'
    )
    expect(wrapper.text()).toContain('The controller gets the target of the current step')
  })
})
