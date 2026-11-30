// Whether a room's compiled program may run in this browser (core/project/projectModule.ts).
//
// A module is confined (plc/moduleProgram.ts), but it is a stranger's machine code and it can spin a worker until it
// is ended, so a room's does not run until it is allowed. Consent is to one module in one room, by the hash of what is
// in it: a module someone puts in its place asks again. That is narrower than the yes given to part code
// (codeTrust.ts), which is to a whole room.
//
// The bridge hands the store a module only when it is allowed. One that is not reaches the store as its name and hash
// (editor/program/plcModule.ts HeldModule), so nothing downstream holds bytes it could run by mistake.

const KEY = 'oip-web/allowed-modules'
/** a bound on the list, oldest dropped first: a module not run in a long while asks again */
const CAP = 400
const OWN = 'own'

function readList(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function remember(entry: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...readList().filter((x) => x !== entry), entry].slice(-CAP)))
  } catch {
    /* blocked storage: the answer lasts for this visit only */
  }
}

/** Forget every "allow this compiled program" given to a room. A module this browser put there itself stays its own. */
export function forgetAllowedModules(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(readList().filter((x) => x.startsWith(`${OWN}:`))))
  } catch {
    /* blocked storage: nothing was remembered */
  }
}

export class ModuleGate {
  private readonly session = new Set<string>()
  private readonly listeners = new Set<() => void>()

  /** `room`: the server document's name, so an edit link and a view link of one room share the answer. `safe`: an open
   *  that holds the room's code whatever was answered before (codeTrust.ts). */
  constructor(
    private readonly room: string | null = null,
    private readonly safe = false,
  ) {}

  allows(key: string): boolean {
    if (this.session.has(key)) return true
    const list = readList()
    if (list.includes(`${OWN}:${key}`)) return true
    return !this.safe && this.room !== null && list.includes(`${this.room}:${key}`)
  }

  /** this browser put it in the room */
  noteOwn(key: string): void {
    this.session.add(key)
    if (this.room !== null) remember(`${OWN}:${key}`)
  }

  /** the user allows it in this room */
  allow(key: string): void {
    this.session.add(key)
    if (this.room !== null) remember(`${this.room}:${key}`)
    for (const cb of this.listeners) cb()
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
}
