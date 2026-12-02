// Is part code sandboxed in this realm? True once core/realmLockdown.ts has locked the realm down (the page and the
// sim worker do it first thing), so core/parts/partScript.ts compiles part code inside an SES Compartment. Free
// of imports: partScript reaches every host (CLIs, tests, the part SDK build), and none of them should pull
// in the SES shim just to ask. docs/part-sandbox.md.

/** What a worker answers when the page confines part code and it cannot: a room opens on the page's word, so the
 *  worker must not run its code unconfined. */
export const NO_SANDBOX = 'the part sandbox could not start in this worker, so no part code runs in it'

/** Can part code run sandboxed here: the realm is locked down and Compartments exist? */
export function partSandboxActive(): boolean {
  return Object.isFrozen(Array.prototype) && typeof (globalThis as { Compartment?: unknown }).Compartment === 'function'
}
