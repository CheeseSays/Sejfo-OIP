// A client of the live link in one file (docs/live-link.md): prints what the open editor is running and its values as
// they change. Uses nothing but Node, and imports nothing of the app, as any other client would. Copy it freely.
//
//   OIP_LIVE=<connection> node scripts/live-link-client.mjs [--source <file>] [name ...]
//   OIP_LIVE_TOKEN=<token> node scripts/live-link-client.mjs [--url http://127.0.0.1:5190] [--source <file>] [name ...]
//
// The connection is what Settings > Live link copies: the address, then the token after a #. With no names it watches
// every variable. `--source`: the file you think is running. Its hash is held against the program's, as a client
// that draws values over source must.
/* global process, console, fetch, TextDecoder */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const option = (name) => {
  const i = args.indexOf(name)
  return i < 0 ? null : args.splice(i, 2)[1]
}
const [connectionUrl, connectionToken] = (process.env.OIP_LIVE ?? '').split('#')
const url = option('--url') ?? (connectionUrl || 'http://127.0.0.1:5190')
const sourceFile = option('--source')
const source = sourceFile ? createHash('sha256').update(readFileSync(sourceFile)).digest('hex') : null
const token = process.env.OIP_LIVE_TOKEN ?? connectionToken
if (!token) {
  console.error('set OIP_LIVE to the connection Settings > Live link copies, or OIP_LIVE_TOKEN to its token')
  process.exit(2)
}

const res = await fetch(`${url}/v1/stream`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(args.length > 0 ? { names: args } : { all: true }),
})
if (!res.ok) {
  console.error(`${res.status}: ${(await res.json()).error}`)
  process.exit(1)
}

const on = {
  hello(h) {
    if (h.oip !== 1) {
      console.error(`this client is for version 1, and the app speaks ${h.oip}`)
      process.exit(1)
    }
    if (!h.program) return console.log('nothing is running')
    console.log(`running a ${h.program.kind} of ${h.program.variables} variables`)
    if (source !== null) console.log(h.program.source === source ? `it is ${sourceFile}` : `it is NOT ${sourceFile}: its values are not shown over it`)
  },
  state: (s) => console.log(s.fault ? `fault: ${s.fault}` : s.running ? (s.paused ? 'paused' : `running at ${s.speed}x`) : 'stopped'),
  values(m) {
    for (const [name, v] of Object.entries(m.values)) console.log(`${m.time.toFixed(2).padStart(9)} s  ${name} = ${v}`)
  },
  missing: (m) => console.log(`not in this program: ${m.names.join(', ')}`),
  error(m) {
    console.error(m.error)
    process.exitCode = 1
  },
}

// an event is lines up to an empty one; a line that starts with a colon keeps the stream open and says nothing
let text = ''
const decoder = new TextDecoder()
for await (const chunk of res.body) {
  text += decoder.decode(chunk, { stream: true })
  for (let end = text.indexOf('\n\n'); end >= 0; end = text.indexOf('\n\n')) {
    const lines = text.slice(0, end).split('\n')
    text = text.slice(end + 2)
    const field = (name) => lines.find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2)
    const name = field('event')
    if (name && on[name]) on[name](JSON.parse(field('data')))
  }
}
