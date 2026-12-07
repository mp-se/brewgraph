/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import BatchEditorActions from '../BatchEditorActions.vue'

function mountActions(props = {}) {
  return mount(BatchEditorActions, {
    props,
    global: {
      stubs: {
        'app-button': {
          props: { variant: String, dense: Boolean },
          template: '<button v-bind="$attrs" :class="[\'app-button\', variant && `app-button--${variant}`, dense && \'app-button--dense\']"><slot /></button>'
        },
        'router-link': { template: '<a><slot /></a>' },
        'q-icon': true,
        BatchBeerXmlImportFragment: true,
        BatchBrewfatherLinkFragment: true,
        BatchBrewfatherRefreshFragment: true
      }
    }
  })
}

describe('BatchEditorActions', () => {
  it('disables save until the batch is changed, named and active', () => {
    const wrapper = mountActions({ batchName: 'Test', hasChanges: false })
    expect(wrapper.find('button[type="submit"]').attributes('disabled')).toBeDefined()

    const changed = mountActions({ batchName: 'Test', hasChanges: true })
    expect(changed.find('button[type="submit"]').attributes('disabled')).toBeUndefined()
    expect(mountActions({ batchName: 'Test', hasChanges: true, isArchived: true })
      .find('button[type="submit"]').attributes('disabled')).toBeDefined()
  })

  it('shows lifecycle actions for the current batch state', async () => {
    const wrapper = mountActions({ batchName: 'Test', hasChanges: true })
    const archiveButton = wrapper.findAll('button').find(button => button.text().trim() === 'Archive')
    await archiveButton.trigger('click')
    expect(wrapper.emitted('archive')).toHaveLength(1)

    const archived = mountActions({ batchName: 'Test', isArchived: true })
    const labels = archived.findAll('button').map(button => button.text().trim())
    expect(labels).toContain('Un-archive')
    expect(labels).not.toContain('Archive')
  })

  it('always shows Refresh from Brewfather, locked with a reason unless the batch is saved, active and linked', () => {
    const refresh = (props) => {
      const stub = mountActions({ batchName: 'T', batchId: 'b1', ...props })
        .findComponent({ name: 'BatchBrewfatherRefreshFragment' })
      expect(stub.exists()).toBe(true)
      return stub.props('reason')
    }
    expect(refresh({ brewfatherBatchId: 'bf1' })).toBe('')
    expect(refresh({ brewfatherBatchId: '' })).toBe('The batch is not linked to Brewfather')
    expect(refresh({ brewfatherBatchId: 'bf1', isNew: true })).toBe('Save the batch first')
    expect(refresh({ brewfatherBatchId: 'bf1', isArchived: true })).toBe('The batch is archived')
  })

  it('locks Archive on a new batch and Fermentation Control until it can be opened, each with a reason', () => {
    const fresh = mountActions({ batchName: 'T', isNew: true })
    const archive = fresh.get('[data-testid="batch-archive-button"]')
    expect(archive.attributes('disabled')).toBeDefined()
    expect(archive.attributes('title')).toBe('Save the batch first')

    const noChamber = mountActions({ batchName: 'T', batchId: 'b1' })
    const control = noChamber.get('[data-testid="batch-fermentation-control-button"]')
    expect(control.attributes('disabled')).toBeDefined()
    expect(control.attributes('title')).toBe('Needs a chamber device and fermentation steps')
    expect(noChamber.get('[data-testid="batch-locked-hints"]').text()).toContain('Fermentation Control: Needs a chamber device')

    const unsaved = mountActions({ batchName: 'T', batchId: 'b1', canFermentationControl: true, fermentationControlDisabled: true })
    expect(unsaved.get('[data-testid="batch-fermentation-control-button"]').attributes('title')).toBe('Save or discard your changes first')

    const ready = mountActions({ batchName: 'T', batchId: 'b1', canFermentationControl: true })
    expect(ready.get('[data-testid="batch-fermentation-control-button"]').attributes('disabled')).toBeUndefined()
    expect(ready.find('[data-testid="batch-archive-button"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps Save and Cancel in the primary group and everything else in the labelled secondary group', () => {
    const wrapper = mountActions({ batchName: 'Test', canFermentationControl: true, batchId: 'b1' })
    const labels = (selector) => wrapper.get(selector).findAll('button').map(b => b.text().trim())
    expect(labels('[data-testid="batch-primary-actions"]')).toEqual(['Save', 'Cancel'])
    const secondary = wrapper.get('[data-testid="batch-secondary-actions"]')
    expect(secondary.text()).toContain('Import and status')
    expect(labels('[data-testid="batch-secondary-actions"]')).toEqual(['Archive', 'Fermentation Control'])
    expect(secondary.text()).not.toContain('Export')
    expect(secondary.findAll('button').every(b => b.classes().includes('app-button--outline-secondary'))).toBe(true)
    expect(secondary.findComponent({ name: 'BatchBeerXmlImportFragment' }).exists()
      || secondary.html().includes('batch-beer-xml-import-fragment-stub')).toBe(true)
  })
})
