// What a client of the live link changes (links/liveLink.ts, docs/live-link.md), by the same paths a person does.

import type { EditorController } from '../controller'
import type { LiveChanges } from '../links/liveLink'
import { SIM_SPEEDS, type SimSpeed } from '../simSpeeds'

type Deps = Pick<EditorController, 'store' | 'run' | 'stop' | 'togglePause' | 'setTimeScale' | 'programReloadBlocker' | 'programOutOfDate' | 'reloadProgram' | 'writePlcValue' | 'forcePlcValue' | 'forceHolds' | 'releasePlcForces'>

export function liveChanges(ec: Deps): LiveChanges {
  return {
    write: (name, text) => ec.writePlcValue(name, text),
    force: (name, text) => ec.forcePlcValue(name, text),
    holds: (name) => ec.forceHolds(name),
    release: (name) => ec.releasePlcForces(name),
    // (a chunk of its own, as for the File menu's command: commands.ts)
    load: (name, wasm, manifest) => import('../program/moduleFile').then((m) => m.loadModuleBytes(ec.store, name, wasm, manifest)),
    control(action, speed) {
      // as the toolbar's speed button, which works stopped too
      if (action === 'speed') {
        if (!SIM_SPEEDS.includes(speed as SimSpeed)) return `a speed is one of ${SIM_SPEEDS.join(', ')}`
        ec.setTimeScale(speed!)
        return null
      }
      const { running, paused } = ec.store.getState()
      if (action === 'run') {
        if (running) return 'the simulation is running already'
        ec.run()
        return ec.store.getState().running ? null : 'the simulation did not start'
      }
      if (!running) return 'the simulation is stopped'
      switch (action) {
        case 'stop':
          ec.stop()
          return null
        case 'pause':
        case 'resume':
          if (paused !== (action === 'pause')) ec.togglePause()
          return null
        case 'reload':
          if (ec.programReloadBlocker !== null) return 'the program cannot be reloaded now'
          if (!ec.programOutOfDate) return 'the running program is up to date'
          ec.reloadProgram()
          return null
        default:
          return 'not an action'
      }
    },
  }
}
