// Tests for moduleWatch.cjs with plain Node: `node --test apps/desktop/moduleWatch.test.cjs`.

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { mkdtempSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { registerModuleWatch, watchModule } = require('./moduleWatch.cjs')

const settle = () => new Promise((r) => setTimeout(r, 120))
const manifest = (bytes) => JSON.stringify({ module: createHash('sha256').update(bytes).digest('hex') })

async function rig(run) {
  const dir = mkdtempSync(join(tmpdir(), 'oip-module-'))
  const at = { wasm: join(dir, 'line.wasm'), json: join(dir, 'line.json') }
  const write = (text) => {
    writeFileSync(at.wasm, text)
    writeFileSync(at.json, manifest(text))
  }
  write('one')
  const got = []
  const stop = watchModule(at, (p) => got.push(p.wasm.toString()), 20)
  try {
    await run({ at, dir, write, got, stop })
  } finally {
    stop()
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a new pair is handed over once, and the one it started with is not', () =>
  rig(async ({ write, got }) => {
    await settle()
    assert.deepEqual(got, [])
    write('second')
    await settle()
    assert.deepEqual(got, ['second'])
    await settle()
    assert.deepEqual(got, ['second'])
  }))

test('half a pair waits for the other half', () =>
  rig(async ({ at, got }) => {
    writeFileSync(at.wasm, 'third')
    await settle()
    assert.deepEqual(got, [])
    writeFileSync(at.json, manifest('third'))
    await settle()
    assert.deepEqual(got, ['third'])
  }))

test('a file replaced by a rename, one gone for a while, and a manifest that does not read', () =>
  rig(async ({ at, dir, got }) => {
    writeFileSync(join(dir, 'next'), 'fourth')
    renameSync(join(dir, 'next'), at.wasm)
    rmSync(at.json)
    await settle()
    writeFileSync(at.json, '{')
    await settle()
    assert.deepEqual(got, [])
    writeFileSync(at.json, manifest('fourth'))
    await settle()
    assert.deepEqual(got, ['fourth'])
  }))

test('a stopped watch says nothing', () =>
  rig(async ({ write, got, stop }) => {
    stop()
    write('fifth')
    await settle()
    assert.deepEqual(got, [])
  }))

test('a page watches one pair, and only files of the two kinds', () =>
  rig(async ({ at }) => {
    const on = {}
    registerModuleWatch({ on: (name, f) => (on[name] = f) })
    const heard = {}
    const sender = { id: 1, isDestroyed: () => false, send: () => assert.fail('nothing changed'), on: (n, f) => (heard[n] = f), once: (n, f) => (heard[n] = f) }
    for (const bad of [null, {}, { wasm: 'line.wasm', json: 'line.json' }, { wasm: at.json, json: at.wasm }, { wasm: at.wasm, json: 5 }]) on['module:watch']({ sender }, bad)
    assert.deepEqual(heard, {})
    on['module:watch']({ sender }, at)
    assert.deepEqual(Object.keys(heard).sort(), ['destroyed', 'did-navigate'])
    on['module:unwatch']({ sender })
  }))
