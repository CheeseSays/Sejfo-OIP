import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { runCommand } from '../commands'
import { defineMessages, t } from '../../core/i18n'
import { liveLinkApi, requestLiveLinkReveal, type LiveLinkState } from '../links/liveLink'

const M = defineMessages('liveLinkStatus', {
  programs: { one: '{n} program connected', other: '{n} programs connected' },
  token: 'A program with the token',
  title: 'Connected over the live link. Click for Settings > Live link, where each can be removed',
})

// Who is connected over the live link (docs/live-link.md), beside Play and Stop: a program connected can load code
// and stop the line when it was allowed to, so it shows where the run is controlled, and not only in Settings. Drawn
// only while one has a stream open. A click opens Settings > Live link, which lists each with Remove. Desktop only:
// a browser tab has no live link.

export function LiveLinkStatus(): ReactElement | null {
  const [api] = useState(liveLinkApi)
  const [link, setLink] = useState<LiveLinkState | null>(null)
  useEffect(() => {
    if (!api) return
    let live = true
    api
      .linkState()
      .then((s) => {
        if (live) setLink(s)
      })
      .catch((e: unknown) => console.warn('[oip] reading the live link failed', e))
    const off = api.onLinkChange((s) => setLink(s))
    return () => {
      live = false
      off()
    }
  }, [api])
  const connected = link?.enabled ? (link.connected ?? []) : []
  if (connected.length === 0) return null
  const named = (c: { name: string | null; origin: string | null }): string => (c.name === null ? t(M.token) : c.origin ? `${c.name} (${c.origin})` : c.name)
  const label = connected.length === 1 ? (connected[0]!.name ?? t(M.token)) : t(M.programs, { count: connected.length, n: connected.length })
  return (
    <div className="plc-link">
      <button
        type="button"
        className="plc-link-button"
        data-testid="live-link-status"
        aria-haspopup="dialog"
        // (a list of names under a heading, one to a line)
        title={[t(M.title), ...connected.map(named)].join('\n')}
        onClick={() => {
          requestLiveLinkReveal()
          runCommand('view.settings')
        }}
      >
        <span className="plc-link-dot ok" aria-hidden="true" />
        {label}
      </button>
    </div>
  )
}
