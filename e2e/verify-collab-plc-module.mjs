// A compiled program in a room, between two browsers and a real collab server: it travels by hash through the asset
// store, does not run on a machine that has not allowed it, runs on one that has, and asks again when it is replaced
// (src/collab/moduleTrust.ts). roomModuleTrust.test.ts holds the rules; this holds that the page keeps to them.
// Run: node e2e/verify-collab-plc-module.mjs [--headed]
/* global process, console, window, document, localStorage, setTimeout */
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { startCollabServer } from './_collabServer.mjs'
import { docNameFor, editSecret, markSeeder } from './_collabRoom.mjs'
import { startServer } from './_server.mjs'
import { fixtureManifest, fixtureModule } from '../src/plc/moduleFixture.ts'

let failures = 0
function check(name, ok, info = '') {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`)
}
const assetDir = mkdtempSync(join(tmpdir(), 'oip-module-assets-'))
const collab = await startCollabServer({ env: { ASSET_DIR: assetDir } })
process.env.VITE_COLLAB_URL = collab.url
const { url: APP_URL, vite } = await startServer({ isolated: true })
const ROOM = editSecret(`verify-module-${Date.now().toString(36)}`)
const VIEW = docNameFor(ROOM)
const LOAD_MS = 120000
const waitForApp = (p) => p.waitForFunction(() => !!(window.__oip?.store && window.__oip?.controller), null, { timeout: LOAD_MS, polling: 250 })
const until = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms, polling: 100 }).then(() => true, () => false)
const put = (p, name, options = {}) =>
  p.evaluate(async (m) => {
    const { projectModule } = await import('/src/core/project/projectModule.ts')
    window.__oip.store.setPlcModule(projectModule(m.name, Uint8Array.from(atob(m.b64), (c) => c.charCodeAt(0)), m.manifest))
  }, { name, b64: Buffer.from(fixtureModule(options)).toString('base64'), manifest: fixtureManifest(createHash('sha256').update(fixtureModule(options)).digest('hex')) })
const state = (p) => p.evaluate(() => { const s = window.__oip.store.getState(); return { module: s.plcModule?.name ?? null, held: s.plcModuleHeld } })
/** press Play, and say whether the module scanned and what the status line says */
const play = async (p) => {
  await p.evaluate(() => window.__oip.controller.run())
  const ran = await until(p, () => (window.__oip.controller.plcWatch?.['L1.Count'] ?? 0) > 10, null, 8000)
  const error = await p.evaluate(() => window.__oip.controller.programStatus?.error ?? null)
  await p.evaluate(() => window.__oip.controller.stop())
  return { ran, error }
}
const banner = (p) => p.evaluate(() => document.querySelector('[data-testid="room-module-banner"]')?.textContent ?? null)

const browser = await chromium.launch({ headless: !process.argv.includes('--headed') })
try {
  const pages = []
  for (let i = 0; i < 2; i++) {
    const ctx = await browser.newContext()
    await ctx.addInitScript(() => localStorage.setItem('oip-web/tutorial-done', '1'))
    const p = await ctx.newPage()
    p.on('pageerror', (e) => check('no page error', false, e.message))
    pages.push(p)
  }
  const [a, b] = pages
  await markSeeder(a, ROOM)
  await a.goto(`${APP_URL}?room=${ROOM}`, { timeout: LOAD_MS })
  await waitForApp(a)
  // (the asset store is known to be there only once it has been asked)
  await a.waitForTimeout(3000)
  await put(a, 'line')
  check('its author is not asked', (await banner(a)) === null && (await state(a)).module === 'line', JSON.stringify(await state(a)))
  const own = await play(a)
  check('...and runs it', own.ran, JSON.stringify(own))
  const atom = await a.evaluate(async () => {
    const { getCollabContext } = await import('/src/collab/session.ts')
    return getCollabContext()?.ytext.doc.getMap('meta').get('plcModule') ?? ''
  })
  check('the room holds it by hash, not its bytes', /"room":"[0-9a-f]{64}"/.test(atom) && !atom.includes('"data"'), atom.slice(0, 160))
  await a.waitForTimeout(1500)
  check('the asset store has its bytes and its manifest', readdirSync(assetDir, { recursive: true }).filter((f) => /[0-9a-f]{64}/.test(String(f))).length >= 2, readdirSync(assetDir, { recursive: true }).join(' ').slice(0, 160))

  await b.goto(`${APP_URL}?room=${VIEW}&view`, { timeout: LOAD_MS })
  await waitForApp(b)
  check('a viewer gets it held, with none of its bytes', await until(b, () => !!window.__oip.store.getState().plcModuleHeld?.key && window.__oip.store.getState().plcModule === null), JSON.stringify(await state(b)))
  check('...and is asked, by name', await until(b, () => /line/.test(document.querySelector('[data-testid="room-module-banner"]')?.textContent ?? '')), await banner(b))
  await b.evaluate(() => window.__oip.store.revealPanel('st'))
  check('...and the PLC panel says what it is, and offers to allow it', await until(b, () => !!document.querySelector('[data-testid="compiled-problem"]') && !!document.querySelector('[data-testid="compiled-allow"]') && document.querySelector('[data-testid="compiled-plc.removeModule"]')?.disabled === true))
  const before = await play(b)
  check('...and Play does not run it, and says why', !before.ran && /has not been allowed/.test(before.error ?? ''), JSON.stringify(before))
  // a test kept in the project, run by the command as its user runs it (only a room's owner keeps tests, so it is put there)
  await b.evaluate(() => {
    const s = window.__oip.store
    s.ensureProject().tests = [{ name: 'x', duration: 1, checks: [{ at: 0.5, tag: 'L1.Count', equals: 1 }] }]
    s.setState({ testCount: 1 })
  })
  const runTests = async () => {
    await b.keyboard.press('Control+Shift+P')
    await b.waitForTimeout(600)
    await b.keyboard.type('Run Project Tests')
    await b.waitForTimeout(400)
    await b.keyboard.press('Enter')
  }
  await runTests()
  check('...and its project tests are not run on the program text in its place', await until(b, () => /nothing was tested/.test(document.body.textContent ?? ''), null, 15000))
  await b.keyboard.press('Escape')
  await b.evaluate(() => document.querySelector('[data-testid="compiled-allow"]').click())
  check('allowed, it is there and the question is gone', (await until(b, () => window.__oip.store.getState().plcModule?.name === 'line')) && (await until(b, () => !document.querySelector('[data-testid="room-module-banner"]'))))
  const after = await play(b)
  check('...and Play runs it', after.ran, JSON.stringify(after))
  await runTests()
  check('...and so do its project tests', await until(b, () => /L1\.Count was/.test(document.body.textContent ?? ''), null, 30000))
  await b.keyboard.press('Escape')
  await b.reload()
  await waitForApp(b)
  check('the answer is remembered on the next open', await until(b, () => window.__oip.store.getState().plcModule?.name === 'line'), JSON.stringify(await state(b)))

  // the author swaps it for one that hangs, under the same name, while the viewer is running the old one
  await b.evaluate(() => window.__oip.controller.run())
  await until(b, () => (window.__oip.controller.plcWatch?.['L1.Count'] ?? 0) > 10)
  await put(a, 'line', { hangInit: true })
  check('a replacement is held again, though its name is the same', await until(b, () => window.__oip.store.getState().plcModule === null && !!window.__oip.store.getState().plcModuleHeld?.key), JSON.stringify(await state(b)))
  const c0 = await b.evaluate(() => window.__oip.controller.plcWatch?.['L1.Count'] ?? 0)
  await b.waitForTimeout(800)
  check('...the run in progress goes on with the one it started', (await b.evaluate(() => window.__oip.controller.plcWatch?.['L1.Count'] ?? 0)) > c0)
  await b.evaluate(() => window.__oip.controller.stop())
  const swapped = await play(b)
  check('...and the next Play does not run the new one', !swapped.ran && /has not been allowed/.test(swapped.error ?? ''), JSON.stringify(swapped))

  check('...the banner asks for it too', await until(b, () => !!document.querySelector('[data-testid="room-module-allow"]')))

  // an editor who has not allowed it edits the program text: the room keeps its module
  await b.goto(`${APP_URL}?room=${ROOM}`, { timeout: LOAD_MS })
  await waitForApp(b)
  await until(b, () => !!window.__oip.store.getState().plcModuleHeld?.key)
  await b.evaluate(() => window.__oip.store.setStProgram('VAR y : BOOL; END_VAR\n'))
  check('an editor who may not run it does not take it out with a program edit', (await until(a, () => /y : BOOL/.test(window.__oip.store.getState().stProgram))) && (await state(a)).module === 'line')

  await a.evaluate(() => window.__oip.store.setPlcModule(null))
  check('taken out, it is gone for both and nothing is asked', (await until(b, () => window.__oip.store.getState().plcModuleHeld === null && window.__oip.store.getState().plcModule === null)) && (await until(b, () => !document.querySelector('[data-testid="room-module-banner"]'))))
} finally {
  await browser.close()
  collab.kill()
  vite?.kill()
  await new Promise((r) => setTimeout(r, 200))
}
console.log(failures === 0 ? '\nverify-collab-plc-module: all checks passed' : `\nverify-collab-plc-module: ${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
