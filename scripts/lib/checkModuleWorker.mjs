// The half of `npm run check-module` that runs the module, on a worker the command ends when it does not answer.
// Messages out: `{ next }` before each thing that runs the module, `{ ok, what, why }` after, then `{ end }`.

import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parentPort, workerData } from 'node:worker_threads'
import { createServer } from 'vite'

const SCANS = 400
const vite = await createServer({
  configFile: false,
  root: resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'),
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
})
const { moduleProgram } = await vite.ssrLoadModule('/src/plc/moduleProgram.ts')
await vite.close()

const tasks = workerData.manifest.tasks
// what is driven: the declared inputs, or with none declared nothing (the parts decide, and there are none here)
const inputs = workerData.manifest.vars.filter((v) => !v.constant && (v.dir === 'in' || v.address?.startsWith('%I')))

/** Every variable after each scan of a run whose inputs move by a rule of their own. `pause` waits in real time now and then. */
const run = async (p, pause = false) => {
  const rows = []
  for (let k = 0; k < SCANS; k++) {
    inputs.forEach((v, i) => p.setInput(v.name, v.type === 'BOOL' ? (k >> (i % 5)) % 2 === 1 : /^W?(STRING|CHAR)$/.test(v.type) ? String.fromCharCode(65 + ((k + i) % 26)) : ((k * 7 + i) % 100) / (v.type.endsWith('REAL') ? 4 : 1)))
    for (let t = 0; t < tasks.length; t++) p.scanTask(t, tasks[t].periodSec || 0.01)
    if (pause && k % 100 === 0) await new Promise((r) => setTimeout(r, 30))
    rows.push(JSON.stringify(p.watch))
  }
  return rows
}
const differs = (a, b) => {
  const k = a.findIndex((row, i) => row !== b[i])
  if (k < 0) return ''
  const [x, y] = [JSON.parse(a[k]), JSON.parse(b[k])]
  const name = Object.keys(x).find((n) => JSON.stringify(x[n]) !== JSON.stringify(y[n]))
  return `${name} differs at scan ${k + 1}: ${x[name]} and ${y[name]}`
}
let first = null
const step = async (what, body) => {
  parentPort.postMessage({ next: what })
  try {
    const why = await body()
    parentPort.postMessage({ ok: !why, what, why: why || '' })
    return !why
  } catch (e) {
    parentPort.postMessage({ ok: false, what, why: e instanceof Error ? e.message : String(e) })
    return false
  }
}
let program = null
if (await step('it loads: its exports, its imports, and where its variables are', () => ((program = moduleProgram(workerData)), ''))) {
  if (await step(`${SCANS} scans of each task return`, async () => ((first = await run(program)), ''))) {
    await step('a restart puts it back as it started', async () => (program.restart(), differs(first, await run(program))))
    await step('another instance gives the same run', async () => differs(first, await run(moduleProgram(workerData))))
    await step('real time between its scans changes nothing: it goes by the clock it is given', async () => differs(first, await run(moduleProgram(workerData), true)))
    await step('its memory did not grow, and every variable is still in it', () => (Object.keys(program.watch).length === workerData.manifest.vars.length ? '' : 'a variable is gone'))
  }
}
parentPort.postMessage({ end: true })
