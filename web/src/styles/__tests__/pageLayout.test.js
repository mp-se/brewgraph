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

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const css = read('../app-theme.css')

const ruleBody = (selector) => {
  const escaped = selector.replace(/[.\\[\]()>*+]/g, '\\$&')
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`))
  return match ? match[1] : ''
}

const FORM_VIEWS = [
  'DeviceView',
  'DeviceGravityFormulaView',
  'BatchView',
  'VesselView',
  'TapView',
  'SettingsView',
  'BackupView',
  'IntegrationsView'
]

const WIDE_VIEWS = [
  'HomeView',
  'BatchListView',
  'DeviceListView',
  'VesselListView',
  'TapListView',
  'BatchGravityGraphView',
  'BatchPressureGraphView',
  'BatchTempChartView'
]

describe('page width container', () => {
  it('is wide by default and centred', () => {
    const body = ruleBody('.app-page')
    expect(body).toMatch(/max-width:\s*2400px/)
    expect(body).toMatch(/margin:\s*0 auto/)
    expect(body).toMatch(/padding:\s*12px/)
  })

  it('caps form pages at 1140px with a modifier', () => {
    expect(ruleBody('.app-page.app-page--form')).toMatch(/max-width:\s*1140px/)
  })

  it('uses 16px side padding from sm', () => {
    expect(css).toMatch(/@media \(min-width: 600px\)\s*\{\s*\.app-page \{ padding: 16px; \}/)
  })

  it.each(FORM_VIEWS)('%s is a form page', (name) => {
    expect(read(`../../views/${name}.vue`)).toMatch(/class="app-page app-page--form"/)
  })

  it.each(WIDE_VIEWS)('%s is a wide page', (name) => {
    const source = read(`../../views/${name}.vue`)
    expect(source).toMatch(/class="app-page/)
    expect(source).not.toMatch(/app-page--form/)
  })

  it('no screen sets its own max-width on the page container', () => {
    expect(read('../../views/HomeView.vue')).not.toMatch(/max-width/)
  })
})

describe('home card grid', () => {
  it('follows the breakpoints: 1, 2, 3, 4 and 5 columns', () => {
    expect(ruleBody('.home-grid')).toMatch(/display:\s*grid/)
    expect(ruleBody('.home-grid')).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)/)
    const columnsAt = (px) => {
      const m = css.match(
        new RegExp(`@media \\(min-width: ${px}px\\)\\s*\\{\\s*\\.home-grid \\{[^}]*repeat\\((\\d),`)
      )
      return m ? Number(m[1]) : null
    }
    expect(columnsAt(1024)).toBe(2)
    expect(columnsAt(1440)).toBe(3)
    expect(columnsAt(1920)).toBe(4)
    expect(columnsAt(2400)).toBe(5)
  })

  it.each([
    '../../views/HomeView.vue',
    '../../components/HomeSystemStatusCards.vue',
    '../../fragments/LatestReadingsFragment.vue'
  ])('%s has no ad-hoc column classes on cards', (file) => {
    expect(read(file)).not.toMatch(/class="col-md-4"/)
  })
})
