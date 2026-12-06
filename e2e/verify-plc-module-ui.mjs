// Loading, seeing and removing a compiled program in the app (components/plc/CompiledProgram.tsx, program/moduleFile.ts),
// through the menus, the file chooser and the panel's own buttons. verify-plc-module.mjs holds what it does once it is in.
// Run: node e2e/verify-plc-module-ui.mjs [--headed]
/* global process, console, window, document, localStorage */
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { startServer } from './_server.mjs'
import { fixtureManifest, fixtureModule } from '../src/plc/moduleFixture.ts'

const { port: PORT, vite } = await startServer()
const browser = await chromium.launch({ headless: !process.argv.includes('--headed') })
let failures = 0
function check(name, ok, info = '') {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`)
}
mkdirSync('e2e/out', { recursive: true })
const TEXT = 'PROGRAM Main\nVAR Counted : DINT; END_VAR\nCounted := Counted + 1;\nEND_PROGRAM\n'
const pair = (name, options = {}, more = {}) => {
  const wasm = Buffer.from(fixtureModule(options))
  const manifest = { ...fixtureManifest(createHash('sha256').update(wasm).digest('hex')), producer: 'Example Compiler 2.1', ...more }
  return [
    { name: `${name}.wasm`, mimeType: 'application/wasm', buffer: wasm },
    { name: `${name}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(manifest)) },
  ]
}

try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(() => localStorage.setItem('oip-web/tutorial-done', '1'))
  await page.goto(`http://localhost:${PORT}/app/`)
  await page.waitForFunction(() => !!window.__oip?.store && !!window.__oip?.controller, null, { timeout: 120000, polling: 200 })
  await page.evaluate((t) => {
    const s = window.__oip.store
    s.loadScene({ version: s.getState().scene.version, parts: [] })
    s.loadStProgram(t)
    s.revealPanel('st')
  }, TEXT)
  // clicked from inside the page: a headless WebGL page can paint below 1 fps, which stalls Playwright's own clicks
  const shown = (id, ms = 20000) => page.waitForFunction((x) => { const e = document.querySelector(`[data-testid="${x}"]`); return !!e && e.getClientRects().length > 0 }, id, { timeout: ms, polling: 100 }).then(() => true, () => false)
  const gone = (id) => page.waitForFunction((x) => { const e = document.querySelector(`[data-testid="${x}"]`); return !e || e.getClientRects().length === 0 }, id, { timeout: 10000, polling: 100 }).then(() => true, () => false)
  const click = (id) => page.evaluate((x) => document.querySelector(`[data-testid="${x}"]`).click(), id)
  const until = (fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 }).then(() => true, () => false)
  const text = (id) => page.evaluate((x) => document.querySelector(`[data-testid="${x}"]`)?.innerText ?? '', id)
  const menuItem = (label) => page.evaluate((l) => { const b = [...document.querySelectorAll('[data-testid="st-file-menu-items"] button')].find((x) => x.textContent.includes(l)); return b ? { disabled: b.disabled, title: b.title } : null }, label)
  const menu = async (label) => {
    await click('st-file-menu')
    await shown('st-file-menu-items')
    await page.evaluate((l) => [...document.querySelectorAll('[data-testid="st-file-menu-items"] button')].find((x) => x.textContent.includes(l)).click(), label)
  }
  const choose = async (open, files) => {
    const chooser = page.waitForEvent('filechooser', { timeout: 20000 })
    await open()
    const c = await chooser
    check(`...the chooser takes several files`, c.isMultiple())
    await c.setFiles(files)
  }
  const shot = (name) => page.screenshot({ path: `e2e/out/plc-module-ui-${name}.png` })

  check('the panel shows the code', await shown('st-file-menu', 60000))
  check('...and no compiled program', await gone('compiled-program'))
  await click('st-file-menu')
  await shown('st-file-menu-items')
  const none = await menuItem('Remove Compiled Program')
  check('Remove is off while there is none, and says why', none?.disabled === true && /program text/.test(none.title), JSON.stringify(none))
  const box = await page.evaluate(() => { const r = document.querySelector('[data-testid="st-file-menu-items"]').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: window.innerHeight } })
  check('the menu is on the screen', box.top >= 0 && box.bottom <= box.h, JSON.stringify(box))
  await shot('menu')
  await page.evaluate(() => document.querySelector('.context-backdrop').click())

  await choose(() => menu('Load Compiled Program'), pair('line')[0])
  check('one file alone is refused, and it says to pick both', await until(() => /Pick both of its files together/.test(document.body.innerText)))
  await shot('refused')
  await choose(() => menu('Load Compiled Program'), pair('line'))
  check('the two together are loaded', await until(() => window.__oip.store.getState().plcModule?.name === 'line'))
  check('the panel shows the program in place of the code', (await shown('compiled-program')) && (await page.evaluate(() => { const e = document.querySelector('.cm-editor'); return !!e && e.getClientRects().length === 0 })))
  const facts = await text('compiled-facts')
  check('...with its name, maker, task and variables', /line/.test(facts) && /Example Compiler 2\.1/.test(facts) && /Fast: every 10 ms, runs L1/.test(facts) && /9 shown/.test(facts), facts.replace(/\n/g, ' / '))
  check('...and the report says the text is kept, and counts nothing to check', await until(() => /The program text is kept/.test(document.body.innerText) && !/to check before you trust/.test(document.body.innerText)))
  await shot('loaded')

  await page.evaluate(() => window.__oip.controller.run())
  check('Play runs it from here', await until(() => (window.__oip.controller.plcWatch?.['L1.Count'] ?? 0) > 20, null, 60000))
  await shot('running')
  await page.evaluate(() => window.__oip.controller.stop())

  await click('compiled-text')
  check('the text can be looked at', await until((t) => { const e = document.querySelector('.cm-editor'); return !!e && e.getClientRects().length > 0 && e.innerText.includes('Counted') }, TEXT))
  check('...and not typed in', await page.evaluate(() => document.querySelector('.cm-content').getAttribute('contenteditable') === 'false' || document.querySelector('.cm-content').getAttribute('aria-readonly') === 'true'))
  await page.evaluate(() => document.querySelector('.cm-content').focus())
  await page.keyboard.type('zzz')
  check('...by the keyboard either', await page.evaluate((t) => window.__oip.store.getState().stProgram === t, TEXT))
  await shot('text')
  await click('compiled-text')
  check('...and hidden again', await until(() => document.querySelector('.cm-editor').getClientRects().length === 0))

  await choose(() => click('compiled-plc.loadModule'), pair('second'))
  check('the panel loads another over it', await until(() => window.__oip.store.getState().plcModule?.name === 'second'))
  await page.evaluate(() => window.__oip.store.undo())
  check('undo puts the first one back', await until(() => window.__oip.store.getState().plcModule?.name === 'line'))

  await click('compiled-plc.removeModule')
  check('Remove takes it out and the code is there', (await until(() => window.__oip.store.getState().plcModule === null)) && (await gone('compiled-program')) && (await until(() => document.querySelector('.cm-editor').getClientRects().length > 0)))
  check('...and the report of it is gone', await until(() => !/Loaded (line|second)/.test(document.body.innerText)))
  check('...with the text as it was', await page.evaluate((t) => window.__oip.store.getState().stProgram === t, TEXT))
  await page.evaluate(() => { const c = document.querySelector('.cm-content'); c.focus() })
  await page.keyboard.press('Control+End')
  await page.keyboard.type('(* typed *)')
  check('...and typing edits it again', await until(() => /typed/.test(window.__oip.store.getState().stProgram)))
  await page.evaluate(() => window.__oip.controller.run())
  check('...and Play runs the text', await until(() => Object.entries({ ...window.__oip.controller.plcWatch }).some(([k, v]) => /Counted$/.test(k) && v > 5), null, 60000))
  // loaded while it runs: the line goes on with the text until Reload
  await choose(() => menu('Load Compiled Program'), pair('live'))
  check('loaded while running, it says to reload', await until(() => /Reload takes this in/.test(document.body.innerText)))
  check('...and Reload is lit', await until(() => window.__oip.controller.programOutOfDate === true))
  await page.evaluate(() => window.__oip.controller.reloadProgram())
  check('...and takes it in', await until(() => (window.__oip.controller.plcWatch?.['L1.Count'] ?? 0) > 5, null, 30000))
  await page.evaluate(() => window.__oip.controller.stop())

  // one the app cannot run: opened with a project, not loaded through the door that refuses it
  await page.evaluate(async (m) => {
    const { projectModule } = await import('/src/core/project/projectModule.ts')
    window.__oip.store.setPlcModule(projectModule('older', Uint8Array.from(atob(m.b64), (c) => c.charCodeAt(0)), m.manifest))
  }, { b64: pair('older')[0].buffer.toString('base64'), manifest: { oip: 2 } })
  check('one this app cannot run says why, and can be removed', /interface version 2/.test((await shown('compiled-problem')) ? await text('compiled-problem') : ''), await text('compiled-problem'))
  await shot('problem')
  await click('compiled-plc.removeModule')

  // a small panel
  await choose(() => menu('Load Compiled Program'), pair('a-rather-long-name-for-a-compiled-program-that-does-not-fit'))
  await page.setViewportSize({ width: 900, height: 620 })
  await shown('compiled-program')
  await page.waitForTimeout(800)
  const fits = await page.evaluate(() => { const e = document.querySelector('[data-testid="compiled-program"]'); return { over: e.scrollWidth - e.clientWidth, h: e.clientHeight, w: e.clientWidth } })
  check('in a small panel nothing is cut off sideways', fits.over <= 1, JSON.stringify(fits))
  check('...and its buttons are in sight', await page.evaluate(() => { const c = document.querySelector('[data-testid="compiled-program"]').getBoundingClientRect(); const b = document.querySelector('[data-testid="compiled-plc.removeModule"]').getBoundingClientRect(); return b.bottom <= c.bottom && b.top >= c.top }))
  await shot('small')
  await page.evaluate(() => window.__oip.store.dismissStFileReport())
  // the mobile sheet shows it, and changes nothing of it
  await page.setViewportSize({ width: 420, height: 860 })
  await page.waitForTimeout(1500)
  const sheet = await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^(PLC|ST)$/i.test(b.textContent.trim()) || /plc/i.test(b.getAttribute('aria-label') ?? ''))?.click() ?? 'no tab')
  const onSheet = await shown('compiled-program', 8000)
  check('the mobile sheet shows the program', onSheet, String(sheet))
  check('...with nothing to load or remove it by', await page.evaluate(() => !document.querySelector('[data-testid="compiled-plc.loadModule"]') && !document.querySelector('[data-testid="compiled-plc.removeModule"]')))
  await shot('mobile')
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '))
} finally {
  await browser.close()
  vite?.kill()
}
console.log(failures === 0 ? '\nverify-plc-module-ui: all checks passed' : `\nverify-plc-module-ui: ${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
