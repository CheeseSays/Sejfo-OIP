// Whether the live link (liveLink.cjs) is on and the token a client needs, remembered, and the rule for a launch.
//
// Off until the person turns it on, in the development shell too: nothing a developer uses depends on it. The token is
// kept with the choice, so a client that was given it still has it after a restart.

const { readFileSync, writeFileSync } = require('node:fs')

const TOKEN = /^[A-Za-z0-9_-]{32,200}$/

/** What a client may change: nothing, until the person allows it. */
const NO_CHANGES = { write: false, force: false, control: false, load: false }

/** The remembered choice and token, each undefined when there is none or it does not read. */
function readLiveLinkSetting(file) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    return {
      enabled: typeof v?.enabled === 'boolean' ? v.enabled : undefined,
      token: typeof v?.token === 'string' && TOKEN.test(v.token) ? v.token : undefined,
      // (a link that was off allows nothing when it is on again)
      allowed: Object.fromEntries(Object.keys(NO_CHANGES).map((k) => [k, v?.enabled === true && v?.allowed?.[k] === true])),
    }
  } catch {
    return { enabled: undefined, token: undefined, allowed: { ...NO_CHANGES } }
  }
}

/** Remember them, readable by this user alone. Best-effort: a failed write only loses the choice on the next launch. */
function writeLiveLinkSetting(file, { enabled, token, allowed = NO_CHANGES }) {
  try {
    writeFileSync(file, JSON.stringify({ enabled, token, allowed }), { mode: 0o600 })
  } catch {
    /* best-effort */
  }
}

/**
 * Serve at launch? In order: OIP_LIVE=0 never; OIP_LIVE_PORT=<n> yes, on that port (what a gate sets); an isolated
 * profile (--user-data-dir, every gate) no; else the remembered choice, and off when there is none.
 */
function liveLinkAtStartup({ env, isolated, saved, defaultPort }) {
  if (env.OIP_LIVE === '0') return { serve: false, port: defaultPort }
  const asked = Number(env.OIP_LIVE_PORT)
  if (env.OIP_LIVE_PORT && Number.isInteger(asked) && asked > 0 && asked < 65536) return { serve: true, port: asked }
  return { serve: !isolated && saved === true, port: defaultPort }
}

module.exports = { liveLinkAtStartup, NO_CHANGES, readLiveLinkSetting, writeLiveLinkSetting }
