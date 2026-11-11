/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { tempToC, tempToF } from '../calculations/units'

export interface EditorFermentationStep {
  order: number
  name: string
  type: string
  temp: number
  days: number
  date: string | null
  control?: string
}

export interface FermentationStepOptions {
  /** Editor input/output temperatures are Fahrenheit; storage remains Celsius. */
  usesFahrenheit?: boolean
}

/** A step's control is the chamber air (`fridge`, the default) or the beer probe (`beer`). */
export const stepControl = (control: unknown): 'fridge' | 'beer' => (control === 'beer' ? 'beer' : 'fridge')

const useFahrenheit = (options: FermentationStepOptions) => options.usesFahrenheit === true

export function parseFermentationStepsForEditor(
  stepsRaw: unknown,
  options: FermentationStepOptions = {}
): EditorFermentationStep[] {
  if (!stepsRaw) return []

  try {
    const parsed = typeof stepsRaw === 'string' ? JSON.parse(stepsRaw) : stepsRaw
    if (!Array.isArray(parsed)) return []
    return parsed.map((step, index) => ({
      order: step.order ?? index,
      name: step.name ?? `Step ${index + 1}`,
      type: step.type ?? 'Hold',
      temp: useFahrenheit(options)
        ? Number(tempToF(Number(step.temp ?? 20)).toFixed(1))
        : Number(step.temp ?? 20),
      days: Number(step.days ?? 1),
      date: step.date ?? '',
      control: stepControl(step.control)
    }))
  } catch {
    return []
  }
}

export function stepsInCelsius(
  steps: readonly EditorFermentationStep[],
  options: FermentationStepOptions = {}
): EditorFermentationStep[] {
  if (!Array.isArray(steps)) return []
  return useFahrenheit(options) ? steps.map((step) => ({ ...step, temp: tempToC(step.temp) })) : [...steps]
}

function normalizeStep(step: EditorFermentationStep, index: number) {
  return {
    order: step.order ?? index,
    name: step.name ?? `Step ${index + 1}`,
    type: step.type ?? '',
    temp: Number(step.temp ?? 20),
    days: Number(step.days ?? 1),
    date: typeof step.date === 'string' && step.date.trim() ? step.date : null,
    control: stepControl(step.control)
  }
}

export function serializeFermentationSteps(
  steps: readonly EditorFermentationStep[],
  options: FermentationStepOptions = {}
): string {
  const normalized = stepsInCelsius(steps, options).map(normalizeStep)
  return normalized.length > 0 ? JSON.stringify(normalized) : ''
}

export function fermentationStepsPayload(
  batchId: string,
  steps: readonly EditorFermentationStep[],
  options: FermentationStepOptions = {}
) {
  return stepsInCelsius(steps, options).map((step, index) => ({
    ...normalizeStep({ ...step, order: index }, index),
    batchId
  }))
}
