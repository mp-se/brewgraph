/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import BatchYeastSelectorFragment from '../BatchYeastSelectorFragment.vue'

const STRAINS = [
  { id: 1, productId: 'WLP001', name: 'California Ale', laboratory: 'White Labs' },
  { id: 2, productId: '1056', name: 'American Ale', laboratory: 'Wyeast' }
]

const mocks = vi.hoisted(() => ({
  global: { disabled: false },
  yeastStrainStore: { search: vi.fn() }
}))

vi.mock('@/modules/pinia', () => ({ global: mocks.global, yeastStrainStore: mocks.yeastStrainStore }))
vi.mock('@/ui', () => ({ logDebug: vi.fn() }))

Element.prototype.scrollTo = () => {}

let wrapper

function mountFragment(props = {}) {
  mocks.yeastStrainStore.search.mockImplementation((q) =>
    STRAINS.filter((s) => `${s.productId} ${s.name} ${s.laboratory}`.toLowerCase().includes(q.toLowerCase())))
  wrapper = mount(BatchYeastSelectorFragment, { attachTo: document.body, props: { yeast: '', yeastProductId: '', ...props } })
  return wrapper
}

async function search(text) {
  await wrapper.find('.q-field__control').trigger('click')
  await wrapper.find('input').setValue(text)
  await new Promise((resolve) => setTimeout(resolve, 300))
  await flushPromises()
}

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

describe('BatchYeastSelectorFragment', () => {
  it('exposes the shared autocomplete under the yeast test id', () => {
    mountFragment()
    expect(wrapper.find('[data-testid="yeast-autocomplete"]').exists()).toBe(true)
    expect(wrapper.find('label').text()).toBe('Yeast')
  })

  it('shows code, name and laboratory per match', async () => {
    mountFragment()
    await search('wyeast')
    const rows = [...document.body.querySelectorAll('.q-item')]
    expect(rows).toHaveLength(1)
    expect(rows[0].querySelector('strong').textContent).toBe('1056')
    expect(rows[0].textContent).toContain('American Ale')
    expect(rows[0].textContent).toContain('Wyeast')
  })

  it('emits the yeast name and the product id of the chosen strain', async () => {
    mountFragment()
    await search('california')
    document.body.querySelector('.q-item').click()
    await flushPromises()
    expect(wrapper.emitted('update:yeast')[0]).toEqual(['California Ale'])
    expect(wrapper.emitted('update:yeastProductId')[0]).toEqual(['WLP001'])
  })

  it('shows the strain name and product id of an existing selection', () => {
    mountFragment({ yeast: 'California Ale', yeastProductId: 'WLP001' })
    expect(wrapper.find('input').element.value).toBe('California Ale')
    expect(wrapper.text()).toContain('ID: WLP001')
  })

  it('shows "No strains found" when nothing matches', async () => {
    mountFragment()
    await search('zzz')
    expect(document.body.textContent).toContain('No strains found')
  })

  it('clears both values', async () => {
    mountFragment({ yeast: 'California Ale', yeastProductId: 'WLP001' })
    wrapper.findComponent({ name: 'QSelect' }).vm.$emit('update:modelValue', null)
    await flushPromises()
    expect(wrapper.emitted('update:yeast')[0]).toEqual([''])
    expect(wrapper.emitted('update:yeastProductId')[0]).toEqual([''])
  })

  it('is disabled with the form', () => {
    mocks.global.disabled = true
    mountFragment()
    expect(wrapper.find('input').attributes('disabled')).toBeDefined()
    mocks.global.disabled = false
  })
})
