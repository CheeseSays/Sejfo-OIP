// A program compiled outside the app to a WebAssembly module, as a CompiledProgram. The module conforms to the app's own
// interface, docs/controller-module.md: what it exports, what it may import, and the manifest that says where each of
// its variables is. Nothing here is particular to any compiler or PLC. One that has another interface is adapted to this
// one outside this repository.
//
// The app owns the clock. A module's one time source is an import, and only a scan moves it.
//
// A module is a stranger's code. It reaches nothing but its own memory and the imports listed here, so what it can do
// is never return, or ask for memory. The memory and the table are capped in the binary before it is compiled
// (cappedModule). A module that never returns has to be ended from another thread, so `moduleProgram` is called only
// on a worker that can be terminated (sim/plcThread.worker.ts). The page reads the manifest alone
// (`moduleDeclarations`), which runs nothing.

import { wideValue, WATCH_KIND, type WatchLayout } from '../core/watchTable'
import { sha256HexOfBytes } from '../core/sha256'
import { moduleBytes, moduleKey, type ProjectModule } from '../core/project/projectModule'
import type { CompiledProgram, NumberCells, ScalarType, TagPort, TagValue, TaskInfo, VarInfo, WatchPlan } from './types'

/** One variable of the manifest that this app has a type for. */
interface ModuleVar {
  name: string
  type: string
  /** its address in the module's memory */
  at: number
  /** which bit of the byte, for a BOOL packed with others */
  bit: number | null
  /** which way the program declares it, when it does: otherwise the parts' wiring says */
  dir: 'in' | 'out' | null
  /** the I/O address parts may be wired to it by (`%IX0.0`) */
  address: string | null
  constant: boolean
}

export interface ControllerManifest {
  /** SHA-256 of the module it describes */
  module: string
  tasks: readonly TaskInfo[]
  vars: readonly ModuleVar[]
  /** how many variables are of a type or a shape this app does not show */
  skipped: number
  /** SHA-256 of what it was compiled from, when the manifest says (docs/live-link.md) */
  source?: string
}

/** A module as the app holds it. Plain data, so it crosses to a worker. */
export interface PlcModule {
  /** what identifies the module and its manifest together */
  hash: string
  wasm: Uint8Array<ArrayBuffer>
  manifest: ControllerManifest
}

/** The version of the interface this app runs (docs/controller-module.md). */
export const CONTROLLER_INTERFACE = 1
const PAGE_BYTES = 65536
/** the most memory a module may start with, and it may not grow past its start */
export const MAX_MODULE_BYTES = 64 * 1024 * 1024
const MAX_TABLE = 65536

// how a type is stored in the module, its size, and how the watch table's copy stores it
type Store = 'i8' | 'u8' | 'i16' | 'u16' | 'i32' | 'u32' | 'f32' | 'f64' | 'i64' | 'u64'
const TYPES: ReadonlyMap<string, { store: Store; size: number; kind: number; scalar?: ScalarType }> = new Map([
  ['BOOL', { store: 'u8', size: 1, kind: WATCH_KIND.BOOL }],
  ['SINT', { store: 'i8', size: 1, kind: WATCH_KIND.I8 }],
  ['USINT', { store: 'u8', size: 1, kind: WATCH_KIND.U8 }],
  ['BYTE', { store: 'u8', size: 1, kind: WATCH_KIND.U8 }],
  ['INT', { store: 'i16', size: 2, kind: WATCH_KIND.I16 }],
  ['UINT', { store: 'u16', size: 2, kind: WATCH_KIND.U16 }],
  ['WORD', { store: 'u16', size: 2, kind: WATCH_KIND.U16 }],
  ['DINT', { store: 'i32', size: 4, kind: WATCH_KIND.I32 }],
  ['UDINT', { store: 'u32', size: 4, kind: WATCH_KIND.U32 }],
  ['DWORD', { store: 'u32', size: 4, kind: WATCH_KIND.U32 }],
  ['REAL', { store: 'f32', size: 4, kind: WATCH_KIND.F32 }],
  ['LREAL', { store: 'f64', size: 8, kind: WATCH_KIND.F64 }],
  ['LINT', { store: 'i64', size: 8, kind: WATCH_KIND.I64 }],
  ['ULINT', { store: 'u64', size: 8, kind: WATCH_KIND.U64 }],
  ['LWORD', { store: 'u64', size: 8, kind: WATCH_KIND.U64 }],
  // nanoseconds in the module, milliseconds in the app
  ['TIME', { store: 'i64', size: 8, kind: WATCH_KIND.F64 }],
])
const NS_PER_MS = 1e6
/** what a part can be wired to: a bit, or a number a tag holds exactly */
const isWide = (type: string): boolean => type === 'LINT' || type === 'ULINT' || type === 'LWORD'
const wirable = (type: string): boolean => !isWide(type) && type !== 'TIME'

/** Types of the interface this app does not show yet: a variable of one is left out. */
const LATER = new Set(['STRING', 'WSTRING', 'CHAR', 'WCHAR', 'LTIME', 'DATE', 'LDATE', 'TOD', 'LTOD', 'DT', 'LDT'])
/** every type a manifest may name */
export const CONTROLLER_TYPES: readonly string[] = [...TYPES.keys(), ...LATER]
const MAX_VARS = 1_000_000

/** A module or a manifest this app will not run. */
export class ModuleError extends Error {}

/** The name a module's fault carries, so it reads as the program's and not as the app's. */
export class ModuleFault extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A manifest's JSON, checked and reduced to what the app reads. Throws a ModuleError for one it cannot run. */
export function readControllerManifest(json: unknown): ControllerManifest {
  const bad = (what: string): never => {
    throw new ModuleError(`the manifest ${what}`)
  }
  if (!isRecord(json)) return bad('is not an object')
  if (json.oip !== CONTROLLER_INTERFACE) return bad(`is for interface version ${String(json.oip)}; this app runs version ${CONTROLLER_INTERFACE}`)
  if (typeof json.module !== 'string' || !/^[0-9a-f]{64}$/.test(json.module)) return bad('does not say which module it describes (its SHA-256)')
  if (!Array.isArray(json.tasks) || json.tasks.length === 0 || !Array.isArray(json.variables)) return bad('lists no tasks or variables')
  if (json.variables.length > MAX_VARS) return bad('lists too many variables')
  const whole = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
  const tasks = (json.tasks as unknown[]).map((t): TaskInfo => {
    if (!isRecord(t) || typeof t.name !== 'string' || t.name === '') return bad('has a task that cannot be read')
    if (t.kind !== undefined && t.kind !== 'periodic') return bad(`has a task that is not periodic (${t.name}, "${String(t.kind)}"), which this app does not run`)
    if (!whole(t.intervalNs) || t.intervalNs === 0) return bad(`has a task with no interval (${t.name})`)
    const programs = t.programs ?? []
    if (!Array.isArray(programs) || programs.some((p) => typeof p !== 'string' || p === '' || p.includes('.'))) return bad(`has a task whose programs cannot be read (${t.name})`)
    return { name: t.name, kind: 'periodic', periodSec: t.intervalNs / 1e9, priority: whole(t.priority) ? t.priority : 0, programs: programs as string[] }
  })
  const vars: ModuleVar[] = []
  let skipped = 0
  const names = new Set<string>()
  // names compare without case, as the engine resolves them, so two that differ by it alone are one name
  const take = (n: string): void => {
    const key = n.toUpperCase()
    if (names.has(key)) bad(`has two variables called ${n}`)
    names.add(key)
  }
  for (const v of json.variables as unknown[]) {
    if (!isRecord(v) || typeof v.name !== 'string' || v.name === '' || typeof v.type !== 'string' || !whole(v.at)) return bad('has a variable that cannot be read')
    if (!TYPES.has(v.type) && !LATER.has(v.type)) return bad(`has a variable of a type the interface does not have (${v.name}, ${v.type})`)
    take(v.name)
    const address = v.address ?? null
    if (address !== null && (typeof address !== 'string' || !/^%[IQM]/.test(address))) return bad(`has an address that cannot be read (${v.name})`)
    if (address !== null) take(address)
    const dir = v.dir ?? null
    if (dir !== null && dir !== 'in' && dir !== 'out') return bad(`has a direction that is not "in" or "out" (${v.name})`)
    const bit = v.bit ?? null
    if (bit !== null && (v.type !== 'BOOL' || !whole(bit) || bit > 7)) return bad(`has a bit that cannot be read (${v.name})`)
    if (LATER.has(v.type) || v.dims !== undefined) skipped++
    else vars.push({ name: v.name, type: v.type, at: v.at, bit, dir, address, constant: v.constant === true })
  }
  const made = isRecord(json.source) ? json.source.sha256 : undefined
  const source = typeof made === 'string' && /^[0-9a-f]{64}$/.test(made) ? made : undefined
  return { module: json.module, tasks, vars, skipped, ...(source !== undefined ? { source } : {}) }
}

/**
 * The module's bytes with the most its memory and its table may grow to set to what they start at, so neither grows
 * while it runs. WebAssembly gives a host no other way to cap a memory the module makes itself. Refused: more than
 * the caps, a shared or a 64-bit memory, and any type but a plain function's (a garbage-collected type would be
 * memory outside the cap).
 */
export function cappedModule(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const bad = (what: string): never => {
    throw new ModuleError(`the module ${what}`)
  }
  let at = 0
  const byte = (): number => (at < bytes.length ? bytes[at++]! : bad('ends early'))
  const u32 = (): number => {
    let v = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const b = byte()
      v += (b & 127) * 2 ** shift
      if (b < 128) return v <= 0xffffffff ? v : bad('holds a number that is too large')
    }
    return bad('holds a number that is too long')
  }
  const leb = (n: number): number[] => {
    const out: number[] = []
    do {
      const low = n % 128
      n = Math.floor(n / 128)
      out.push(n > 0 ? low + 128 : low)
    } while (n > 0)
    return out
  }
  const valueType = (): void => {
    const t = byte()
    // i32 i64 f32 f64 v128, funcref, externref
    if (!(t >= 0x7b && t <= 0x7f) && t !== 0x70 && t !== 0x6f) bad('uses a type this app does not run')
  }
  if (bytes.length < 8 || [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0].some((b, i) => bytes[i] !== b)) bad('is not WebAssembly version 1')
  const parts: Uint8Array[] = [bytes.slice(0, 8)]
  at = 8
  while (at < bytes.length) {
    const from = at
    const id = byte()
    const size = u32()
    const start = at
    const end = start + size
    if (end > bytes.length) bad('ends early')
    if (id === 1) {
      for (let n = u32(); n > 0; n--) {
        if (byte() !== 0x60) bad('uses a type this app does not run')
        for (let k = 0; k < 2; k++) for (let c = u32(); c > 0; c--) valueType()
      }
    }
    if (id === 4 || id === 5) {
      const count = u32()
      const body = leb(count)
      let total = 0
      for (let i = 0; i < count; i++) {
        if (id === 4) {
          if (byte() !== 0x70) bad('has a table this app does not run')
          body.push(0x70)
        }
        const flags = byte()
        if (flags > 1) bad(id === 5 ? 'has a shared or 64-bit memory' : 'has a table this app does not run')
        const min = u32()
        if (flags === 1) u32()
        total += min
        body.push(1, ...leb(min), ...leb(min))
      }
      if (id === 5 && total * PAGE_BYTES > MAX_MODULE_BYTES) bad(`asks for ${Math.ceil((total * PAGE_BYTES) / 1048576)} MB of memory; the most is ${MAX_MODULE_BYTES / 1048576} MB`)
      if (id === 4 && total > MAX_TABLE) bad('asks for too large a table')
      if (at !== end) bad('has a section of the wrong length')
      parts.push(Uint8Array.from([id, ...leb(body.length), ...body]))
    } else parts.push(bytes.slice(from, end))
    at = end
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let n = 0
  for (const p of parts) {
    out.set(p, n)
    n += p.length
  }
  return out
}

/** A project's module, read: its manifest checked and its binary's limits set. Throws a ModuleError for one this app
 *  will not run. Compiles and runs none of it. */
export function moduleOf(m: ProjectModule): PlcModule {
  const wasm = moduleBytes(m)
  const manifest = readControllerManifest(m.manifest)
  if (manifest.module !== sha256HexOfBytes(wasm)) throw new ModuleError('the manifest is of another module')
  cappedModule(wasm)
  return { hash: moduleKey(m), wasm, manifest }
}

const round = (x: number): number => (x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5))
const MATH: Readonly<Record<string, (...a: number[]) => number>> = {
  sin: (x) => Math.sin(x!), cos: (x) => Math.cos(x!), tan: (x) => Math.tan(x!),
  asin: (x) => Math.asin(x!), acos: (x) => Math.acos(x!), atan: (x) => Math.atan(x!), atan2: (y, x) => Math.atan2(y!, x!),
  exp: (x) => Math.exp(x!), log: (x) => Math.log(x!), log10: (x) => Math.log10(x!), pow: (x, y) => Math.pow(x!, y!),
  fmod: (x, y) => x! % y!, round: (x) => round(x!),
}

/** The names a module declares, which way they go, and what each is. */
function declarations(manifest: ControllerManifest) {
  const vars = new Map<string, ModuleVar>()
  // a variable answers to its name and to its I/O address, in any case
  const folded = new Map<string, ModuleVar>()
  for (const v of manifest.vars) {
    vars.set(v.name, v)
    folded.set(v.name.toUpperCase(), v)
    if (v.address !== null) folded.set(v.address.toUpperCase(), v)
  }
  const find = (name: string): ModuleVar | undefined => vars.get(name) ?? folded.get(name.toUpperCase())
  // a program instance's own variable (`L1.Eye`) or a global, and not a block's member (`L1.T1.Q`)
  const own = (v: ModuleVar): boolean => {
    const dots = v.name.split('.').length - 1
    return dots === 0 || (dots === 1 && manifest.tasks.some((t) => t.programs.some((p) => v.name.startsWith(p + '.'))))
  }
  const free = (v: ModuleVar): boolean => !v.constant && wirable(v.type)
  const way = (dir: 'in' | 'out', area: string): string[] =>
    manifest.vars.flatMap((v) => (!free(v) ? [] : [...(v.address?.startsWith(area) ? [v.address] : []), ...(v.dir === dir ? [v.name] : [])]))
  const varInfo = (name: string): VarInfo | undefined => {
    const v = find(name)
    return v ? { type: v.type as ScalarType, constant: v.constant } : undefined
  }
  return {
    vars,
    find,
    varInfo,
    // one with no direction takes the one the parts' wiring gives it. An addressed one is reached by its address
    bindable: manifest.vars.filter((v) => own(v) && v.dir === null && v.address === null && free(v)).map((v) => v.name),
    inputs: way('in', '%I'),
    outputs: way('out', '%Q'),
    unwirable: Object.fromEntries(manifest.vars.filter((v) => own(v) && isWide(v.type)).map((v) => [v.name, v.type])),
    memoryTypes: Object.fromEntries(manifest.vars.map((v) => [v.name, v.type])),
  }
}

const noScan = (): never => {
  throw new ModuleError('a module does not run here')
}

/** What a module declares, as a program that is never scanned: every value is at zero. Runs none of the module. */
export function moduleDeclarations(manifest: ControllerManifest): CompiledProgram {
  const d = declarations(manifest)
  const zero = (v: ModuleVar): TagValue => (v.type === 'BOOL' ? false : 0)
  const table = Object.freeze(Object.fromEntries([...d.vars.values()].map((v) => [v.name, zero(v)])))
  const get = (name: string): TagValue | undefined => {
    const v = d.find(name)
    return v && zero(v)
  }
  return {
    tasks: manifest.tasks,
    inputs: d.inputs,
    outputs: d.outputs,
    bindable: d.bindable,
    unwirable: d.unwirable,
    watch: table,
    memory: table,
    deepMemory: table,
    memoryTypes: d.memoryTypes,
    setInput: () => {},
    get,
    port: (name) => ({ set: () => {}, get: () => get(name) }),
    varInfo: d.varInfo,
    scan: noScan,
    scanTask: noScan,
  }
}

interface Views {
  bytes: ArrayBuffer
  i8: Int8Array; u8: Uint8Array; i16: Int16Array; u16: Uint16Array; i32: Int32Array; u32: Uint32Array
  f32: Float32Array; f64: Float64Array; i64: BigInt64Array; u64: BigUint64Array
}
const viewsOf = (b: ArrayBuffer): Views => ({
  bytes: b,
  i8: new Int8Array(b), u8: new Uint8Array(b), i16: new Int16Array(b), u16: new Uint16Array(b), i32: new Int32Array(b), u32: new Uint32Array(b),
  f32: new Float32Array(b), f64: new Float64Array(b), i64: new BigInt64Array(b), u64: new BigUint64Array(b),
})

/**
 * A module, instantiated and started. It runs the module's code, which may never return: call it only where this
 * thread can be ended from another. Throws a ModuleError for a module this app will not run.
 */
export function moduleProgram(plc: PlcModule): CompiledProgram {
  const d = declarations(plc.manifest)
  const taskCount = plc.manifest.tasks.length
  const compiled = new WebAssembly.Module(cappedModule(plc.wasm))
  let clocks: bigint[] = []
  let now = 0n
  let m!: Views
  let runTask!: (index: number) => void
  let faulted: Error | null = null

  const decoder = new TextDecoder()
  const text = (at: number, length: number): string => decoder.decode(m.u8.slice(at >>> 0, (at >>> 0) + Math.min(length >>> 0, 1000)))
  const FAULTS: Readonly<Record<number, string>> = { 1: 'division by zero', 2: 'array index out of bounds' }
  const provided: Record<string, (...a: number[]) => unknown> = {
    now_ns: () => now,
    print: () => {},
    fault: (code, at, length) => {
      throw new ModuleFault([FAULTS[code!] ?? `fault ${String(code)}`, text(at!, length!)].filter((s) => s !== '').join(' at '))
    },
  }
  for (const [n, f] of Object.entries(MATH)) {
    provided[n] = f
    provided[n + 'f'] = (...a) => Math.fround(f(...a))
  }
  const oip: Record<string, (...a: number[]) => unknown> = {}
  for (const i of WebAssembly.Module.imports(compiled)) {
    if (i.module !== 'oip' || i.kind !== 'function' || !Object.hasOwn(provided, i.name)) throw new ModuleError(`the module imports ${i.module}.${i.name}, which this app does not provide`)
    oip[i.name] = provided[i.name]!
  }
  const addrOf = (v: ModuleVar): number => v.at

  /** A new instance: the program as it was compiled, on new memory, its clock at zero. */
  const start = (): void => {
    now = 0n
    faulted = null
    clocks = new Array<bigint>(taskCount).fill(0n)
    const ex = new WebAssembly.Instance(compiled, { oip }).exports as Record<string, unknown>
    const fn = (name: string): ((...a: number[]) => unknown) => {
      const f = ex[name]
      if (typeof f !== 'function') throw new ModuleError(`the module does not export ${name}`)
      return f as (...a: number[]) => unknown
    }
    if (!(ex.memory instanceof WebAssembly.Memory)) throw new ModuleError('the module does not export its memory')
    m = viewsOf(ex.memory.buffer as ArrayBuffer)
    const version = fn('oip_interface')()
    if (version !== CONTROLLER_INTERFACE) throw new ModuleError(`the module is for interface version ${String(version)}; this app runs version ${CONTROLLER_INTERFACE}`)
    for (const v of plc.manifest.vars) {
      const { size } = TYPES.get(v.type)!
      if (v.at + size > m.bytes.byteLength || v.at % size !== 0) throw new ModuleError(`the manifest puts ${v.name} outside the module's memory, or where its type cannot be`)
    }
    runTask = fn('oip_run_task')
    fn('oip_init')()
  }
  start()

  const read = (v: ModuleVar): TagValue => {
    const a = addrOf(v)
    if (v.bit !== null) return ((m.u8[a]! >> v.bit) & 1) === 1
    if (v.type === 'BOOL') return m.u8[a] !== 0
    if (v.type === 'TIME') return Number(m.i64[a >>> 3]!) / NS_PER_MS
    switch (TYPES.get(v.type)!.store) {
      case 'i8': return m.i8[a]!
      case 'u8': return m.u8[a]!
      case 'i16': return m.i16[a >>> 1]!
      case 'u16': return m.u16[a >>> 1]!
      case 'i32': return m.i32[a >>> 2]!
      case 'u32': return m.u32[a >>> 2]!
      case 'f32': return m.f32[a >>> 2]!
      case 'f64': return m.f64[a >>> 3]!
      case 'i64': return wideValue(m.i64[a >>> 3]!)
      case 'u64': return wideValue(m.u64[a >>> 3]!)
    }
  }
  const write = (v: ModuleVar, value: TagValue): void => {
    if (v.constant) return
    const a = addrOf(v)
    if (v.type === 'BOOL') {
      const on = typeof value === 'string' ? value !== '' && value !== '0' : Boolean(value)
      if (v.bit === null) m.u8[a] = on ? 1 : 0
      else m.u8[a] = on ? m.u8[a]! | (1 << v.bit) : m.u8[a]! & ~(1 << v.bit)
      return
    }
    const n = Number(value)
    const { store } = TYPES.get(v.type)!
    if (store === 'i64' || store === 'u64') {
      let big: bigint
      if (v.type === 'TIME') {
        if (!Number.isFinite(n)) return
        big = BigInt(Math.round(n * NS_PER_MS))
      } else if (typeof value === 'string') {
        if (!/^[+-]?[0-9]+$/.test(value)) return
        big = BigInt(value.replace('+', ''))
      } else {
        if (!Number.isFinite(n)) return
        big = BigInt(Math.trunc(n))
      }
      if (store === 'i64') m.i64[a >>> 3] = BigInt.asIntN(64, big)
      else m.u64[a >>> 3] = BigInt.asUintN(64, big)
      return
    }
    const cell = cellOf(v)!
    cell.cells[cell.index] = n
  }
  const cellOf = (v: ModuleVar): { cells: NumberCells; index: number } | null => {
    const { store, size } = TYPES.get(v.type)!
    if (v.bit !== null || store === 'i64' || store === 'u64') return null
    return { cells: m[store], index: addrOf(v) / size }
  }
  const get = (name: string): TagValue | undefined => {
    const v = d.find(name)
    return v && read(v)
  }
  const table = (): Record<string, TagValue> => {
    const out: Record<string, TagValue> = {}
    for (const v of d.vars.values()) out[v.name] = read(v)
    return out
  }

  // The watch table's own copy of the values, in the app's layout. Not the module's memory: that is larger than its
  // variables, it is replaced by a restart, and it holds a TIME and a bit of an image in forms the table has no kind for.
  let plan: (WatchPlan & { refresh: () => void }) | null = null
  const planned = (): WatchPlan => {
    if (plan) return plan
    const list = [...d.vars.values()]
    const addrsOut = new Uint32Array(list.length)
    const kinds = new Uint8Array(list.length)
    let top = 0
    list.forEach((v, i) => {
      const { size, kind } = TYPES.get(v.type)!
      top = Math.ceil(top / size) * size
      addrsOut[i] = top
      kinds[i] = kind
      top += size
    })
    const copy = viewsOf(new ArrayBuffer(Math.max(8, Math.ceil(top / 8) * 8)))
    const layout: WatchLayout = { keys: list.map((v) => v.name), addrs: addrsOut, kinds }
    const refresh = (): void => {
      for (let i = 0; i < list.length; i++) {
        const v = list[i]!
        const to = addrsOut[i]!
        if (v.type === 'TIME') copy.f64[to >>> 3] = read(v) as number
        else if (v.type === 'BOOL') copy.u8[to] = read(v) ? 1 : 0
        else {
          const from = addrOf(v)
          switch (TYPES.get(v.type)!.size) {
            case 1: copy.u8[to] = m.u8[from]!; break
            case 2: copy.u16[to >>> 1] = m.u16[from >>> 1]!; break
            case 4: copy.u32[to >>> 2] = m.u32[from >>> 2]!; break
            default: copy.u64[to >>> 3] = m.u64[from >>> 3]!
          }
        }
      }
    }
    refresh()
    return (plan = { layout, memory: copy.bytes, refresh })
  }

  const scanTask = (index: number, dt: number): void => {
    if (faulted) throw faulted
    clocks[index] = clocks[index]! + BigInt(Math.round(dt * 1e9))
    // one clock for every task, and it never runs backwards
    if (clocks[index]! > now) now = clocks[index]!
    try {
      runTask(index)
    } catch (e) {
      faulted = e instanceof ModuleFault ? e : new ModuleFault(`the program stopped: ${e instanceof Error ? e.message : String(e)}`)
      throw faulted
    }
  }

  return {
    tasks: plc.manifest.tasks,
    inputs: d.inputs,
    outputs: d.outputs,
    bindable: d.bindable,
    unwirable: d.unwirable,
    get watch() {
      return table()
    },
    get memory() {
      return table()
    },
    get deepMemory() {
      return table()
    },
    memoryTypes: d.memoryTypes,
    setInput(name, value) {
      const v = d.find(name)
      if (v) write(v, value)
    },
    get,
    port(name): TagPort {
      const v = d.find(name)
      if (!v) return { set: () => {}, get: () => undefined }
      const cell = cellOf(v)
      return { set: (x) => write(v, x), get: () => read(v), ...(cell ? { cell: { ...cell, writes: !v.constant } } : {}) }
    },
    varInfo: d.varInfo,
    watchPlan: planned,
    scan(dt) {
      for (let i = 0; i < taskCount; i++) scanTask(i, dt)
    },
    scanTask,
    restart: start,
  }
}
