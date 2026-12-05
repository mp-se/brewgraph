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

// deps ../ChamberStatusLine.vue

import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import ChamberStatusLine from '../ChamberStatusLine.vue'

vi.mock('@/modules/utils', () => ({
  getFormattedTemperature: (t) => `${Number(t).toFixed(1)} °C`
}))

const status = (overrides = {}) => ({
  mode: 'F',
  targetTemperature: 12,
  tempUnits: 'C',
  reason: 'controlling',
  stepId: 's2',
  stepNumber: 2,
  stepCount: 3,
  dayOfStep: 2,
  ...overrides
})

const steps = [{ id: 's2', name: 'Primary', days: 2 }]

const textOf = (props) => mount(ChamberStatusLine, { props }).text()

describe('ChamberStatusLine', () => {
  it('words a controlling status with the step name and length', () => {
    expect(textOf({ status: status(), steps })).toBe(
      'Chamber control: ON — Step 2 of 3 (Primary), day 2 of 2, target 12.0 °C, mode Chamber'
    )
  })

  it('leaves out the step name and length when the step is not known', () => {
    expect(textOf({ status: status() })).toBe(
      'Chamber control: ON — Step 2 of 3, day 2, target 12.0 °C, mode Chamber'
    )
  })

  it('names mode Beer for a beer-controlled step', () => {
    expect(textOf({ status: status({ mode: 'B' }), steps })).toContain('mode Beer')
  })

  it.each([
    ['no_chamber_controller', 'no chamber controller is selected on the batch'],
    ['not_accepting_ingest', 'the batch does not accept readings'],
    ['no_step_today', 'no step covers today'],
    ['something_new', 'something_new']
  ])('words the reason %s', (reason, wording) => {
    expect(textOf({ status: status({ mode: 'R', reason }), steps })).toBe(
      `Chamber control: ON — the controller gets no target (mode R): ${wording}`
    )
  })

  it('waits for the status when the batch carries none', () => {
    expect(textOf({ status: null })).toBe('Chamber control: ON — waiting for the status')
  })
})
