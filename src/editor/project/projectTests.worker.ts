// Runs a project's tests off the main thread (projectTestsRun.ts starts one of these per run). A test steps a whole
// world for as long as it lasts, a minute for a large line, and on the page that froze the editor for the run.
//
// One message in, `{ project, opts }`. Out: `{ run, done, total }` as each test finishes, then `{ finished: true }`,
// or `{ failed }` with the reason when the run as a whole could not go on.

// First: part behaviors step in this worker, so it locks down before anything else runs (core/lockdownBoot.ts)
import '../../core/lockdownBoot'
import { NO_SANDBOX, partSandboxActive } from '../../core/parts/partSandbox'
import type { ProjectJSON } from '../../core/project/project'
import type { PlcModule } from '../../plc/moduleProgram'
import { runProjectTestsHere } from './projectTestsLoop'
import type { ProjectTestRun, ProjectTestsOptions } from './projectTestsRun'

export interface ProjectTestsAsk {
  project: ProjectJSON
  opts?: ProjectTestsOptions
  /** the page confines part code, so a worker that cannot refuses the run (core/parts/partSandbox.ts) */
  sandboxed?: boolean
  /** a program compiled outside the app, run in place of the project's. `steps` counts the steps taken, so the page
   *  can tell a long test from a program that never returned. */
  compiled?: { module: PlcModule; steps: SharedArrayBuffer }
}

export type ProjectTestsReply = { run: ProjectTestRun; done: number; total: number } | { finished: true } | { failed: string }

const send = (reply: ProjectTestsReply): void => self.postMessage(reply)

self.onmessage = (e: MessageEvent<ProjectTestsAsk>) => {
  const { compiled } = e.data
  if (e.data.sandboxed && !partSandboxActive()) return send({ failed: NO_SANDBOX })
  const steps = compiled ? new Int32Array(compiled.steps) : null
  const module = compiled && steps ? { module: compiled.module, onStep: () => void Atomics.add(steps, 0, 1) } : undefined
  runProjectTestsHere(e.data.project, (run, done, total) => send({ run, done, total }), e.data.opts, undefined, module).then(
    () => send({ finished: true }),
    (error: unknown) => send({ failed: error instanceof Error ? error.message : String(error) }),
  )
}
