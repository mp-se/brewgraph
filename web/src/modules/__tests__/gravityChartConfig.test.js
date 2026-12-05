/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 */

import { describe, expect, it } from 'vitest'
import { configureGravityChart } from '@/modules/gravityChartConfig'

const data = {
  gravity: [{ x: '2024-01-01T10:00:00Z', y: 1.05 }],
  temperature: [],
  chamber: [],
  battery: [],
  alcohol: [],
  velocity: [{ x: '2024-01-01T10:00:00Z', y: -12 }]
}
const stats = { date: { first: 1, last: 2 } }
const options = (velocity) => ({
  gravity: true,
  temperature: false,
  battery: false,
  alcohol: false,
  chamber: false,
  velocity
})
const makeChart = () => ({ config: { options: { scales: {} } }, data: { datasets: [] } })

describe('configureGravityChart velocity series', () => {
  it('is absent by default', () => {
    const chart = makeChart()
    configureGravityChart(chart, options(false), data, stats)

    expect(chart.data.datasets.map((d) => d.label)).toEqual(['Gravity'])
    expect(chart.config.options.scales.yVelocity).toBeUndefined()
  })

  it('is one series on a points/day secondary axis when switched on', () => {
    const chart = makeChart()
    configureGravityChart(chart, options(true), data, stats)

    const velocity = chart.data.datasets.filter((d) => d.yAxisID === 'yVelocity')
    expect(velocity.map((d) => d.label)).toEqual(['Velocity'])
    expect(velocity[0].data).toEqual(data.velocity)
    expect(chart.config.options.scales.yVelocity.position).toBe('right')
    expect(chart.config.options.scales.yVelocity.title.text).toBe('points/day')
  })

  it('draws velocity and alcohol in different colours', () => {
    const chart = makeChart()
    configureGravityChart(chart, { ...options(true), alcohol: true }, data, stats)

    const byLabel = (label) => chart.data.datasets.find((d) => d.label === label)
    expect(byLabel('Velocity').borderColor).not.toBe(byLabel('Alcohol').borderColor)
    expect(byLabel('Velocity').backgroundColor).toBe('purple')
  })

  it('drops the axis again when switched off', () => {
    const chart = makeChart()
    configureGravityChart(chart, options(true), data, stats)
    configureGravityChart(chart, options(false), data, stats)

    expect(chart.config.options.scales.yVelocity).toBeUndefined()
  })
})
