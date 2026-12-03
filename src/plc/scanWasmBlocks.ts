// The edges, the counters and the bistables written in a body itself, over the block's record in the arena: what
// runtime.ts's objects do for the walker, instruction for instruction (docs/plc-typed-storage.md, "WebAssembly
// bodies"). Each is a few loads, compares and stores. As a call to the host a counter measured about 50 ns and an edge
// about 17, against 3 for a timer written this way. The timers are in scanWasmCalls.ts (timerBlock).

import { identKey } from './program'
import { counterRange, typedCounter } from './runtime'
import type { Emitter } from './scanWasm'
import { I32, I64, VOID } from './scanWasmBase'
import type { TypeLayout } from './typed/layout'
import type { FbType, ScalarType } from './types'

type Rec = Extract<TypeLayout, { kind: 'struct' }>

/**
 * A standard block's call, written in the body. `f` is the local holding the instance's address, and `given` the
 * local of each input the call gives, as an f64, by its name in upper case. An input the call leaves out has the
 * value the block's record keeps. False for a block that is not written here.
 */
export function standardBlock(em: Emitter, blk: FbType, f: number, given: ReadonlyMap<string, number>, rec: Rec): boolean {
  const w = em.w
  const off = (field: string): number => rec.byKey.get(identKey(field))!.off
  const inst = (): void => void w.u8(0x20).uleb(f)
  const get = (local: number) => (): void => void w.u8(0x20).uleb(local)
  const i32 = (n: number) => (): void => void w.u8(0x41).sleb(n)
  const load8 = (field: string): void => {
    inst()
    w.u8(0x2d).uleb(0).uleb(off(field))
  }
  const store8 = (field: string, value: () => void): void => {
    inst()
    value()
    w.u8(0x3a).uleb(0).uleb(off(field))
  }
  const when = (then: () => void, otherwise?: () => void): void => {
    w.u8(0x04).u8(VOID)
    then()
    if (otherwise) {
      w.u8(0x05)
      otherwise()
    }
    w.u8(0x0b)
  }
  /** a given input as a BOOL: any number but zero (runtime.ts bool) */
  const truth = (v: number): void => {
    get(v)()
    w.u8(0x44).f64(0).u8(0x62)
  }
  /** the first of `names` the call gives, kept in the record as a BOOL */
  const keep = (field: string, ...names: string[]): void => {
    const v = names.map((n) => given.get(n)).find((x) => x !== undefined)
    if (v !== undefined) store8(field, () => truth(v))
  }
  /** an edge's input in a local: the one the call gives, or as the last call left it in `prev` */
  const edgeInput = (name: string, prev: string): number => {
    const v = given.get(name)
    const local = em.local(I32)
    if (v !== undefined) truth(v)
    else {
      load8(prev)
      w.u8(0x41).sleb(0).u8(0x47)
    }
    w.u8(0x21).uleb(local)
    return local
  }
  /** `input` is true and `prev` holds false */
  const rising = (input: number, prev: string): void => {
    get(input)()
    load8(prev)
    w.u8(0x45).u8(0x71)
  }

  if (blk === 'R_TRIG' || blk === 'F_TRIG') {
    const clk = edgeInput('CLK', 'prev')
    if (blk === 'R_TRIG') store8('Q', () => rising(clk, 'prev'))
    else
      store8('Q', () => {
        get(clk)()
        w.u8(0x45)
        load8('prev')
        w.u8(0x41).sleb(0).u8(0x47).u8(0x71)
      })
    store8('prev', get(clk))
    return true
  }
  if (blk === 'SR') {
    keep('R', 'R', 'RESET')
    keep('S1', 'S1', 'SET1')
    load8('R')
    when(() => store8('Q1', i32(0)))
    // set is dominant, so it is applied last
    load8('S1')
    when(() => store8('Q1', i32(1)))
    return true
  }
  if (blk === 'RS') {
    keep('S', 'S', 'SET')
    keep('R1', 'R1', 'RESET1')
    load8('S')
    when(() => store8('Q1', i32(1)))
    // reset is dominant, so it is applied last
    load8('R1')
    when(() => store8('Q1', i32(0)))
    return true
  }

  const counter: { kind: 'CTU' | 'CTD' | 'CTUD'; type: ScalarType } | null = blk === 'CTU' || blk === 'CTD' || blk === 'CTUD' ? { kind: blk, type: 'INT' } : typedCounter(blk)
  if (!counter) return false
  const { kind, type } = counter
  // the count is worked out as an i64 whatever its type, and read from and stored into the record at the type's width
  const [load, store] = type === 'INT' ? [0x32, 0x3d] : type === 'DINT' ? [0x34, 0x3e] : type === 'UDINT' ? [0x35, 0x3e] : [0x29, 0x37]
  // (a UDINT read into an i64 is never negative, so only a ULINT needs the unsigned compares)
  const unsigned = type === 'ULINT'
  const { min, max } = type === 'INT' ? { min: -32768n, max: 32767n } : counterRange(type)
  const cv = em.local(I64)
  const pv = em.local(I64)
  const i64 = (n: bigint) => (): void => void w.u8(0x42).slebBig(BigInt.asIntN(64, n))
  const loadCount = (field: string): void => {
    inst()
    w.u8(load).uleb(0).uleb(off(field))
  }
  const count = (by: number): void => void w.u8(0x20).uleb(cv).u8(0x42).sleb(1).u8(by > 0 ? 0x7c : 0x7d).u8(0x21).uleb(cv)
  /** `cv` compared with what `other` leaves */
  const compare = (other: () => void, signedOp: number): void => {
    get(cv)()
    other()
    w.u8(signedOp + (unsigned ? 1 : 0))
  }
  const [LT, GT, LE, GE] = [0x53, 0x55, 0x57, 0x59]
  const set = (value: () => void) => (): void => {
    value()
    w.u8(0x21).uleb(cv)
  }

  const cu = kind === 'CTD' ? -1 : edgeInput('CU', kind === 'CTUD' ? 'prevU' : 'prev')
  const cd = kind === 'CTU' ? -1 : edgeInput('CD', kind === 'CTUD' ? 'prevD' : 'prev')
  // A given PV is kept at the type's width: the store takes the low bits of its whole part, which is the walker's
  // wrap. A 64-bit one is not given here: the call has stored it exactly already (scanWasmCalls.ts blockCall).
  const givenPv = given.get('PV')
  if (givenPv !== undefined) {
    inst()
    get(givenPv)()
    w.op(0xfc, 0x06).u8(store).uleb(0).uleb(off('PV'))
  }
  loadCount('PV')
  w.u8(0x21).uleb(pv)
  // every input is kept before any acts: a reset still keeps the LD it was given
  if (kind !== 'CTD') keep('R', 'RESET', 'R')
  if (kind !== 'CTU') keep('LD', 'LD')
  loadCount('CV')
  w.u8(0x21).uleb(cv)
  const up = (prev: string): void => {
    rising(cu, prev)
    compare(i64(max), LT)
    w.u8(0x71)
    when(() => count(1))
  }
  const down = (prev: string, floor: bigint): void => {
    rising(cd, prev)
    compare(i64(floor), GT)
    w.u8(0x71)
    when(() => count(-1))
  }
  if (kind === 'CTU') {
    load8('R')
    when(set(i64(0n)), () => up('prev'))
  } else if (kind === 'CTD') {
    load8('LD')
    when(set(get(pv)), () => down('prev', 0n))
  } else {
    load8('R')
    when(set(i64(0n)), () => {
      load8('LD')
      when(set(get(pv)), () => {
        up('prevU')
        down('prevD', min)
      })
    })
  }
  inst()
  get(cv)()
  w.u8(store).uleb(0).uleb(off('CV'))
  if (kind === 'CTUD') {
    store8('prevU', get(cu))
    store8('prevD', get(cd))
    store8('QU', () => compare(get(pv), GE))
    store8('QD', () => compare(i64(0n), LE))
  } else {
    store8('prev', get(kind === 'CTU' ? cu : cd))
    store8('Q', () => (kind === 'CTU' ? compare(get(pv), GE) : compare(i64(0n), LE)))
  }
  return true
}
