// Loading a compiled program from its two files (docs/controller-module.md), and taking it out again: the commands
// plc.loadModule and plc.removeModule (commands.ts). What a load has to say goes in the PLC panel's report, as an
// import's does (stFileTransfer.ts). Nothing of the module runs here: it is read, and Play runs it on its own worker.

import { defineMessages, t } from '../../core/i18n'
import { MAX_MODULE_FILE_BYTES, projectModule, validateProjectModule } from '../../core/project/projectModule'
import { moduleOf } from '../../plc/moduleProgram'
import type { EditorStore } from '../store/store'

const M = defineMessages('moduleFile', {
  loaded: 'Loaded {name}',
  loadedTasks: { one: '{count} task, {vars} variables', other: '{count} tasks, {vars} variables' },
  skipped: {
    one: '{count} variable is of a type this version does not show. The program uses it, and nothing here can read it.',
    other: '{count} variables are of types this version does not show. The program uses them, and nothing here can read them.',
  },
  textKept: 'The program text is kept, and does not run while the compiled program is here',
  reload: 'The line is still running what it ran before. Reload takes this in',
  refused: 'Could not load the compiled program',
  nothing: 'Nothing was loaded, so what the project runs is unchanged.',
  pickBoth: 'Pick both of its files together: the module (.wasm) and its manifest (.json).',
  pickedOther: 'One module (.wasm) and one manifest (.json) are wanted, and these were picked: {names}',
  tooLarge: '{name} is larger than {mb} MB',
  notJson: '{name} is not valid JSON',
  unreadable: '{name} could not be read: {why}',
  checker: 'If you built it, `npm run check-module` says what it does not conform to.', // i18n-ok: the command is literal
})

/** The module and the manifest among the files picked, or null when they are not one of each. */
export function modulePair<F extends { name: string }>(files: readonly F[]): { wasm: F; manifest: F } | null {
  const wasm = files.filter((f) => /\.wasm$/i.test(f.name))
  const manifest = files.filter((f) => /\.json$/i.test(f.name))
  return files.length === 2 && wasm.length === 1 && manifest.length === 1 ? { wasm: wasm[0]!, manifest: manifest[0]! } : null
}

type PickedFile = Pick<File, 'name' | 'size' | 'arrayBuffer'>

/** Put the compiled program `files` hold in the project, as one undo step. Resolves true when it was. */
export async function loadModuleFiles(store: EditorStore, files: readonly PickedFile[]): Promise<boolean> {
  if (store.getState().readOnly || files.length === 0) return false
  const refuse = (detail: string, ...items: string[]): false => {
    store.showStFileReport({ headline: t(M.refused), detail, items: [...items, t(M.nothing)], tone: 'error', keepOnEdit: true })
    store.revealPanel('st')
    return false
  }
  const pair = modulePair(files)
  if (!pair) return refuse(t(M.pickedOther, { names: files.map((f) => f.name).join(', ') }), t(M.pickBoth))
  const read = async (f: PickedFile): Promise<Uint8Array<ArrayBuffer> | string> => {
    // (before it is read: a file picked by mistake can be any size)
    if (f.size > MAX_MODULE_FILE_BYTES) return t(M.tooLarge, { name: f.name, mb: MAX_MODULE_FILE_BYTES / 1048576 })
    try {
      return new Uint8Array(await f.arrayBuffer())
    } catch (e) {
      return t(M.unreadable, { name: f.name, why: e instanceof Error ? e.message : String(e) })
    }
  }
  const wasm = await read(pair.wasm)
  if (typeof wasm === 'string') return refuse(wasm)
  const json = await read(pair.manifest)
  if (typeof json === 'string') return refuse(json)
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(json))
  } catch {
    return refuse(t(M.notJson, { name: pair.manifest.name }))
  }
  const made = validateProjectModule(projectModule(pair.wasm.name.replace(/\.wasm$/i, ''), wasm, parsed as Record<string, unknown>))
  if (!made.ok) return refuse(made.error, t(M.checker))
  const module = made.module!
  let manifest: ReturnType<typeof moduleOf>['manifest']
  try {
    manifest = moduleOf(module).manifest
  } catch (e) {
    return refuse(e instanceof Error ? e.message : String(e), t(M.checker))
  }
  // a link that went view-only while the files were read
  if (store.getState().readOnly) return false
  store.setPlcModule(module)
  const s = store.getState()
  store.showStFileReport({
    headline: t(M.loaded, { name: module.name }),
    // (an item is a thing to check, and the card counts them, so what is only said goes here)
    detail: [t(M.loadedTasks, { count: manifest.tasks.length, vars: manifest.vars.length }), ...(s.stProgram.trim() !== '' ? [t(M.textKept)] : []), ...(s.running ? [t(M.reload)] : [])].join('. '),
    items: manifest.skipped > 0 ? [t(M.skipped, { count: manifest.skipped })] : [],
    tone: manifest.skipped > 0 ? 'warn' : 'ok',
    keepOnEdit: true,
  })
  store.revealPanel('st')
  return true
}

/** Ask for the two files and load them. */
export function pickAndLoadModule(store: EditorStore): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = '.wasm,.json,application/wasm,application/json'
  input.addEventListener('change', () => {
    loadModuleFiles(store, [...(input.files ?? [])]).catch((e: unknown) => console.warn('[oip] loading the compiled program failed', e))
  })
  input.click()
}
