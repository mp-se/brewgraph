/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { abv, gravityToPlato, tempToF } from '../calculations/units'
import type { NumericPoint } from '../calculations/movingAverage'

export interface GravitySeriesReading {
  created: string | Date
  gravity: number | null
  battery?: number | null
  temperature?: number | null
  chamberTemperature?: number | null
  velocity?: number | null
}

/** Readings that carry a gravity; a device that omitted it leaves a gap, not a zero. */
function withGravity(
  readings: GravitySeriesReading[]
): (GravitySeriesReading & { gravity: number })[] {
  return readings.filter(
    (reading): reading is GravitySeriesReading & { gravity: number } => reading.gravity !== null
  )
}

export function gravityPoints(
  readings: GravitySeriesReading[],
  useSpecificGravity: boolean,
  toPlato: (specificGravity: number) => number = gravityToPlato
): NumericPoint<string | Date>[] {
  return withGravity(readings).map((reading) => ({
    x: reading.created,
    y: Number((useSpecificGravity ? reading.gravity : toPlato(reading.gravity)).toFixed(4))
  }))
}

export function temperaturePoints(
  readings: GravitySeriesReading[],
  useCelsius: boolean,
  toFahrenheit: (celsius: number) => number = tempToF
): NumericPoint<string | Date>[] {
  return readings
    .filter((reading) => reading.temperature !== null && reading.temperature !== undefined)
    .map((reading) => ({
      x: reading.created,
      y: Number((useCelsius ? reading.temperature! : toFahrenheit(reading.temperature!)).toFixed(2))
    }))
}

export function alcoholPoints(
  readings: GravitySeriesReading[],
  calculateAbv: (originalGravity: number, finalGravity: number) => number = abv
): NumericPoint<string | Date>[] {
  const measured = withGravity(readings)
  const originalGravity = Math.max(...measured.map((reading) => reading.gravity))
  return measured.map((reading) => ({
    x: reading.created,
    y: Number(calculateAbv(originalGravity, reading.gravity).toFixed(2))
  }))
}

/** The stored velocity of each reading that carries one (reported or calculated by the server). */
export function gravityVelocityPoints(
  readings: GravitySeriesReading[]
): NumericPoint<string | Date>[] {
  return readings
    .filter((reading) => reading.velocity !== null && reading.velocity !== undefined)
    .map((reading) => ({ x: new Date(reading.created), y: reading.velocity as number }))
}
