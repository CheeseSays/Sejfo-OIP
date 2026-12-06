// The motion kernel over the typed arena: a function of its instance's address and its inputs as a call gives them
// (undefined for an input the call leaves out). Every offset comes from the block's layout (layout.ts BLOCKS), so the
// code and the layout cannot disagree about where a field is. Every other standard block is written by a body itself
// (scanWasmCalls.ts timerBlock, scanWasmBlocks.ts); runtime.ts's objects stay the walker's, so the oracle compares two
// implementations of each (docs/plc-typed-storage.md, "Layout").

import { bool, num } from '../runtime'
import type { FbType, TagValue } from '../types'
import type { Arena } from './arena'
import { BLOCKS } from './layout'
import { MotionChannel, type MotionOutputs } from '../motionChannel'

type In = TagValue | undefined

const off = (t: FbType, field: string): number => BLOCKS[t].byKey.get(field.toUpperCase())!.off

/** The block's call, over one arena: what a body is handed as `blk_AXIS_KERNEL`. The parameters after the instance are
 *  the block's inputs in runtime.ts FB_INPUTS order. */
export function blocksOver(a: Arena, channels: Map<number, MotionChannel>): Record<string, (...args: never[]) => void> {
  const { I16, I32, F64, U8 } = a
  const ak = { cmdId: off('AXIS_KERNEL', 'CMDID'), curCmd: off('AXIS_KERNEL', 'CURCMD'), doneCmd: off('AXIS_KERNEL', 'DONECMD'), qLo: off('AXIS_KERNEL', 'QLO'), qHi: off('AXIS_KERNEL', 'QHI'), state: off('AXIS_KERNEL', 'STATE'), x: off('AXIS_KERNEL', 'X'), vel: off('AXIS_KERNEL', 'VEL'), err: off('AXIS_KERNEL', 'ERR'), powered: off('AXIS_KERNEL', 'POWERED'), homed: off('AXIS_KERNEL', 'HOMED') }
  const mo: MotionOutputs = { cmdId: 0, curCmd: 0, doneCmd: 0, state: 0, x: 0, v: 0, error: 0, qLo: 0, qHi: -1, powered: false, homed: false }

  return {
    // The motion kernel: its plan lives in a channel per instance, kept in `channels` by the instance's address (stable
    // for the program's life, unique per instance); the record holds its outputs, written after every call. The table
    // is the program's (TypedProgram.motion), which empties it on a restart.
    blk_AXIS_KERNEL(b: number, CMD: In, P: In, V: In, A: In, D: In, BUF: In, LIMITS: In, LIMITPOS: In, LIMITNEG: In, LIMITDEC: In, now: number): void {
      let ch = channels.get(b)
      if (!ch) channels.set(b, (ch = new MotionChannel()))
      ch.call({ cmd: num(CMD ?? 0), p: num(P ?? 0), v: num(V ?? 0), a: num(A ?? 0), d: num(D ?? 0), buffered: bool(BUF ?? false), limits: bool(LIMITS ?? false), limitPos: num(LIMITPOS ?? 0), limitNeg: num(LIMITNEG ?? 0), limitDecel: num(LIMITDEC ?? 0) }, now, mo)
      I32[(b + ak.cmdId) >> 2] = mo.cmdId
      I32[(b + ak.curCmd) >> 2] = mo.curCmd
      I32[(b + ak.doneCmd) >> 2] = mo.doneCmd
      I32[(b + ak.qLo) >> 2] = mo.qLo
      I32[(b + ak.qHi) >> 2] = mo.qHi
      I16[(b + ak.state) >> 1] = mo.state
      F64[(b + ak.x) >> 3] = mo.x
      F64[(b + ak.vel) >> 3] = mo.v
      I16[(b + ak.err) >> 1] = mo.error
      U8[b + ak.powered] = mo.powered ? 1 : 0
      U8[b + ak.homed] = mo.homed ? 1 : 0
    },
  }
}
