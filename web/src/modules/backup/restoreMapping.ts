/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 */

import type { ExportDocument } from './exportDocument'
import type { BrewGraphTapRecord, BrewGraphVesselRecord } from './types'
import type { DeviceAssignment } from './restoreTypes'
import { fillFormulaFromConfig } from './deviceConfigFormula'
import { VESSEL_STATUS_CLEAN } from '@/core/settings/formats'

export function mapDevicePayload(device: ExportDocument['devices'][number]): {
  payload: Record<string, unknown>
  assignment: DeviceAssignment
  /** Parts of the device's captured configuration that could not be used. */
  problems: string[]
} {
  const payload: Record<string, unknown> = { ...device, fermentationStep: [] }
  // A backup made before the formula fields existed carries them only in the captured config.
  const fill = fillFormulaFromConfig(device)
  Object.assign(payload, fill.fields)
  if (payload.collectLogs === undefined) payload.collectLogs = false
  delete payload.role
  delete payload.board
  delete payload.gyroModel
  delete payload.deviceFiltered
  delete payload.batchId
  delete payload.batchRole
  delete payload.vesselId

  return {
    payload,
    assignment: {
      batchId: device.batchId ?? null,
      batchRole: device.batchRole ?? null,
      vesselId: device.vesselId ?? null
    },
    problems: fill.problems
  }
}

export function mapDeviceAssignment(
  assignment: DeviceAssignment,
  batchIdMap: Map<string, string>,
  vesselIdMap: Map<string, string>
): Record<string, unknown> | null {
  if (!assignment.batchId && !assignment.vesselId && !assignment.batchRole) return null
  return {
    batchId: assignment.batchId ? (batchIdMap.get(assignment.batchId) ?? null) : null,
    batchRole: assignment.batchRole ?? null,
    vesselId: assignment.vesselId ? (vesselIdMap.get(assignment.vesselId) ?? null) : null
  }
}

export function mapBatchPayload(batch: ExportDocument['batches'][number]): {
  payload: Record<string, unknown>
  archived: boolean
} {
  const payload: Record<string, unknown> = { ...batch }
  const archived = batch.status === 'archived'
  if (archived) payload.status = 'fermenting'
  delete payload.id
  delete payload.gravityReadings
  delete payload.pressureReadings
  delete payload.temperatureReadings
  delete payload.fermentation
  delete payload.fermentationSteps
  delete payload.fermentationChamber
  // dryHops intentionally stays in the payload; BatchCreate persists them.
  return { payload, archived }
}

type ChipReading = { deviceChipId?: string | null }

export function mapBatchReading<T extends ChipReading>(
  reading: T,
  batchId: string,
  chipToNew: Map<string, string>
): Omit<T, 'deviceChipId'> & { batchId: string; deviceId: string | null } {
  const { deviceChipId, ...rest } = reading
  return {
    ...rest,
    batchId,
    deviceId: deviceChipId ? (chipToNew.get(deviceChipId) ?? null) : null
  }
}

export function mapTapPayload(tap: BrewGraphTapRecord): Record<string, unknown> {
  return { name: tap.name, tapNumber: tap.tapNumber, location: tap.location, notes: tap.notes }
}

export function mapVesselPayload(
  vessel: BrewGraphVesselRecord,
  batchIdMap: Map<string, string>,
  tapIdMap: Map<string, string>
): Record<string, unknown> {
  // A clean vessel is empty and unassigned; a backup that still carries a batch, tap or
  // contents on one is restored without them.
  const clean = vessel.status === VESSEL_STATUS_CLEAN
  return {
    batchId: !clean && vessel.batchId ? (batchIdMap.get(vessel.batchId) ?? null) : null,
    tapId: !clean && vessel.tapId ? (tapIdMap.get(vessel.tapId) ?? null) : null,
    vesselNumber: vessel.vesselNumber ?? null,
    vesselType: vessel.vesselType,
    name: vessel.name,
    fillDate: vessel.fillDate,
    totalVolume: vessel.totalVolume,
    volumeRemaining: clean ? 0 : vessel.volumeRemaining,
    bottleVolume: vessel.bottleVolume,
    bottleCount: vessel.bottleCount,
    bottlesRemaining: clean ? 0 : vessel.bottlesRemaining,
    status: vessel.status,
    location: vessel.location,
    notes: vessel.notes,
    beerName: vessel.beerName ?? null,
    beerStyle: vessel.beerStyle ?? null,
    beerAbv: vessel.beerAbv ?? null,
    beerIbu: vessel.beerIbu ?? null,
    beerEbc: vessel.beerEbc ?? null
  }
}

export function mapPourEvent(event: BrewGraphVesselRecord['pourEvents'][number]) {
  return {
    pourAmount: event.pourAmount,
    volumeRemaining: event.volumeRemaining,
    isManual: event.isManual ?? false,
    createdAt: event.createdAt
  }
}

export function mapVesselReading<T extends ChipReading>(
  reading: T,
  vesselId: string,
  chipToNew: Map<string, string>
): Omit<T, 'deviceChipId'> & { vesselId: string; deviceId: string | null } {
  const { deviceChipId, ...rest } = reading
  return {
    ...rest,
    vesselId,
    deviceId: deviceChipId ? (chipToNew.get(deviceChipId) ?? null) : null
  }
}
