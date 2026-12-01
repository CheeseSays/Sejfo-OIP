// Watches the two files a compiled program was loaded from (docs/controller-module.md), and hands the page their new
// contents when a compiler has written both. The page names no path: it gives the files the person picked, and the
// preload asks Electron where they are. Only those two are ever read, and only while the page that picked them is there.

const { createHash } = require('node:crypto')
const { readFileSync, statSync } = require('node:fs')
const { isAbsolute } = require('node:path')

const EVERY_MS = 500
/** core/project/projectModule.ts MAX_MODULE_FILE_BYTES */
const MAX_BYTES = 16 * 1024 * 1024

/** What the two files are by size and time, or null while either is missing or too large. */
function signature(paths) {
  try {
    return paths
      .map((p) => {
        const s = statSync(p)
        if (!s.isFile() || s.size > MAX_BYTES) throw new Error('not a file to read')
        return `${s.size}:${s.mtimeMs}`
      })
      .join('|')
  } catch {
    return null
  }
}

/**
 * Call `changed({ wasm, json })` each time the files hold a new pair that belong together. A compiler writes one after
 * the other, so a pair is taken once it has stood still for a look and the manifest names the module's hash. Looked at
 * on a timer: a file replaced by a rename is lost to a watcher of it. Returns the stop.
 */
function watchModule({ wasm, json }, changed, everyMs = EVERY_MS) {
  const paths = [wasm, json]
  let taken = signature(paths)
  let last = taken
  const timer = setInterval(() => {
    const now = signature(paths)
    const still = now === last
    last = now
    if (now === null || !still || now === taken) return
    let pair
    try {
      pair = { wasm: readFileSync(wasm), json: readFileSync(json) }
      // written while it was read: the next look has it
      if (signature(paths) !== now) return
      taken = now
      const hash = createHash('sha256').update(pair.wasm).digest('hex')
      if (JSON.parse(pair.json.toString('utf8'))?.module !== hash) return
    } catch {
      return
    }
    changed(pair)
  }, everyMs)
  timer.unref?.()
  return () => clearInterval(timer)
}

/** Serve the page's half (preload.cjs `window.oipModuleWatch`): one watch for each page, gone with it. */
function registerModuleWatch(ipcMain) {
  const stops = new Map()
  const stop = (id) => {
    stops.get(id)?.()
    stops.delete(id)
  }
  const known = new Set()
  ipcMain.on('module:watch', (event, m) => {
    const wc = event.sender
    stop(wc.id)
    const ok = (p, ext) => typeof p === 'string' && isAbsolute(p) && p.toLowerCase().endsWith(ext)
    if (!m || !ok(m.wasm, '.wasm') || !ok(m.json, '.json')) return
    stops.set(wc.id, watchModule(m, (pair) => !wc.isDestroyed() && wc.send('module:changed', { wasm: new Uint8Array(pair.wasm), json: new Uint8Array(pair.json) })))
    if (known.has(wc.id)) return
    known.add(wc.id)
    const { id } = wc
    wc.on('did-navigate', () => stop(id))
    wc.once('destroyed', () => {
      known.delete(id)
      stop(id)
    })
  })
  ipcMain.on('module:unwatch', (event) => stop(event.sender.id))
}

module.exports = { registerModuleWatch, watchModule }
