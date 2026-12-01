// A running program's value table arrives as a new object on every send, and holds the same keys for as long as the
// program is the same. Whatever is derived from the keys alone (a name index, a structure's members) is kept per key
// set, not per table: on a program that publishes half a million values, indexing them took ~830 ms per table.
//
// Whoever replaces the table says which key set the new one has (the sim client, from the worker's count of attached
// programs). A table nobody spoke for is its own key set, so its readers index it as they did before.

import { putWatchValue, watchHas, watchKeysOf, type WatchValue } from './watchTable'

const keySets = new WeakMap<object, object>()

/** Say that `table` holds exactly the keys of the key set `set` (any object: it is only an identity). */
export function markKeySet(table: object, set: object): void {
  keySets.set(table, set)
}

/** The key set `table` belongs to: what {@link markKeySet} said, else the table itself. */
export function keySetOf(table: object): object {
  return keySets.get(table) ?? table
}

/** Was `table` given a key set by {@link markKeySet}? A reader with a cheaper test of its own uses it when not. */
export function hasKeySet(table: object): boolean {
  return keySets.has(table)
}

/** `table` with `key` set to `value`, in the same key set when the key was already there (a write shown at once). */
export function withWatchValue<V extends WatchValue>(table: Readonly<Record<string, V>>, key: string, value: V): Readonly<Record<string, V>> {
  const had = watchHas(table, key)
  // a copy of a controller's memory takes the value where it is (core/watchTable.ts); an object is copied
  const next = (had ? putWatchValue(table, key, value) : null) ?? { ...table, [key]: value }
  if (had) markKeySet(next, keySetOf(table))
  return next
}

// each key set's names in upper case, made the first time one is asked for in another case than the program's
const folded = new WeakMap<object, Map<string, string>>()

/** The name a table answers for `name` in any case, or null: names compare without case, and a table's keys do not. */
export function watchNameOf(table: Readonly<Record<string, WatchValue>>, name: string): string | null {
  if (watchHas(table, name)) return name
  const set = keySetOf(table)
  let names = folded.get(set)
  if (!names) folded.set(set, (names = new Map(watchKeysOf(table).map((k) => [k.toUpperCase(), k]))))
  return names.get(name.toUpperCase()) ?? null
}
