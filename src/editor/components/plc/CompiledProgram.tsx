// What the PLC panel shows in place of the code while the project runs a compiled program (core/project/
// projectModule.ts): what it is, its tasks, and what can be done with it. The program text is kept beside it and does
// not run, so it is shown only when asked for, and read-only.

import type { ReactElement } from 'react'
import { getRoomModuleGate } from '../../../collab/session'
import { defineMessages, t } from '../../../core/i18n'
import { moduleBytes, moduleKey } from '../../../core/project/projectModule'
import { commandDisabledReason, commandEnabled, getCommand, runCommand } from '../../commands'
import { plcModuleOf } from '../../program/plcModule'
import type { EditorState } from '../../store/store'

const M = defineMessages('compiledProgram', {
  title: 'This project runs a compiled program',
  heldTitle: 'This shared project runs a compiled program',
  name: 'Name',
  producer: 'Made by',
  size: 'Size',
  kb: '{kb} KB',
  identity: 'Identity',
  identityTip: 'What the program is known by: the hash of its module and its manifest. Permission to run it in a shared project is given to this.',
  tasks: 'Tasks',
  task: '{name}: every {ms} ms, runs {programs}',
  taskAlone: '{name}: every {ms} ms',
  taskEvent: '{name}: when {trigger} turns on',
  taskStep: '{name}: every simulation step',
  forces: 'Forces',
  forcesHeld: 'Held through each scan',
  forcesSome: 'Held through each scan, except those the program cannot hold',
  forcesAround: 'Written before and after each scan. The program may work with another value in between',
  variables: 'Variables',
  variablesShown: '{count} shown',
  variablesSkipped: '{count} shown, {skipped} arrays too large to show',
  allow: 'Allow it to run',
  showText: 'Show the program text',
  hideText: 'Hide the program text',
  textTip: 'The text is kept, and does not run while the compiled program is here',
})

export interface CompiledProgramProps {
  state: EditorState
  /** the read-only text is shown under this */
  textShown: boolean
  onToggleText: () => void
  /** the mobile sheet, which shows the program and changes nothing of it */
  viewOnly: boolean
}

function CommandButton({ id }: { id: string }): ReactElement {
  const enabled = commandEnabled(id)
  return (
    <button
      type="button"
      className="behavior-btn"
      data-testid={`compiled-${id}`}
      disabled={!enabled}
      title={enabled ? undefined : (commandDisabledReason(id) ?? undefined)}
      onClick={() => runCommand(id)}
    >
      {getCommand(id)?.label ?? id}
    </button>
  )
}

export function CompiledProgram({ state, textShown, onToggleText, viewOnly }: CompiledProgramProps): ReactElement | null {
  const run = plcModuleOf(state)
  if (!run) return null
  const held = state.plcModuleHeld
  const own = state.plcModule
  const gate = getRoomModuleGate()
  const manifest = run.state === 'ready' ? run.module.manifest : null
  const producer = own && typeof own.manifest.producer === 'string' ? own.manifest.producer.slice(0, 200) : null
  const key = own ? moduleKey(own) : (held?.key ?? null)
  const rows: [string, string, string?][] = [
    [t(M.name), own?.name ?? held?.name ?? ''],
    ...(producer ? [[t(M.producer), producer] as [string, string]] : []),
    ...(own ? [[t(M.size), t(M.kb, { kb: Math.max(1, Math.round(moduleBytes(own).length / 1024)) })] as [string, string]] : []),
    ...(key ? [[t(M.identity), key.slice(0, 16), t(M.identityTip)] as [string, string, string]] : []),
    ...(manifest
      ? ([
          [
            t(M.tasks),
            manifest.tasks
              .map((k) => {
                if (k.kind === 'event') return t(M.taskEvent, { name: k.name, trigger: k.trigger ?? '' })
                if (k.kind === 'step') return t(M.taskStep, { name: k.name })
                const ms = Number((k.periodSec * 1000).toFixed(6))
                return k.programs.length > 0 ? t(M.task, { name: k.name, ms, programs: k.programs.join(', ') }) : t(M.taskAlone, { name: k.name, ms })
              })
              .join('\n'),
          ],
          [t(M.forces), t(run.state !== 'ready' || !run.module.holds ? M.forcesAround : manifest.vars.every((v) => v.hold) && manifest.arrays.every((a) => a.base.hold) ? M.forcesHeld : M.forcesSome)],
          [t(M.variables), manifest.skipped > 0 ? t(M.variablesSkipped, { count: manifest.vars.length, skipped: manifest.skipped }) : t(M.variablesShown, { count: manifest.vars.length })],
        ] as [string, string][])
      : []),
  ]
  return (
    <div className={`compiled-program${textShown ? ' compact' : ''}`} data-testid="compiled-program">
      <div className="compiled-program-title">{t(held ? M.heldTitle : M.title)}</div>
      {run.state !== 'ready' && (
        <div className="compiled-program-problem" role="status" data-testid="compiled-problem">
          ⚠ {run.message}
        </div>
      )}
      <div className="compiled-program-actions">
        {held && held.key !== null && held.error === undefined && gate && (
          <button type="button" className="behavior-btn behavior-btn-primary" data-testid="compiled-allow" onClick={() => gate.allow(held.key!)}>
            {t(M.allow)}
          </button>
        )}
        {!viewOnly && <CommandButton id="plc.loadModule" />}
        {!viewOnly && <CommandButton id="plc.removeModule" />}
        {state.stProgram.trim() !== '' && (
          <button type="button" className="behavior-btn" data-testid="compiled-text" aria-pressed={textShown} title={t(M.textTip)} onClick={onToggleText}>
            {t(textShown ? M.hideText : M.showText)}
          </button>
        )}
      </div>
      {!textShown && (
        <dl className="compiled-program-facts" data-testid="compiled-facts">
          {rows.map(([label, value, tip]) => (
            <div key={label} title={tip}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
