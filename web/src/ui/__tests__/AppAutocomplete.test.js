/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import AppAutocomplete from '@/ui/AppAutocomplete.vue'

const OPTIONS = [
  { id: 'a1', name: 'American Ale', lab: 'Wyeast' },
  { id: 'b2', name: 'Belgian Saison', lab: 'White Labs' },
  { id: 'c3', name: 'California Lager', lab: 'Wyeast' }
]

let wrapper

// jsdom has no layout engine; the popup's scroll container only needs the method to exist.
Element.prototype.scrollTo = () => {}

function mountIt(props = {}, slots = {}) {
  wrapper = mount(AppAutocomplete, {
    attachTo: document.body,
    props: { modelValue: null, options: OPTIONS, valueKey: 'id', labelKey: 'name', label: 'Strain', ...props },
    slots
  })
  return wrapper
}

const items = () => [...document.body.querySelectorAll('.q-item')]

async function type(text) {
  const input = wrapper.find('input')
  await wrapper.find('.q-field__control').trigger('click')
  await flushPromises()
  await input.setValue(text)
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 300))
  await flushPromises()
}

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

describe('AppAutocomplete', () => {
  it('labels the field and exposes a combobox with a test id', () => {
    mountIt({ testId: 'strain' })
    const input = wrapper.find('input')
    expect(wrapper.find('label').text()).toBe('Strain')
    expect(wrapper.find('label').attributes('for')).toBe(input.attributes('id'))
    expect(input.attributes('role')).toBe('combobox')
    expect(wrapper.find('[data-testid="strain"]').exists()).toBe(true)
  })

  it('filters the options by the typed text', async () => {
    mountIt()
    await type('saison')
    expect(items().map((i) => i.textContent.trim())).toEqual(['Belgian Saison'])
  })

  it('uses the search function and caps the visible results', async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, name: `Strain ${i}` }))
    mountIt({ options: [], search: () => many, maxResults: 20 })
    await type('s')
    expect(items()).toHaveLength(20)
  })

  it('renders the option slot', async () => {
    mountIt({}, { option: '<template #option="{ option }"><b class="code">{{ option.id }}</b></template>' })
    await type('ale')
    expect(document.body.querySelector('.q-item .code').textContent).toBe('a1')
  })

  it('emits the chosen option when clicked', async () => {
    mountIt()
    await type('lager')
    items()[0].click()
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')[0][0]).toEqual(OPTIONS[2])
  })

  it('selects with the keyboard: arrows move, Enter chooses', async () => {
    mountIt()
    await type('')
    const input = wrapper.find('input')
    await input.trigger('keydown', { key: 'ArrowDown', keyCode: 40 })
    await input.trigger('keydown', { key: 'ArrowDown', keyCode: 40 })
    await input.trigger('keydown', { key: 'Enter', keyCode: 13 })
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')[0][0]).toEqual(OPTIONS[1])
  })

  it('closes the list on Escape without selecting', async () => {
    mountIt()
    await type('a')
    expect(items().length).toBeGreaterThan(0)
    for (const eventType of ['keydown', 'keyup']) {
      wrapper.find('input').element.dispatchEvent(new KeyboardEvent(eventType, { key: 'Escape', keyCode: 27, bubbles: true }))
    }
    await flushPromises()
    expect(wrapper.find('input').attributes('aria-expanded')).toBe('false')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('shows the empty-state text when nothing matches', async () => {
    mountIt({ emptyText: 'No strains found' })
    await type('zzz')
    expect(document.body.textContent).toContain('No strains found')
  })

  it('shows the selected label and emits null when cleared', async () => {
    mountIt({ modelValue: OPTIONS[0], clearable: true })
    expect(wrapper.find('input').element.value).toBe('American Ale')
    await wrapper.find('.q-field__append .q-icon, .q-field__append [role="button"], .q-field__append i').trigger('click')
    expect(wrapper.emitted('update:modelValue')[0][0]).toBeNull()
  })

  it('disables the control', () => {
    mountIt({ disabled: true })
    expect(wrapper.find('input').attributes('disabled')).toBeDefined()
  })

  it('gives the popup the opaque themed surface', async () => {
    mountIt()
    await type('a')
    expect(document.body.querySelector('.app-autocomplete__menu')).not.toBeNull()
    const css = readFileSync('src/styles/app-theme.css', 'utf8')
    expect(css).toMatch(/\.app-autocomplete__menu\s*\{[^}]*background:\s*var\(--bg-elevated\)/)
  })
})
