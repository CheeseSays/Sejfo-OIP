// What both scan engines share of forced values (docs/plc-typed-storage.md, "Forces"): the value a force holds a place
// at, and the walker's own holding of them. The typed engine's is typed/hold.ts.

import { coerceScalar } from './pou'
import { big, bool, type Fb, is64, num, wrap, wrap64 } from './runtime'
import type { ScalarType, TagValue, Value } from './types'
import { isStringType } from './types'

/** the bits of a word of each integer type */
export const BITS: Partial<Record<ScalarType, number>> = { SINT: 8, USINT: 8, BYTE: 8, INT: 16, UINT: 16, WORD: 16, DINT: 32, UDINT: 32, DWORD: 32, LINT: 64, ULINT: 64, LWORD: 64 }

/** A standard block's inputs by the longer names a call may use (runtime.ts FB_INPUTS). */
export const INPUT_ALIASES: Readonly<Record<string, string>> = { RESET: 'R', SET: 'S', SET1: 'S1', RESET1: 'R1' }

/** The value a force holds a place of type `t` at, as the place stores it. Null for a text, which is not forced, and
 *  for a value its type does not hold (a number that is not finite, into an integer). */
export function heldValue(t: ScalarType | 'ENUM', v: TagValue): Value | null {
  if (t !== 'ENUM' && isStringType(t)) return null
  if (t === 'BOOL') return bool(v)
  if (typeof v === 'string') return null
  if (t === 'ENUM') return wrap('INT', num(v))
  try {
    return is64(t) ? wrap64(t, big(v)) : coerceScalar(t, v)
  } catch {
    return null
  }
}

/** One forced value of a program on the walker: a place and how to store it (`inside`: in a function block), or a
 *  standard block's input. */
export type HeldPlace = { set(): void; inside?: boolean } | { fb: Fb; input: string; value: Value }

/** The values a program on the walker holds. */
export class WalkerHolding {
  readonly #sets: (() => void)[] = []
  readonly #inputs = new Map<Fb, { input: string; value: Value }[]>()

  constructor(places: readonly HeldPlace[]) {
    for (const p of places) {
      if ('set' in p) this.#sets.push(p.set)
      else this.#inputs.set(p.fb, [...(this.#inputs.get(p.fb) ?? []), p])
    }
  }

  /** every held value into its place */
  apply(): void {
    for (const set of this.#sets) set()
  }

  /** what a call gives a standard block, with the inputs that are held */
  give(fb: Fb, args: Record<string, Value>): void {
    for (const { input, value } of this.#inputs.get(fb) ?? []) {
      // (the longer name of an input wins over the short one, so a call that uses it is given the value by it too)
      for (const name of Object.keys(args)) if (INPUT_ALIASES[name.toUpperCase()] === input) args[name] = value
      args[input] = value
    }
  }
}
