import { getRoomModuleGate } from '../../collab/session'
import { defineMessages, t } from '../../core/i18n'
import type { HeldModule } from '../../core/project/projectModule'

const M = defineMessages('roomModule', {
  title: 'Compiled program blocked',
  body: 'Someone else put the compiled program “{name}” in this shared project. It cannot reach your files or the network, but it runs code you have not seen. If it is replaced, you are asked again.',
  allow: 'Allow it to run',
})

/** Asks whether to run a room's compiled program, while it is held (collab/moduleTrust.ts). Nothing of it runs until
 *  it is allowed, and there is nothing to dismiss: Play says why it will not start. */
export function RoomModulePrompt({ held }: { held: HeldModule | null }) {
  const gate = getRoomModuleGate()
  const key = held?.key ?? null
  if (!gate || !held || key === null || held.error !== undefined) return null
  return (
    <div className="autosave-banner room-code-banner" role="status" data-testid="room-module-banner">
      <span className="autosave-banner-title">{t(M.title)}</span>
      <span className="autosave-banner-body">{t(M.body, { name: held.name })}</span>
      <button type="button" className="autosave-banner-action" data-testid="room-module-allow" onClick={() => gate.allow(key)}>
        {t(M.allow)}
      </button>
    </div>
  )
}
