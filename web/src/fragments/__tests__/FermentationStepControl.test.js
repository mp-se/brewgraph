/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import FermentationStepFragment from '../FermentationStepFragment.vue'
import { parseFermentationStepsForEditor, serializeFermentationSteps } from '@/core/fermentation/steps'

const step = (control) => ({ order: 0, name: 'Primary', type: 'Primary', temp: 20, days: 5, date: null, control })

describe('FermentationStepFragment - step control', () => {
  it('offers only Chamber and Beer, with no empty option', () => {
    const wrapper = mount(FermentationStepFragment, { props: { fermentationSteps: [step('beer')] } })
    const options = wrapper.findAll('select option')
    expect(options.map((o) => [o.attributes('value'), o.text()])).toEqual([
      ['fridge', 'Chamber'],
      ['beer', 'Beer']
    ])
  })

  it('shows Chamber for a step without a control', () => {
    const wrapper = mount(FermentationStepFragment, { props: { fermentationSteps: [step(null)] } })
    expect(wrapper.find('select').element.value).toBe('fridge')
  })

  it('preselects Chamber for a new step', async () => {
    const wrapper = mount(FermentationStepFragment, { props: { fermentationSteps: [] } })
    await wrapper.find('button').trigger('click')
    expect(wrapper.emitted('update:fermentationSteps')[0][0][0].control).toBe('fridge')
  })

  it('emits the chosen control', async () => {
    const wrapper = mount(FermentationStepFragment, { props: { fermentationSteps: [step('fridge')] } })
    await wrapper.find('select').setValue('beer')
    expect(wrapper.emitted('update:fermentationSteps')[0][0][0].control).toBe('beer')
  })
})

describe('step control normalisation', () => {
  it('parses a missing or unknown control as fridge and keeps beer', () => {
    const parsed = parseFermentationStepsForEditor([{ temp: 20 }, { control: '' }, { control: 'beer' }])
    expect(parsed.map((s) => s.control)).toEqual(['fridge', 'fridge', 'beer'])
  })

  it('serializes a missing control as fridge', () => {
    expect(JSON.parse(serializeFermentationSteps([step(undefined)]))[0].control).toBe('fridge')
  })
})
