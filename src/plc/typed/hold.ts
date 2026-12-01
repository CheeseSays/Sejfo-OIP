// Values held by a force (LocalPlcLink.setForces) in a typed program: held through the whole scan, against what the
// program writes to them, and inside function blocks too (docs/plc-typed-storage.md, "Forces").
//
// A program that holds nothing runs the bodies it always did, so a force costs a scan nothing until there is one. The
// first one generates each body again, with a call after every statement that writes: it stores the held values over
// what the statement stored. Both sets are over the same memory, so going from one to the other moves no state.
//
// The held values are code in a module of their own, which the bodies call through the program's table. Changing a
// force makes that one small module again and no body.

import { heldValue } from '../held'
import { is64, wrap, wrap64 } from '../runtime'
import { Bytes, F64, HOLD_APPLY, HOLD_INPUT, HOLD_INPUT64, I32, I64, linkOf, placeOf } from '../scanWasmBase'
import type { ScalarType, TagValue } from '../types'
import { memoryOf } from './arena'
import type { ScalarLayout } from './layout'
import type { TypedProgram } from './pou'

/** One place a force names. `bit`: one bit of the word there. `input`: a standard block's input, which is held as what
 *  a call gives it and not stored by itself: the block may keep it as an edge's previous value, and a call that never
 *  came gave it nothing. */
export interface HoldPlace {
  addr: number
  layout: ScalarLayout
  bit?: number
  input?: true
  /** it is inside a function block */
  inside?: true
  /** an input the block keeps only as an edge's previous value: stored, it would hide an edge or make one */
  edge?: true
}

/** The program's held values: the module that stores them, over its memory. */
export interface Holding {
  /** every held value into its place: before a scan, and after it */
  apply(): void
}

/** the value a force holds a place at, as the place stores it (held.ts heldValue is the walker's); null when it cannot */
function stored(p: HoldPlace, v: TagValue): number | bigint | null {
  const t = p.layout.scalar
  const x = heldValue(p.bit !== undefined ? 'BOOL' : p.layout.enumerated ? 'ENUM' : t, v)
  return x === null ? null : typeof x === 'bigint' ? x : Number(x)
}

const OPS: Partial<Record<ScalarType, [store: number, load: number, align: number]>> = {
  BOOL: [0x3a, 0x2d, 0], SINT: [0x3a, 0x2d, 0], USINT: [0x3a, 0x2d, 0], BYTE: [0x3a, 0x2d, 0],
  INT: [0x3b, 0x2f, 1], UINT: [0x3b, 0x2f, 1], WORD: [0x3b, 0x2f, 1],
  DINT: [0x36, 0x28, 2], UDINT: [0x36, 0x28, 2], DWORD: [0x36, 0x28, 2],
  LINT: [0x37, 0x29, 3], ULINT: [0x37, 0x29, 3], LWORD: [0x37, 0x29, 3],
}

/** The module that stores `held`: `apply`, and `input` and `input64`, which answer what a standard block's call is
 *  given for the input kept at an address. */
function moduleOf(held: readonly { place: HoldPlace; value: number | bigint }[]): Uint8Array {
  const apply = new Bytes().uleb(0) // no locals
  const input = new Bytes().uleb(0)
  const input64 = new Bytes().uleb(0)
  for (const { place: p, value } of held) {
    const t = p.layout.scalar
    if (p.input) {
      // if the address is this one, its value
      const f = typeof value === 'bigint' ? input64 : input
      f.u8(0x20).uleb(0).u8(0x41).sleb(p.addr).u8(0x46).u8(0x04).u8(0x40)
      if (typeof value === 'bigint') f.u8(0x42).slebBig(value)
      else f.u8(0x44).f64(value)
      f.u8(0x0f).u8(0x0b)
      continue
    }
    apply.u8(0x41).sleb(p.addr)
    const ops = OPS[t]
    if (p.bit !== undefined && ops) {
      // the word there, with the bit set or cleared
      apply.u8(0x41).sleb(p.addr).u8(ops[1]).uleb(ops[2]).uleb(0)
      const bit = 1n << BigInt(p.bit)
      if (is64(t)) apply.u8(0x42).slebBig(value ? bit : ~bit).u8(value ? 0x84 : 0x83)
      else apply.u8(0x41).sleb(Number(BigInt.asIntN(32, value ? bit : ~bit))).u8(value ? 0x72 : 0x71)
      apply.u8(ops[0]).uleb(ops[2]).uleb(0)
    } else if (typeof value === 'bigint') apply.u8(0x42).slebBig(value).u8(0x37).uleb(3).uleb(0)
    else if (ops) apply.u8(0x41).sleb(value | 0).u8(ops[0]).uleb(ops[2]).uleb(0)
    else if (t === 'REAL') apply.u8(0x44).f64(value).u8(0xb6).u8(0x38).uleb(2).uleb(0)
    else apply.u8(0x44).f64(value).u8(0x39).uleb(3).uleb(0)
  }
  apply.u8(0x0b)
  input.u8(0x20).uleb(1).u8(0x0b)
  input64.u8(0x20).uleb(1).u8(0x0b)
  const out = new Bytes().op(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00)
  const section = (id: number, b: Bytes): void => void out.u8(id).uleb(b.len).bytes(b)
  section(1, new Bytes().uleb(3).op(0x60, 0x00, 0x00).op(0x60, 0x02, I32, F64, 0x01, F64).op(0x60, 0x02, I32, I64, 0x01, I64))
  section(2, new Bytes().uleb(1).name('e').name('mem').op(0x02, 0x00).uleb(1))
  section(3, new Bytes().uleb(3).uleb(0).uleb(1).uleb(2))
  section(7, new Bytes().uleb(3).name('apply').u8(0x00).uleb(0).name('input').u8(0x00).uleb(1).name('input64').u8(0x00).uleb(2))
  section(10, new Bytes().uleb(3).uleb(apply.len).bytes(apply).uleb(input.len).bytes(input).uleb(input64.len).bytes(input64))
  return out.done()
}

/** Make `held` what the program holds: the whole set. */
export function holdValues(tp: TypedProgram, held: readonly { place: HoldPlace; value: TagValue }[]): Holding {
  const memory = memoryOf(tp.arena!.buffer)!
  const link = linkOf(memory)
  const list = held.flatMap(({ place, value }) => {
    const v = stored(place, value)
    return v === null ? [] : [{ place, value: v }]
  })
  const made = new WebAssembly.Instance(new WebAssembly.Module(moduleOf(list) as BufferSource), { e: { mem: memory } }).exports as { apply: () => void; input: unknown; input64: unknown }
  link.table.set(placeOf(link, HOLD_APPLY), made.apply as never)
  link.table.set(placeOf(link, HOLD_INPUT), made.input as never)
  link.table.set(placeOf(link, HOLD_INPUT64), made.input64 as never)
  return { apply: made.apply }
}

/** Store a value inside a function block once. False for a place that takes none. */
export function pokePlace(tp: TypedProgram, p: HoldPlace, v: TagValue): boolean {
  if (!p.inside || p.edge || !holdable(p, v)) return false
  const x = stored(p, v)!
  const arena = tp.arena!
  if (p.bit === undefined) {
    arena.store(p.layout, p.addr, p.layout.scalar === 'BOOL' ? x !== 0 : x)
    return true
  }
  const t = p.layout.scalar
  const word = BigInt(arena.raw(p.layout, p.addr) as number | bigint)
  const mask = 1n << BigInt(p.bit)
  const next = x ? word | mask : word & ~mask
  arena.store(p.layout, p.addr, is64(t) ? wrap64(t, next) : wrap(t, Number(BigInt.asIntN(32, next))))
  return true
}

/** Can a force hold this place at this value? */
export const holdable = (p: HoldPlace, v: TagValue): boolean => stored(p, v) !== null && (p.bit === undefined || OPS[p.layout.scalar] !== undefined)
