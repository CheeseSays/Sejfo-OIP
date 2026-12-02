import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorController } from '../controller'
import type { EditorStore } from '../store/store'

const importProjectFile = vi.fn(async () => {})
vi.mock('../project/importProjectFile', () => ({ importProjectFile }))
const { openDocumentFile } = await import('./desktopFileOpen')

const bytes = new Uint8Array([0x50, 0x4b, 3, 4])
let alerts: string[]
let notices: string[]

function fakeStore(state: Partial<{ running: boolean; collab: unknown; readOnly: boolean }> = {}): EditorStore {
  return {
    getState: () => ({ running: false, collab: null, readOnly: false, ...state }),
    showSaveNotice: (title: string) => void notices.push(title),
  } as unknown as EditorStore
}
const controller = (error: string | null = null) =>
  ({ importPart: vi.fn(async (_b: Uint8Array, confirmReplace?: (n: string) => boolean) => (confirmReplace?.('Old'), error)) }) as unknown as EditorController & {
    importPart: ReturnType<typeof vi.fn>
  }

beforeEach(() => {
  alerts = []
  notices = []
  importProjectFile.mockClear()
  vi.stubGlobal('alert', (m: string) => void alerts.push(m))
  vi.stubGlobal('confirm', () => true)
})
afterEach(() => vi.unstubAllGlobals())

describe('a project or part file opened from outside the app (desktopFileOpen.ts)', () => {
  it('a .oip goes through Import Project, with its name', async () => {
    const store = fakeStore()
    await openDocumentFile(store, null, { name: 'Line 2.oip', kind: 'project', bytes })
    expect(importProjectFile).toHaveBeenCalledWith(store, null, bytes, 'Line 2.oip')
  })

  it('a .oippart goes into the library through Import part, asking before it replaces one, and says so', async () => {
    const ctrl = controller()
    await openDocumentFile(fakeStore(), ctrl, { name: 'acme.box.oippart', kind: 'part', bytes })
    expect(ctrl.importPart).toHaveBeenCalledWith(bytes, expect.any(Function))
    expect(notices).toEqual(['Part imported'])
    expect(alerts).toEqual([])
  })

  it('reports a part that does not import, and a file the shell could not read', async () => {
    await openDocumentFile(fakeStore(), controller('invalid package: x'), { name: 'bad.oippart', kind: 'part', bytes })
    await openDocumentFile(fakeStore(), null, { error: "couldn't read gone.oip: ENOENT" })
    expect(alerts).toEqual(["Couldn't import “bad.oippart”:\ninvalid package: x", "couldn't read gone.oip: ENOENT"])
  })

  it('stops a run and opens the file, rather than asking for it to be opened again', async () => {
    for (const [name, kind] of [['x.oip', 'project'], ['x.oippart', 'part']] as const) {
      const state = { running: true }
      const ctrl = Object.assign(controller(), { leaveForSceneSwap: vi.fn(() => void (state.running = false)) })
      await openDocumentFile(fakeStore(state), ctrl, { name, kind, bytes })
      expect(ctrl.leaveForSceneSwap, name).toHaveBeenCalledOnce()
    }
    expect(importProjectFile).toHaveBeenCalledOnce()
    expect(alerts).toEqual([])
  })

  it('refuses where it cannot stop the run, and view-only, and says why, importing nothing', async () => {
    const ctrl = Object.assign(controller(), { leaveForSceneSwap: vi.fn() })
    await openDocumentFile(fakeStore({ running: true }), null, { name: 'x.oip', kind: 'project', bytes })
    for (const name of ['x.oip', 'x.oippart']) await openDocumentFile(fakeStore({ readOnly: true, running: true }), ctrl, { name, kind: name.endsWith('part') ? 'part' : 'project', bytes })
    expect(importProjectFile).not.toHaveBeenCalled()
    expect(ctrl.importPart).not.toHaveBeenCalled()
    // a view-only window's run is not stopped by a file it will not open
    expect(ctrl.leaveForSceneSwap).not.toHaveBeenCalled()
    expect(alerts).toHaveLength(3)
    expect(alerts[0]).toMatch(/Stop the simulation first/)
    expect(alerts.slice(1).every((a) => /view-only/.test(a))).toBe(true)
  })

  it('opens a project and imports a part in a shared project too, as the app\'s own Import does', async () => {
    const ctrl = controller()
    await openDocumentFile(fakeStore({ collab: {} }), ctrl, { name: 'x.oip', kind: 'project', bytes })
    await openDocumentFile(fakeStore({ collab: {} }), ctrl, { name: 'x.oippart', kind: 'part', bytes })
    expect(importProjectFile).toHaveBeenCalledTimes(1)
    expect(ctrl.importPart).toHaveBeenCalledTimes(1)
  })
})
