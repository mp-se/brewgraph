/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import BatchYeastSelectorFragment from '../BatchYeastSelectorFragment.vue'
import AppButton from '@/components/AppButton.vue'
import AppSelect from '@/ui/AppSelect.vue'
import { AppInputNumber } from '@/ui'

const STRAINS = [
  {
    id: 'white-labs-wlp001', productId: 'WLP001', name: 'California Ale', laboratory: 'White Labs',
    attenuationMin: 73, attenuationMax: 80, tempMinC: 20, tempMaxC: 24, flocculation: 'medium', type: 'ale'
  },
  { id: 'wyeast-1056', productId: '1056', name: 'American Ale', laboratory: 'Wyeast' },
  {
    id: 'lallemand-diamond', productId: 'DIAMOND-LAGER-YEAST', name: 'LalBrew Diamond',
    laboratory: 'Lallemand', attenuationMin: 80, attenuationMax: 84, tempMinC: 10, tempMaxC: 15,
    flocculation: 'very_high', type: 'lager'
  },
  { id: 'fermentis-us-05', productId: 'SAFALE-US-05', name: 'SafAle American', laboratory: 'Fermentis' },
  { id: 'lallemand-novalager', productId: 'LALBREW-NOVALAGER', name: 'LalBrew NovaLager', laboratory: 'Lallemand' }
]

const mocks = vi.hoisted(() => ({
  global: { disabled: false },
  config: { isTempC: true },
  batchStore: { batchList: [] },
  yeastStrainStore: { strains: [] }
}))

vi.mock('@/modules/pinia', () => ({
  global: mocks.global,
  config: mocks.config,
  batchStore: mocks.batchStore,
  yeastStrainStore: mocks.yeastStrainStore
}))
vi.mock('@/ui', async (importOriginal) => ({ ...(await importOriginal()), logDebug: vi.fn() }))

Element.prototype.scrollTo = () => {}

let wrapper

function mountFragment(props = {}) {
  mocks.yeastStrainStore.strains = STRAINS
  wrapper = mount(BatchYeastSelectorFragment, {
    attachTo: document.body,
    props: { yeast: '', yeastProductId: '', ...props },
    global: { components: { AppButton, AppSelect, AppInputNumber } }
  })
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
  mocks.batchStore.batchList = []
  mocks.config.isTempC = true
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

  it('finds a strain by a multi-word query', async () => {
    mountFragment()
    await search('safale american')
    const rows = [...document.body.querySelectorAll('.q-item')]
    expect(rows).toHaveLength(1)
    expect(rows[0].querySelector('strong').textContent).toBe('SAFALE-US-05')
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

  it('copies the chosen strain profile into the batch', async () => {
    mountFragment()
    await search('california')
    document.body.querySelector('.q-item').click()
    await flushPromises()
    expect(wrapper.emitted('update:yeastAttenuationMin')[0]).toEqual([73])
    expect(wrapper.emitted('update:yeastAttenuationMax')[0]).toEqual([80])
    expect(wrapper.emitted('update:yeastTempMin')[0]).toEqual([20])
    expect(wrapper.emitted('update:yeastTempMax')[0]).toEqual([24])
    expect(wrapper.emitted('update:yeastFlocculation')[0]).toEqual(['medium'])
    expect(wrapper.emitted('update:yeastType')[0]).toEqual(['ale'])
  })

  it('filters the list to the source manufacturer', async () => {
    mountFragment({ sourceManufacturer: 'Wyeast Labs' })
    await search('ale')
    const rows = [...document.body.querySelectorAll('.q-item')]
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('American Ale')
  })

  describe('while the yeast is not linked', () => {
    it('says so and offers the strain suggested by the source name', () => {
      mountFragment({
        yeast: 'Diamond Lager',
        sourceManufacturer: 'Lallemand (LalBrew)',
        sourceName: 'Diamond Lager'
      })
      expect(wrapper.find('[data-testid="yeast-unlinked"]').text()).toContain(
        'Not linked to the yeast library'
      )
      const suggestions = wrapper.findAll('[data-testid="yeast-suggestion"]')
      expect(suggestions).toHaveLength(1)
      expect(suggestions[0].text()).toContain('LalBrew Diamond')
    })

    it('links with one click, keeps the text and copies the profile', async () => {
      mountFragment({ yeast: 'Diamond Lager', sourceManufacturer: 'Lallemand', sourceName: 'Diamond Lager' })
      await wrapper.find('[data-testid="yeast-suggestion"]').trigger('click')
      expect(wrapper.emitted('update:yeastProductId')[0]).toEqual(['DIAMOND-LAGER-YEAST'])
      expect(wrapper.emitted('update:yeast')).toBeUndefined()
      expect(wrapper.emitted('update:yeastAttenuationMin')[0]).toEqual([80])
      expect(wrapper.emitted('update:yeastType')[0]).toEqual(['lager'])
    })

    it('offers the strain of an own batch with the same yeast text first', () => {
      mocks.batchStore.batchList = [{ yeast: 'My House Yeast', yeastProductId: 'WLP001' }]
      mountFragment({ yeast: 'My House Yeast' })
      expect(wrapper.find('[data-testid="yeast-suggestion"]').text()).toContain('California Ale')
    })

    it('lists the suggested strain first when the dropdown is opened', async () => {
      mountFragment({ yeast: 'NovaLager' })
      await wrapper.find('.q-field__control').trigger('click')
      await new Promise((resolve) => setTimeout(resolve, 300))
      await flushPromises()
      const rows = [...document.body.querySelectorAll('.q-item')]
      expect(rows.length).toBeGreaterThan(1)
      expect(rows[0].querySelector('strong').textContent).toBe('LALBREW-NOVALAGER')
    })

    it('shows no hint once linked, and none without yeast text', () => {
      mountFragment({ yeast: 'California Ale', yeastProductId: 'WLP001' })
      expect(wrapper.find('[data-testid="yeast-unlinked"]').exists()).toBe(false)
      wrapper.unmount()
      mountFragment()
      expect(wrapper.find('[data-testid="yeast-unlinked"]').exists()).toBe(false)
    })
  })

  describe('profile fields', () => {
    it('shows the profile and the temperatures in the user unit', () => {
      mocks.config.isTempC = false
      mountFragment({ yeastTempMin: 10, yeastTempMax: 20, yeastAttenuationMin: 75 })
      const inputs = wrapper.findAll('[data-testid="yeast-profile"] input')
      expect(inputs[0].element.value).toBe('75')
      expect(inputs[2].element.value).toBe('50')
      expect(inputs[3].element.value).toBe('68')
      expect(wrapper.find('[data-testid="yeast-profile"]').text()).toContain('°F')
    })

    it('stores an edited Fahrenheit temperature as Celsius', async () => {
      mocks.config.isTempC = false
      mountFragment({ yeastTempMin: 10 })
      await wrapper.findAll('[data-testid="yeast-profile"] input')[2].setValue('59')
      expect(wrapper.emitted('update:yeastTempMin')[0]).toEqual([15])
    })

    it('edits flocculation and type, and clears them to null', async () => {
      mountFragment({ yeastFlocculation: 'low', yeastType: 'ale' })
      const [flocculation, type] = wrapper.findAll('[data-testid="yeast-profile"] select')
      expect(flocculation.element.value).toBe('low')
      await flocculation.setValue('very_high')
      await type.setValue('')
      expect(wrapper.emitted('update:yeastFlocculation')[0]).toEqual(['very_high'])
      expect(wrapper.emitted('update:yeastType')[0]).toEqual([null])
    })
  })
})
