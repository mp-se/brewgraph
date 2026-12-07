/*
 * Copyright (c) 2024-2026 Magnus Persson
 * SPDX-License-Identifier: GPL-3.0-only
 */

// Every flow drives the UI and then reads what the API stored back through the API.
import process from 'node:process'
import { expect, test } from '@playwright/test'
import { REAL_API_KEY } from '../../playwright.real.config.js'
import { apiClient, canConnect, privateAddress, startFakeDevice } from './support.js'

let api
let fakeDevice
const lanAddress = privateAddress()

test.beforeAll(async () => {
  api = await apiClient()
  if (lanAddress) fakeDevice = await startFakeDevice(lanAddress)
})

test.afterAll(async () => {
  await fakeDevice?.close()
  await api.dispose()
})

// A flow that needs more of the host is skipped with its reason; with REAL_E2E_STRICT=1 (CI) a
// missing prerequisite fails the run instead, so a skip can never hide a flow there.
function requires(missing, reason) {
  if (missing && process.env.REAL_E2E_STRICT) throw new Error(`prerequisite missing: ${reason}`)
  test.skip(missing, reason)
}

// The web gateway normally serves the page's API key as /env-config.js; here it is fixed.
test.beforeEach(async ({ page }) => {
  await page.route('**/env-config.js', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: `window.VITE_APP_TOKEN = ${JSON.stringify(REAL_API_KEY)}` })
  )
})

// Exact, so the Fetch config button's reason (which names the chip ID) is not a second match.
const field = (page, name) => page.getByLabel(name, { exact: true })
const save = (page) => page.getByRole('button', { name: 'Save', exact: true })
const byName = (rows, name) => rows.find((row) => row.name === name)

test.describe('device editor', () => {
  test('creates a device with a chosen type, blocks Save without one, and edits it', async ({ page }) => {
    await page.goto('/device/new')
    await field(page, 'Name').fill('Real manual device')

    // No type chosen yet: the form says so and Save stays locked.
    await expect(save(page)).toBeDisabled()
    await expect(page.getByTestId('device-type-error')).toBeVisible()
    expect(byName(await api.list('devices'), 'Real manual device')).toBeUndefined()

    await page.getByRole('button', { name: 'Gravitymon', exact: true }).click()
    await field(page, 'Chip ID').fill('0a1b2c')
    await expect(save(page)).toBeEnabled()
    await save(page).click()
    await expect(page).toHaveURL(/\/device\/(?!new)[^/]+$/)

    const created = byName(await api.list('devices'), 'Real manual device')
    expect(created).toMatchObject({ deviceType: 'gravitymon', chipId: '0a1b2c' })

    await field(page, 'Name').fill('Real manual device edited')
    await save(page).click()
    await expect(page.getByText('Saved device')).toBeVisible()

    const { body: edited } = await api.get(`devices/${created.id}`)
    expect(edited).toMatchObject({ id: created.id, name: 'Real manual device edited', deviceType: 'gravitymon' })
    expect((await api.list('devices')).filter((d) => d.id === created.id)).toHaveLength(1)
  })

  test('the real API refuses a device without a registered type', async () => {
    const { status } = await api.post('devices', { name: 'Typeless', deviceType: '', chipId: '', url: '' })
    expect(status).toBe(422)
    expect(byName(await api.list('devices'), 'Typeless')).toBeUndefined()
  })

  test('Fetch config is visible but locked without a chip ID, and enabled once it is set', async ({ page }) => {
    await page.goto('/device/new')
    await page.getByRole('button', { name: 'Gravitymon', exact: true }).click()
    await field(page, 'Device URL').fill('http://192.168.1.50:8080/')

    const fetchConfig = page.getByRole('button', { name: /Fetch config/ })
    await expect(fetchConfig).toBeVisible()
    await expect(fetchConfig).toBeDisabled()
    await expect(page.getByTestId('fetch-config-reason')).toContainText('chip ID')

    await field(page, 'Chip ID').fill('a1b2c3')
    await expect(fetchConfig).toBeEnabled()
    await expect(page.getByTestId('fetch-config-reason')).toHaveCount(0)
  })

  test('Fetch config reads a GravityMon through the API and stores its config', async ({ page }) => {
    requires(!fakeDevice, 'needs a private LAN address of this host for the fake device')
    const device = fakeDevice.asGravitymon()

    await page.goto('/device/new')
    await field(page, 'Name').fill('Real fetched gravitymon')
    await page.getByRole('button', { name: 'Kegmon', exact: true }).click()
    await field(page, 'Chip ID').fill(device.status.id)
    await field(page, 'Device URL').fill(fakeDevice.url)
    await page.getByRole('button', { name: /Fetch config/ }).click()

    // Detection from the status replaces the chosen type; the status fills the other fields.
    await expect(field(page, 'mDNS')).toHaveValue('e2e-gravitymon')
    await save(page).click()
    await expect(page).toHaveURL(/\/device\/(?!new)[^/]+$/)

    const stored = byName(await api.list('devices'), 'Real fetched gravitymon')
    expect(stored).toMatchObject({ deviceType: 'gravitymon', chipId: 'a1b2c3', chipFamily: 'esp32', mdns: 'e2e-gravitymon' })
    const config = JSON.stringify(stored.config)
    expect(config).toContain('ble_tilt_color')
    expect(config).toContain('gravity_format')
  })

  test('Fetch config reads a KegMon', async ({ page }) => {
    requires(!fakeDevice, 'needs a private LAN address of this host for the fake device')
    const device = fakeDevice.asKegmon()

    await page.goto('/device/new')
    await field(page, 'Name').fill('Real fetched kegmon')
    await page.getByRole('button', { name: 'Gravitymon', exact: true }).click()
    await field(page, 'Chip ID').fill(device.status.id)
    await field(page, 'Device URL').fill(fakeDevice.url)
    await page.getByRole('button', { name: /Fetch config/ }).click()
    await expect(field(page, 'mDNS')).toHaveValue('e2e-kegmon')
    await save(page).click()
    await expect(page).toHaveURL(/\/device\/(?!new)[^/]+$/)

    const stored = byName(await api.list('devices'), 'Real fetched kegmon')
    expect(stored).toMatchObject({ deviceType: 'kegmon', chipId: 'd4e5f6', chipFamily: 'esp32s3' })
    expect(JSON.stringify(stored.config)).toContain('scale_factor1')
  })

  test('adds a device found by network discovery with its detected type', async ({ page }) => {
    requires(!fakeDevice, 'needs a private LAN address of this host for the fake device')
    requires(!(await canConnect(6379, process.env.REDIS_HOST ?? '127.0.0.1')), 'needs the cache (Redis) the discovery list is read from')
    const device = fakeDevice.asPressuremon()

    // The discovery sidecar reports what it finds to this endpoint; the list reads it back.
    const host = `${lanAddress}:8080`
    const reported = await api.post('devices/mdns', {
      name: 'e2e-found', host, type: '_http._tcp.local.'
    })
    expect(reported.status).toBeLessThan(300)

    await page.goto('/device')
    await page.getByRole('button', { name: 'Search for Devices' }).click()
    await page.getByRole('combobox').last().click()
    await page.getByRole('option', { name: new RegExp(host.replaceAll('.', '\\.')) }).click()
    await page.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByText(`Saved device ${device.status.mdns}`)).toBeVisible()

    const stored = (await api.list('devices')).find((d) => d.chipId === device.status.id && d.mdns === device.status.mdns)
    expect(stored).toMatchObject({ deviceType: 'pressuremon', chipFamily: 'esp32c3' })
  })
})

test.describe('vessel without a batch', () => {
  test('keeps its own beer on a tap, stores KegMon level and pours, and answers the beer lookup', async ({ page }) => {
    // The vessel through the form: entering a beer name makes the new (clean) vessel a filled one.
    await page.goto('/cellar/vessels/new')
    await field(page, 'Name').fill('Real loose keg')
    await field(page, 'Beer name').fill('Real House Lager')
    await field(page, 'Style').fill('Helles')
    await field(page, 'ABV').fill('4.9')
    await field(page, 'IBU').fill('18')
    await save(page).click()
    await expect(page).toHaveURL(/\/cellar\/vessels\/(?!new)[^/]+$/)

    const vessel = byName(await api.list('vessels'), 'Real loose keg')
    expect(vessel).toMatchObject({
      batchId: null, status: 'filled', beerName: 'Real House Lager', beerStyle: 'Helles', beerAbv: 4.9, beerIbu: 18, beerEbc: null
    })
    expect(vessel.resolvedBeer).toMatchObject({ name: 'Real House Lager', style: 'Helles', abv: 4.9, ibu: 18, ebc: null, source: 'vessel' })

    // A tap with that vessel on it.
    const createdTap = await api.post('taps', { name: 'Real loose tap', tapNumber: 92 })
    expect(createdTap.status).toBeLessThan(300)
    const tap = createdTap.body
    const assigned = await api.patch(`vessels/${vessel.id}`, { tapId: tap.id })
    expect(assigned.status).toBeLessThan(300)

    // KegMon reports a level and a pour for a vessel that holds no batch: both are stored.
    const reported = await api.ingest('kegmon', {
      token: tap.token, volume: 18.5, maxVolume: 19, pour: 0.5, eventId: 'real-nobatch-1', temperature: 4.2
    })
    expect(reported).toBe(200)
    const { body: afterPour } = await api.get(`vessels/${vessel.id}`)
    expect(afterPour.volumeRemaining).toBeCloseTo(18.5, 3)
    const pours = (await api.get(`vessels/${vessel.id}/pours`)).body.items
    expect(pours).toHaveLength(1)
    expect(pours[0].pourAmount).toBeCloseTo(0.5, 3)
    // A retry with the same event id changes nothing.
    expect(await api.ingest('kegmon', {
      token: tap.token, volume: 18.5, maxVolume: 19, pour: 0.5, eventId: 'real-nobatch-1'
    })).toBe(200)
    expect((await api.get(`vessels/${vessel.id}/pours`)).body.items).toHaveLength(1)

    // The beer lookup answers the vessel's own beer; a second lookup of an unknown token is refused.
    const lookup = await api.ingestJson('kegmon/beer', { token: tap.token })
    expect(lookup).toEqual({ status: 200, body: { name: 'Real House Lager', abv: 4.9, ibu: 18, ebc: null } })
    expect((await api.ingestJson('kegmon/beer', { token: 'not-a-token' })).status).toBe(401)

    // The tap list and the public display show the vessel's own beer.
    await page.goto('/cellar/taps')
    const row = page.locator('tbody tr', { hasText: 'Real loose tap' })
    await expect(row.getByTestId('tap-beer')).toHaveText('Real House Lager')
    const publicTaps = await api.context.fetch('/t')
    const display = (await publicTaps.json()).find((item) => item.tapName === 'Real loose tap')
    expect(display).toMatchObject({ beerName: 'Real House Lager', style: 'Helles', abv: 4.9, ibu: 18 })
    expect(display.serving.volumeRemaining).toBeCloseTo(18.5, 3)

    // Emptying the vessel clears the beer it carried.
    const emptied = await api.patch(`vessels/${vessel.id}`, { batchId: null })
    expect(emptied.body).toMatchObject({ status: 'clean', beerName: null, beerAbv: null })
    expect(emptied.body.resolvedBeer.source).toBe('none')
  })

  test('a vessel with a batch shows the batch beer and keeps its own fields for later', async ({ page }) => {
    const created = await api.post('batches', { name: 'Real linked batch', style: 'Witbier', abv: 4.8 })
    const vessel = await api.post('vessels', {
      name: 'Real linked keg', vesselType: 'keg', totalVolume: 19, volumeRemaining: 19, status: 'filled',
      batchId: created.body.id, beerName: 'Kept own beer'
    })
    expect(vessel.body.resolvedBeer).toMatchObject({ name: 'Real linked batch', source: 'batch' })

    await page.goto(`/cellar/vessels/${vessel.body.id}`)
    await expect(field(page, 'Beer name')).toBeDisabled()
    await expect(page.getByTestId('vessel-beer-source')).toContainText('Real linked batch')

    // Unlinking the batch while the vessel stays filled falls back to the own fields untouched.
    const unlinked = await api.patch(`vessels/${vessel.body.id}`, { batchId: null, status: 'filled', volumeRemaining: 10 })
    expect(unlinked.body).toMatchObject({ batchId: null, beerName: 'Kept own beer' })
    expect(unlinked.body.resolvedBeer).toMatchObject({ name: 'Kept own beer', source: 'vessel' })
  })
})

test.describe('batch, tap and ingest', () => {
  test('creates a batch with a gravity device and a tap with a keg, then shows an ingested reading', async ({ page }) => {
    const created = await api.post('devices', {
      name: 'Real ingest device', deviceType: 'gravitymon', chipId: 'ff00aa', url: '', mdns: ''
    })
    expect(created.status).toBeLessThan(300)
    const device = created.body

    // Batch through the form, linked to the device.
    await page.goto('/batch/new')
    await field(page, 'Name').fill('Real batch')
    await page.getByLabel('Gravity Device').click()
    await page.getByRole('option', { name: /ff00aa/ }).click()
    await save(page).click()
    await expect(page).toHaveURL(/\/batch\/(?!new)[^/]+$/)
    const batch = byName(await api.list('batches'), 'Real batch')
    // The batch holds the link on its device: one device feeds one batch.
    await expect.poll(async () => (await api.get(`devices/${device.id}`)).body.batchId).toBe(batch.id)

    // A keg on the batch, and a tap through the form with that keg on it.
    const keg = await api.post('vessels', {
      name: 'Real keg', vesselType: 'keg', vesselNumber: 90, totalVolume: 19, volumeRemaining: 19, status: 'serving', batchId: batch.id
    })
    expect(keg.status, JSON.stringify(keg.body)).toBeLessThan(300)
    await page.goto('/cellar/taps/new')
    await field(page, 'Tap #').fill('91')
    await field(page, 'Name').fill('Real tap')
    // A new tap cannot hold a vessel yet; it is chosen once the tap is saved.
    await expect(page.getByLabel('Vessel on tap')).toBeDisabled()
    await save(page).click()
    await expect(page).toHaveURL(/\/cellar\/taps\/(?!new)[^/]+$/)
    await page.getByLabel('Vessel on tap').click()
    await page.getByRole('option', { name: /Real keg/ }).click()
    await save(page).click()
    await expect(page.getByText('Tap saved')).toBeVisible()
    const tap = byName(await api.list('taps'), 'Real tap')
    expect(tap).toMatchObject({ tapNumber: 91 })
    const { body: storedKeg } = await api.get(`vessels/${keg.body.id}`)
    expect(storedKeg).toMatchObject({ tapId: tap.id, batchId: batch.id })

    // A reading from the device lands in the batch and shows in the gravity list.
    const status = await api.ingest('gravitymon', {
      id: 'ff00aa', token: device.token, gravity: 1.0482, 'gravity-unit': 'G',
      temperature: 19.2, temp_units: 'C', angle: 41.5, battery: 4.02, rssi: -60, 'run-time': 5
    })
    expect(status).toBe(200)
    await expect.poll(async () => (await api.get(`batches/${batch.id}/gravity`)).body.items?.length).toBe(1)
    const reading = (await api.get(`batches/${batch.id}/gravity`)).body.items[0]
    expect(reading.gravity).toBeCloseTo(1.0482, 3)

    await page.goto(`/batch/${batch.id}/gravity`)
    await expect(page.getByText('1.048').first()).toBeVisible()
  })
})
