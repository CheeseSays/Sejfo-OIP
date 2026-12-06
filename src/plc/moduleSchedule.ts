// Part of `npm run check-module`: does a task scan each time the app asks, or only when the module decides it is due?
// A module shows no scan count, so one is looked for among its values, and a program may be one this cannot tell.

import type { CompiledProgram, TagValue } from './types'

const CALLS = 60
const COUNTS: ReadonlySet<string> = new Set(['SINT', 'INT', 'DINT', 'USINT', 'UINT', 'UDINT'])

export type ScheduleAnswer = 'every call' | 'skips calls' | 'cannot tell'

/** The most one call moved `name`, or null when a call left it or it turned back. */
function mostMoved(rows: readonly Readonly<Record<string, TagValue>>[], name: string): number | null {
  let way = 0
  let most = 0
  for (let k = 1; k < rows.length; k++) {
    const step = Number(rows[k]![name]) - Number(rows[k - 1]![name])
    if (step === 0 || (way !== 0 && Math.sign(step) !== way)) return null
    way = Math.sign(step)
    most = Math.max(most, Math.abs(step))
  }
  return most
}

/**
 * Task `index` alone, on a fresh program each time, called at its interval, at seven of them and at a seventh. A count
 * of scans moves on every call at the first two, and no further at the second. One made from the clock moves seven
 * times as far, and is left out. At a seventh of the interval, a call that changes nothing scanned nothing.
 *
 * A program that counts by the clock (one for each 10 ms that passed) may answer as a module that skips calls does, so
 * that answer is a warning.
 */
export function scansEachCall(make: () => CompiledProgram, index: number, periodSec: number): ScheduleAnswer {
  const run = (dt: number): Record<string, TagValue>[] => {
    const p = make()
    const rows: Record<string, TagValue>[] = []
    for (let k = 0; k < CALLS; k++) {
      p.scanTask(index, dt)
      rows.push({ ...p.watch })
    }
    return rows
  }
  const usual = run(periodSec)
  const long = run(periodSec * 7)
  const types = make().memoryTypes
  const counts = Object.keys(usual[0]!).filter((n) => {
    if (!COUNTS.has(types[n] ?? '')) return false
    const most = mostMoved(usual, n)
    const far = mostMoved(long, n)
    return most !== null && far !== null && far <= most
  })
  if (counts.length === 0) return 'cannot tell'
  const short = run(periodSec / 7)
  if (counts.some((n) => mostMoved(short, n) !== null)) return 'every call'
  const names = Object.keys(short[0]!)
  const idle = short.some((row, k) => k > 0 && names.every((n) => Object.is(row[n], short[k - 1]![n])))
  return idle ? 'skips calls' : 'cannot tell'
}
