/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

// Browser tests against the real API: the FastAPI app on a throwaway SQLite database, the Vite
// dev server in front of it. Unlike the smoke suite there is no mocked API, so the real
// validation, serializers and routers are exercised. Nothing leaves this machine.
import { defineConfig, devices } from '@playwright/test'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const webDir = path.dirname(fileURLToPath(import.meta.url))
const apiDir = path.resolve(webDir, '../api')
const dataDir = path.resolve(webDir, 'test-results-real/data')

export const REAL_API_PORT = 8765
export const REAL_WEB_PORT = 5176
export const REAL_API_KEY = 'real-e2e-key'

const python = process.env.BREWGRAPH_API_PYTHON ?? path.join(apiDir, '.venv/bin/python')

export default defineConfig({
  testDir: './e2e/real',
  testMatch: '**/*.real.spec.js',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results-real/artifacts',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${REAL_WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  webServer: [
    {
      // A fresh database and data directory on every run.
      command: `rm -rf "${dataDir}" && mkdir -p "${dataDir}/log" && exec "${python}" -m uvicorn main_oss:app --host 127.0.0.1 --port ${REAL_API_PORT}`,
      cwd: apiDir,
      url: `http://127.0.0.1:${REAL_API_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        API_KEY: REAL_API_KEY,
        DATABASE_URL: `sqlite:///${dataDir}/real.sqlite`,
        SCHEDULER_ENABLED: 'false',
        REDIS_HOST: process.env.REDIS_HOST ?? '127.0.0.1'
      }
    },
    {
      command: `npm run dev -- --host 127.0.0.1 --port ${REAL_WEB_PORT} --strictPort`,
      cwd: webDir,
      url: `http://127.0.0.1:${REAL_WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        BREWGRAPH_DEV_PROXY_TARGET: `http://127.0.0.1:${REAL_API_PORT}`,
        VITE_APP_TOKEN: REAL_API_KEY
      }
    }
  ]
})
