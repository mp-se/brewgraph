/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 * BrewGraph — https://github.com/mp-se/brewgraph
 */

import { createBatchExport } from '@/modules/backup/backupCreate'

interface BatchJsonExportDependencies {
  download: (content: string, mimeType: string, filename: string) => void
  global: {
    baseURL: string
    token: string
    messageError: string
    acquireBusy: () => () => void
  }
  logDebug: (message: string, ...args: unknown[]) => void
}

/**
 * Create the per-batch JSON export action. Downloads one batch as a
 * `brewgraph-batch-export-v1` document.
 *
 * Assembled client-side from the ordinary REST responses by the same code a backup
 * uses (`createBatchExport`), so every reading is included; see
 * `modules/backup/exportDocument.ts`. The container is a list even for a single
 * batch, so the same reader handles this file and a whole-dataset backup.
 */
export function createBatchJsonExport({
  download,
  global,
  logDebug
}: BatchJsonExportDependencies) {
  async function exportBatchJson(id: string | number | null | undefined): Promise<void> {
    logDebug('batchJsonExport.exportBatchJson()', id)
    if (!id) return

    const releaseBusy = global.acquireBusy()
    try {
      // Refetch from the API rather than exporting a copy held by a view: it may be an
      // edited, unsaved copy, and an export must record what is stored.
      let doc: Awaited<ReturnType<typeof createBatchExport>>
      try {
        doc = await createBatchExport({ baseURL: global.baseURL, token: global.token }, id)
      } catch (err) {
        logDebug('batchJsonExport.exportBatchJson()', 'Export failed', err)
        global.messageError =
          'Failed to export batch with id ' + id + ': ' + (err instanceof Error ? err.message : err)
        return
      }
      if (!doc) {
        global.messageError = 'Failed to fetch batch with id ' + id
        return
      }
      const safeName = (doc.batches[0]?.name || 'batch').replace(/[^a-zA-Z0-9-_]+/g, '_')
      download(JSON.stringify(doc, null, 2), 'application/json', `brewgraph_${safeName}.json`)
    } finally {
      releaseBusy()
    }
  }

  return { exportBatchJson }
}
