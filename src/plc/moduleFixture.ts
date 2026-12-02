// A module for the tests of plc/moduleProgram.ts, assembled here byte by byte, with the misbehaviour a test asks for.
// It conforms to docs/controller-module.md, and nothing another compiler made is kept in the repository for it.
//
// Its one program, `L1` on a 10 ms task: Count counts scans, Run follows Eye, At is the clock it read. Mode 1 never
// returns, 2 divides by zero, 3 asks for a page more of memory and keeps the answer in Grown, 4 traps, 5 calls the one
// more import a test asks for.

const leb = (n: number): number[] => {
  const out: number[] = []
  do {
    const low = n & 127
    n = Math.floor(n / 128)
    out.push(n > 0 ? low | 128 : low)
  } while (n > 0)
  return out
}
/** a constant operand, which is signed */
const sleb = (n: number): number[] => {
  const out: number[] = []
  for (;;) {
    const low = n & 127
    n >>= 7
    if ((n === 0 && (low & 64) === 0) || (n === -1 && (low & 64) !== 0)) return [...out, low]
    out.push(low | 128)
  }
}
const text = (s: string): number[] => [...leb(s.length), ...[...s].map((c) => c.charCodeAt(0))]
const list = (items: number[][]): number[] => [...leb(items.length), ...items.flat()]
const section = (id: number, body: number[]): number[] => [id, ...leb(body.length), ...body]
const int = (n: number): number[] => [0x41, ...sleb(n)]

const WHERE = 1040
const WHERE_TEXT = 'line.st:7'
const INST = 2048
const IMAGE_I = 3072
const IMAGE_Q = 3080
const at = { Eye: 0, Run: 1, Count: 4, At: 8, Mode: 16, Grown: 20, Held: 24, Calls: 28, Last: 32 }

export interface FixtureOptions {
  /** a module that never returns from its start */
  hangInit?: boolean
  /** one more import, which the app does not provide */
  imports?: string
  importFrom?: string
  pages?: number
  /** the memory's declared flags: 0 no most, 1 a most, 3 shared */
  memoryFlags?: number
  /** the interface version it says it is for */
  version?: number
  /** it holds forces: of Count alone, and it keeps what it was last told and how often. 'hang': telling it never returns */
  force?: boolean | 'hang'
  /** what oip_force is exported as: not a function */
  forceIs?: 'memory'
  /** a garbage-collected type among the types */
  gcType?: boolean
  /** it exports `_initialize`, as a WASI reactor does, which sets Count to 100 */
  initialize?: boolean
}

export function fixtureModule(o: FixtureOptions = {}): Uint8Array<ArrayBuffer> {
  const I32 = 0x7f
  const I64 = 0x7e
  const types = [
    [0x60, 0, 0],
    [0x60, 1, I32, 0],
    [0x60, 0, 1, I32],
    [0x60, 0, 1, I64],
    [0x60, 3, I32, I32, I32, 0],
    [0x60, 4, I32, I32, I32, I32, 0],
    ...(o.gcType ? [[0x5f, 0]] : []),
  ]
  const imports = [
    [...text('oip'), ...text('now_ns'), 0, 3],
    [...text('oip'), ...text('fault'), 0, 4],
    ...(o.imports ? [[...text(o.importFrom ?? 'oip'), ...text(o.imports), 0, 0]] : []),
  ]
  const n = imports.length
  const field = (off: number): number[] => int(INST + off)
  const forever = [0x03, 0x40, 0x0c, 0, 0x0b]
  const mode = (m: number, body: number[]): number[] => [...field(at.Mode), 0x28, 2, 0, ...int(m), 0x46, 0x04, 0x40, ...body, 0x0b]
  const run = [
    // Count goes on by one, or by none while it is held
    ...field(at.Count), ...field(at.Count), 0x28, 2, 0, ...int(1), ...field(at.Held), 0x28, 2, 0, 0x6b, 0x6a, 0x36, 2, 0,
    ...field(at.Run), ...field(at.Eye), 0x2d, 0, 0, 0x3a, 0, 0,
    ...field(at.At), 0x10, 0, 0x37, 3, 0,
    // the output image's bit 2 follows the input image's bit 3
    ...int(IMAGE_Q), ...int(IMAGE_I), 0x2d, 0, 0, ...int(1), 0x76, ...int(4), 0x71, 0x3a, 0, 0,
    ...mode(1, forever),
    ...mode(2, [...int(1), ...int(WHERE), ...int(WHERE_TEXT.length), 0x10, 1]),
    ...mode(3, [...field(at.Grown), ...int(1), 0x40, 0, 0x36, 2, 0]),
    ...mode(4, [0x00]),
    ...(o.imports ? mode(5, [0x10, 2]) : []),
  ]
  const body = (code: number[]): number[] => [...leb(code.length + 2), 0, ...code, 0x0b]
  const arg = (k: number): number[] => [...field(at.Last + 4 * k), 0x20, k, 0x36, 2, 0]
  const forcing = [
    ...(o.force === 'hang' ? forever : []),
    ...field(at.Calls), ...field(at.Calls), 0x28, 2, 0, ...int(1), 0x6a, 0x36, 2, 0,
    ...arg(0), ...arg(1), ...arg(2), ...arg(3),
    // the third of the manifest's variables is Count
    0x20, 0, ...int(2), 0x46, 0x04, 0x40, ...field(at.Held), 0x20, 3, 0x36, 2, 0, 0x0b,
  ]
  const initialize = [...field(at.Count), ...int(100), 0x36, 2, 0]
  const codes = [body(o.hangInit ? forever : []), body(run), body(int(o.version ?? 1)), ...(o.force ? [body(forcing)] : []), ...(o.initialize ? [body(initialize)] : [])]
  const flags = o.memoryFlags ?? 0
  const pages = o.pages ?? 1
  const exports = [
    [...text('memory'), 2, 0],
    [...text('oip_init'), 0, n],
    [...text('oip_run_task'), 0, n + 1],
    [...text('oip_interface'), 0, n + 2],
    ...(o.force ? [[...text('oip_force'), 0, n + 3]] : o.forceIs ? [[...text('oip_force'), 2, 0]] : []),
    ...(o.initialize ? [[...text('_initialize'), 0, n + 3 + (o.force ? 1 : 0)]] : []),
  ]
  const data = [
    [0, ...int(WHERE), 0x0b, ...text(WHERE_TEXT)],
  ]
  return Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, list(types)),
    ...section(2, list(imports)),
    ...section(3, list([[0], [1], [2], ...(o.force ? [[5]] : []), ...(o.initialize ? [[0]] : [])])),
    ...section(5, list([[flags, ...leb(pages), ...(flags & 1 ? leb(Math.max(pages, 4096)) : [])]])),
    ...section(7, list(exports)),
    ...section(10, list(codes)),
    ...section(11, list(data)),
  ])
}

/** The manifest that goes with {@link fixtureModule}; `module` is the SHA-256 of the one it goes with. */
export function fixtureManifest(module: string): Record<string, unknown> {
  const v = (name: string, type: string, off: number, more: object = {}) => ({ name: `L1.${name}`, type, at: INST + off, ...more })
  return {
    oip: 1,
    module,
    tasks: [{ name: 'Fast', kind: 'periodic', intervalNs: 10_000_000, priority: 1, programs: ['L1'] }],
    variables: [
      v('Eye', 'BOOL', at.Eye), v('Run', 'BOOL', at.Run), v('Count', 'DINT', at.Count), v('At', 'TIME', at.At), v('Wide', 'LINT', at.At), v('Mode', 'DINT', at.Mode), v('Grown', 'DINT', at.Grown),
      { name: 'In3', type: 'BOOL', at: IMAGE_I, bit: 3, address: '%IX0.3' },
      { name: 'Out2', type: 'BOOL', at: IMAGE_Q, bit: 2, address: '%QX0.2' },
    ],
  }
}
