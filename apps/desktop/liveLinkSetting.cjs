// Whether the live link (liveLink.cjs) is on and the token a client needs, remembered, and the rule for a launch.
//
// On until the person turns it off: a program connects only after the person allows it (pairing), so serving the
// address lets nothing in by itself. The token is kept with the choice, so a client that was given it still has it
// after a restart.

const { readFileSync, writeFileSync } = require('node:fs')

const TOKEN = /^[A-Za-z0-9_-]{32,200}$/

/** What a client may change: nothing, until the person allows it. */
const NO_CHANGES = { write: false, force: false, control: false, load: false }

/** The most refused pages kept. A page past them is asked again, which is the safe side. */
const MAX_REFUSED = 100

/** A paired program as it is kept: its name, the page it is (null for a program that is not one), and its token's hash. */
const isClient = (c) =>
  typeof c?.name === 'string' && c.name !== '' && c.name.length <= 60 && (c.origin === null || (typeof c.origin === 'string' && c.origin.length <= 300)) && typeof c.hash === 'string' && /^[0-9a-f]{64}$/.test(c.hash) && Number.isFinite(c.added)

const isOrigin = (o) => typeof o === 'string' && o !== '' && o.length <= 300

/** The remembered choice and token, each undefined when there is none or it does not read. */
function readLiveLinkSetting(file) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    // what the link was allowed is kept while it was not turned off: on by the person, or on as it is by default
    const kept = v?.enabled !== false
    return {
      enabled: typeof v?.enabled === 'boolean' ? v.enabled : undefined,
      token: typeof v?.token === 'string' && TOKEN.test(v.token) ? v.token : undefined,
      // (a link that was off allows nothing when it is on again, and knows no program)
      allowed: Object.fromEntries(Object.keys(NO_CHANGES).map((k) => [k, kept && v?.allowed?.[k] === true])),
      // each with what it may change, which it asked for and was allowed, and nothing that does not read
      clients:
        kept && Array.isArray(v?.clients)
          ? v.clients.filter(isClient).map(({ name, origin, hash, added, allowed }) => ({ name, origin, hash, added, allowed: Object.fromEntries(Object.keys(NO_CHANGES).map((k) => [k, allowed?.[k] === true])) }))
          : [],
      // the pages the person refused to let connect, which are not asked about again
      refused: kept && Array.isArray(v?.refused) ? [...new Set(v.refused.filter(isOrigin))].slice(-MAX_REFUSED) : [],
    }
  } catch {
    return { enabled: undefined, token: undefined, allowed: { ...NO_CHANGES }, clients: [], refused: [] }
  }
}

/** Remember them, readable by this user alone. Best-effort: a failed write only loses the choice on the next launch. */
function writeLiveLinkSetting(file, { enabled, token, allowed = NO_CHANGES, clients = [], refused = [] }) {
  try {
    writeFileSync(file, JSON.stringify({ enabled, token, allowed, clients, refused: refused.slice(-MAX_REFUSED) }), { mode: 0o600 })
  } catch {
    /* best-effort */
  }
}

/**
 * Serve at launch? In order: OIP_LIVE=0 never; OIP_LIVE_PORT=<n> yes, on that port (what a gate sets); an isolated
 * profile (--user-data-dir, every gate) no; else the remembered choice, and on when there is none.
 */
function liveLinkAtStartup({ env, isolated, saved, defaultPort }) {
  if (env.OIP_LIVE === '0') return { serve: false, port: defaultPort }
  const asked = Number(env.OIP_LIVE_PORT)
  if (env.OIP_LIVE_PORT && Number.isInteger(asked) && asked > 0 && asked < 65536) return { serve: true, port: asked }
  return { serve: !isolated && saved !== false, port: defaultPort }
}

module.exports = { liveLinkAtStartup, MAX_REFUSED, NO_CHANGES, readLiveLinkSetting, writeLiveLinkSetting }
