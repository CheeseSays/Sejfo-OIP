import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { CollabBridge } from '../collab/bridge'
import { docToScene, packagesMap, readPackages, sceneToDoc, unreadPackageIds, writePackage } from '../collab/schema'
import { clearPackages, getPackage } from '../core/parts/partRegistry'
import { PACKAGE_FORMAT, type PartPackage } from '../core/parts/partPackage'
import { SCENE_VERSION, type SceneJSON } from '../core/types'
import { CURRENT_DOC_KEY } from './project/documentStore'
import { assembleProject, loadStoredProject, PROJECT_KEY, saveStoredProject } from './project/projectFile'
import { setRoomUnreadParts } from './project/roomUnread'
import { noteSharedProject, sharedProjectWaits, startWriteBack, stopSharing } from './project/sharedProject'
import { EditorStore } from './store/store'

// What a room hands over as a part: one it cannot read yet is not one that was deleted, and one that is no valid part
// reaches nothing. The peer is raw document writes.

const pkg = (id: string, more: object = {}): PartPackage =>
  ({
    format: PACKAGE_FORMAT,
    id,
    name: id,
    params: {},
    behavior: `definePart({ step() { /* ${id} */ } })\n`,
    geometry: { kind: 'rig', links: [{ name: 'body', shape: { kind: 'box', size: [1, 1, 1] }, offset: [0, 0, 0] }], joints: [] },
    ...more,
  }) as PartPackage
const sceneOf = (...ids: string[]): SceneJSON => ({
  version: SCENE_VERSION,
  parts: ids.map((packageId, i) => ({ id: `p${i}`, type: 'part', packageId, position: [0, 0, 0], rotationY: 0, params: {} }) as never),
})

/** a room holding `ids`, all placed, the model of each in `waiting` not here */
function room(ids: string[], waiting: string[] = []): Y.Doc {
  const doc = new Y.Doc()
  sceneToDoc({ ...sceneOf(...ids), packages: ids.map((id) => pkg(id)) }, doc, 'remote', new Set(ids))
  for (const id of waiting) packagesMap(doc).get(id)!.set('blob', JSON.stringify({ assets: [{ id: 'a', room: 'a'.repeat(64) }] }))
  return doc
}

function join(doc: Y.Doc): EditorStore {
  const store = new EditorStore()
  store.setCollabMode(true)
  setRoomUnreadParts(() => unreadPackageIds(doc))
  store.applyRemotePackages(readPackages(doc), new Set(packagesMap(doc).keys()))
  store.applyRemote(docToScene(doc))
  new CollabBridge(store, doc)
  return store
}

const shared = { docId: 'doc-1', room: 'e-room', project: 'Mine', server: null }
const storedParts = (): string[] | undefined => loadStoredProject()?.project.packages?.map((p) => p.id).sort()
let box: Map<string, string>

beforeEach(() => {
  box = new Map([[CURRENT_DOC_KEY, 'doc-1']])
  vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k) })
  vi.stubGlobal('location', { href: 'http://app.test/app/?room=e-room' })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  noteSharedProject(shared)
})
afterEach(() => {
  clearPackages()
  setRoomUnreadParts(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const savedHolding = (...ids: string[]): void => {
  expect(saveStoredProject(assembleProject(sceneOf(...ids), '', ids.map((id) => pkg(id)), 'Mine')).ok).toBe(true)
  expect(storedParts()).toEqual([...ids].sort())
}

describe("the owner's project, written back from its room", () => {
  it('keeps its own definition of a part whose model is not here yet, and still opens', () => {
    savedHolding('me.mesh', 'me.plain')
    const store = join(room(['me.mesh', 'me.plain'], ['me.mesh']))
    expect(getPackage('me.mesh')).toBeUndefined() // really not here
    store.commit('Add', { ...store.getState().scene, parts: [...store.getState().scene.parts, { id: 'added', type: 'group', position: [0, 0, 0], rotationY: 0, params: {} } as never] })
    startWriteBack(store, shared)
    expect(storedParts()).toEqual(['me.mesh', 'me.plain'])
    expect(loadStoredProject()?.scene.parts.map((p) => p.id)).toContain('added') // and the rest was written
  })

  it('is left as it was while a part it never had is not here, and is written once it is', () => {
    savedHolding('me.plain')
    const before = box.get(PROJECT_KEY)
    const doc = room(['me.plain', 'peer.mesh'], ['peer.mesh'])
    const store = join(doc)
    const now = startWriteBack(store, shared)
    expect(sharedProjectWaits(store, shared)).toBe(true)
    expect(box.get(PROJECT_KEY)).toBe(before)
    doc.transact(() => packagesMap(doc).get('peer.mesh')!.set('blob', ''), 'remote')
    now()
    expect(sharedProjectWaits(store, shared)).toBe(false)
    expect(storedParts()).toEqual(['me.plain', 'peer.mesh'])
  })

  it('loses a part that was deleted from the room', () => {
    savedHolding('me.gone', 'me.plain')
    startWriteBack(join(room(['me.plain'])), shared)
    expect(storedParts()).toEqual(['me.plain'])
  })

  it('refuses to stop sharing while a placed part is not here, naming it', async () => {
    savedHolding('me.plain')
    expect(await stopSharing(join(room(['me.plain', 'peer.mesh'], ['peer.mesh'])), shared)).toMatch(/“peer.mesh”/)
  })
})

describe('a part from a room that is no valid part', () => {
  const bad: Record<string, string> = {
    'not an object': 'null',
    'a number': '5',
    'nothing in it': '{}',
    'links that are no list': JSON.stringify({ ...pkg('x'), geometry: { kind: 'rig', links: 5 } }),
    'an empty link': JSON.stringify({ ...pkg('x'), geometry: { kind: 'rig', links: [null] } }),
    'an older format that does not upgrade': JSON.stringify({ format: 1, geometry: { kind: 'rig', links: [{ shape: { kind: 'mesh', lamps: [null] } }] } }),
    'a newer format': JSON.stringify({ ...pkg('x'), format: PACKAGE_FORMAT + 1 }),
    'not JSON': '{',
  }
  for (const [what, def] of Object.entries(bad)) {
    it(`reaches nothing: ${what}`, () => {
      const doc = room(['me.plain'])
      doc.transact(() => {
        const m = new Y.Map<unknown>()
        packagesMap(doc).set('peer.bad', m)
        m.set('def', def)
        m.set('behavior', 'definePart({})')
        m.set('blob', '')
      }, 'remote')
      const store = join(doc)
      expect(getPackage('peer.bad')).toBeUndefined()
      expect(store.getState().userPackages.map((p) => p.id)).toEqual(['me.plain'])
      expect(store.getState().scene.packages?.map((p) => p.id)).toEqual(['me.plain'])
      expect([...unreadPackageIds(doc)]).toEqual(['peer.bad'])
    })
  }

  it('is taken once someone fixes it, and an edit that breaks one leaves the last good one running', () => {
    const doc = room(['me.plain'])
    join(doc)
    const m = packagesMap(doc).get('me.plain')!
    doc.transact(() => m.set('def', '{}'), 'remote')
    expect(getPackage('me.plain')?.name).toBe('me.plain')
    doc.transact(() => writePackage(packagesMap(doc), pkg('me.plain', { name: 'Fixed' })), 'remote')
    expect(getPackage('me.plain')?.name).toBe('Fixed')
  })
})
