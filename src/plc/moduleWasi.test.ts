import { describe, expect, it } from 'vitest'
import { moduleWasi, WasiExit } from './moduleWasi'

const setup = () => {
  const memory = new DataView(new ArrayBuffer(4096))
  let now = 0n
  const wasi = moduleWasi({ memory: () => memory, now: () => now })
  const call = (name: string, ...a: (number | bigint)[]): unknown => wasi.provide(name)(...a)
  return { memory, wasi, call, at: (ns: bigint) => (now = ns) }
}

describe('WASI as a controller module sees it', () => {
  it('reads simulated time on both clocks, never zero', () => {
    const { memory, call, at } = setup()
    expect(call('clock_time_get', 1, 0n, 8)).toBe(0)
    expect(memory.getBigUint64(8, true)).toBe(1_000_000_000n)
    at(2_500_000_000n)
    call('clock_time_get', 1, 0n, 8)
    expect(memory.getBigUint64(8, true)).toBe(3_500_000_000n)
    call('clock_time_get', 0, 0n, 16)
    expect(memory.getBigUint64(16, true)).toBe(946_684_802_500_000_000n)
  })

  it('gives the same random bytes after every start', () => {
    const { memory, wasi, call } = setup()
    call('random_get', 100, 16)
    const first = new Uint8Array(memory.buffer, 100, 16).slice()
    expect(new Set(first).size).toBeGreaterThan(4)
    call('random_get', 100, 16)
    expect(new Uint8Array(memory.buffer, 100, 16)).not.toEqual(first)
    wasi.reset()
    call('random_get', 100, 16)
    expect(new Uint8Array(memory.buffer, 100, 16)).toEqual(first)
  })

  it('keeps what is written to stdout and stderr for a fault, and refuses any other descriptor', () => {
    const { memory, wasi, call } = setup()
    const text = new TextEncoder().encode('\npanic: index out of range\n\ngoroutine 1\n')
    new Uint8Array(memory.buffer).set(text, 200)
    memory.setUint32(0, 200, true)
    memory.setUint32(4, text.length, true)
    expect(call('fd_write', 2, 0, 1, 64)).toBe(0)
    expect(memory.getUint32(64, true)).toBe(text.length)
    expect(wasi.said()).toBe('panic: index out of range')
    wasi.mark()
    expect(wasi.said()).toBe('')
    expect(call('fd_write', 3, 0, 1, 64)).toBe(8)
  })

  it('ends a wait on the clock at once, and refuses one on a descriptor', () => {
    const { memory, call } = setup()
    // two subscriptions of 48 bytes from 0: a clock (tag 0) and a read (tag 1)
    memory.setBigUint64(0, 7n, true)
    memory.setUint8(8, 0)
    memory.setBigUint64(48, 9n, true)
    memory.setUint8(56, 1)
    expect(call('poll_oneoff', 0, 512, 2, 1024)).toBe(0)
    expect(memory.getUint32(1024, true)).toBe(2)
    expect([memory.getBigUint64(512, true), memory.getUint16(520, true), memory.getUint8(522)]).toEqual([7n, 0, 0])
    expect([memory.getBigUint64(544, true), memory.getUint16(552, true), memory.getUint8(554)]).toEqual([9n, 8, 1])
  })

  it('opens no folder, has no arguments or environment, and answers the rest with ENOSYS', () => {
    const { memory, call } = setup()
    memory.setUint32(0, 5, true)
    expect(call('args_sizes_get', 0, 4)).toBe(0)
    expect(memory.getUint32(0, true)).toBe(0)
    expect(call('fd_prestat_get', 3, 0)).toBe(8)
    for (const name of ['path_open', 'fd_read', 'sock_accept', 'constructor', 'toString']) expect(call(name), name).toBe(52)
    expect(() => call('proc_exit', 3)).toThrow(WasiExit)
    expect(() => call('proc_exit', 3)).toThrow(/exit code 3/)
  })
})
