// The standard functions a body written as WebAssembly works out itself (scanWasm.ts): the real arithmetic, the
// conversions between numbers, and the math set by a direct import. A call of the host's function costs about 50 ns,
// ten times the arithmetic around it. Each must answer what evalBuiltin answers, bit for bit (scanWasmMath.test.ts).

import { numericConversion } from './builtins'
import { is64, isInt, isReal, isString, isTime, isCalendar, wrap } from './runtime'
import type { Emitter } from './scanWasm'
import { F64, I32, I64, isLong, isWidth, kindOf, type Kind } from './scanWasmBase'
import type { Expr, ScalarType } from './types'

/** The math set: no instruction computes these, so each is the engine's own function, called with nothing between. */
const MATH: Readonly<Record<string, (...x: number[]) => number>> = {
  LN: Math.log, LOG: Math.log10, EXP: Math.exp, SIN: Math.sin, COS: Math.cos, TAN: Math.tan, ASIN: Math.asin, ACOS: Math.acos, ATAN: Math.atan, EXPT: Math.pow,
}
/** A fold over the arguments in order, each step rounded when the result is a REAL. */
const FOLD: Readonly<Record<string, number>> = { ADD: 0xa0, SUB: 0xa1, MUL: 0xa2, DIV: 0xa3, MIN: 0xa4, MAX: 0xa5 }

/** How far from zero a real still converts by way of an i64. Past it, and for a NaN, the host's `wrap` answers. */
const I64_SAFE = 2 ** 62

/** `e` written in place, or null for a call the host makes. Nothing is written when it is null. */
export function nativeBuiltin(em: Emitter, e: Extract<Expr, { node: 'call' }>): Kind | null {
  const { w } = em
  const { name, args } = e
  const t = e.t
  if (t === undefined || !args.every((a) => a.t !== undefined && a.node !== 'str' && (isInt(a.t) || isReal(a.t) || a.t === 'BOOL' || isTime(a.t)))) return null
  const conversion = numericConversion(name)
  if (conversion) return args.length === 1 && e.t === conversion.dst ? convert(em, args[0]!, conversion.src, conversion.dst) : null
  if (name === 'TRUNC') {
    fromReal(em, em.num(args[0]!), 'DINT', false)
    return kindOf('DINT')
  }
  if (!isReal(t)) return null
  const f32 = (): void => {
    if (t === 'REAL') w.u8(0xb6).u8(0xbb)
  }
  const arg = (k: number): void => em.toF(em.num(args[k]!))
  if (name === 'SQRT' || name === 'ABS') {
    arg(0)
    w.u8(name === 'SQRT' ? 0x9f : 0x99)
    f32()
    return 'f'
  }
  if (FOLD[name] !== undefined) {
    arg(0)
    for (let k = 1; k < args.length; k++) {
      arg(k)
      w.u8(FOLD[name]!)
      // (the least of several is rounded once, which rounding each of them does not change)
      f32()
    }
    if (args.length === 1) f32()
    return 'f'
  }
  if (name === 'LIMIT') {
    // min(max(IN, MN), MX). The arguments are worked out in order, and MAX and MIN take either first.
    arg(0)
    arg(1)
    w.u8(0xa5)
    arg(2)
    w.u8(0xa4)
    f32()
    return 'f'
  }
  if (name === 'MOVE') {
    arg(0)
    return 'f'
  }
  if (name === 'SEL') {
    const g = em.local(I32)
    em.cond(args[0]!)
    w.u8(0x21).uleb(g)
    arg(1)
    arg(2)
    // (select takes its first when the condition holds)
    w.u8(0x20).uleb(g).u8(0x45).u8(0x1b)
    return 'f'
  }
  const fn = MATH[name]
  if (!fn) return null
  for (let k = 0; k < args.length; k++) arg(k)
  w.u8(0x10).uleb(em.import(`math_${name}`, args.map(() => F64), [F64], () => fn))
  f32()
  return 'f'
}

/** A conversion between numbers, by runtime.ts conv. */
function convert(em: Emitter, a: Expr, src: ScalarType, dst: ScalarType): Kind | null {
  const { w } = em
  if (isString(src) || isString(dst) || isCalendar(src) || isCalendar(dst)) return null
  // a real read as a 64-bit integer, or rounded to a duration's whole milliseconds, is the host's
  if ((is64(dst) || isTime(dst)) && (isReal(a.t!) || isTime(a.t!) || isReal(src))) return null
  if (dst === 'BOOL') {
    em.cond(a)
    return 'b'
  }
  const k = em.num(a)
  if (isWidth(dst)) {
    if (k === 'f') fromReal(em, k, dst, isReal(src))
    else {
      // the low bits, as a narrower integer keeps them
      if (isLong(k)) w.u8(0xa7)
      em.wrapI(dst)
    }
    return kindOf(dst)
  }
  if (is64(dst)) {
    if (k === 'f') w.op(0xfc, 0x06)
    else em.toL(k)
    return kindOf(dst)
  }
  em.toF(k)
  if (dst === 'REAL') w.u8(0xb6).u8(0xbb)
  return 'f'
}

/** The number on the stack as a `dst` of at most 32 bits: rounded to even when it is a real being converted, or else
 *  cut off, and its low bits. */
function fromReal(em: Emitter, k: Kind, dst: ScalarType, round: boolean): void {
  const { w } = em
  em.toF(k)
  if (round) w.u8(0x9e)
  const v = em.local(F64)
  w.u8(0x22).uleb(v).u8(0x99).u8(0x44).f64(I64_SAFE).u8(0x63)
  w.u8(0x04).u8(I64)
  w.u8(0x20).uleb(v).op(0xfc, 0x06)
  em.wrapL(dst)
  w.u8(0x05)
  w.u8(0x41).sleb(em.wk(dst)).u8(0x20).uleb(v).u8(0x10).uleb(em.import('wrapF', [I32, F64], [F64], (h) => (ti: number, x: number) => wrap(h.W[ti] as ScalarType, x)))
  w.op(0xfc, 0x06)
  w.u8(0x0b).u8(0xa7)
}
