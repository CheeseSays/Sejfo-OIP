// What a room has and this client cannot read yet: a part whose model is still downloading, or a definition that is
// invalid or from a newer build (collab/schema.ts unreadPackageIds). Such a part is missing from the store though nobody
// deleted it, and a project written without its definition does not open (core/project/project.ts). So whatever writes
// the room out of the app asks here first.

import { builtInPackage } from '../../core/parts/partRegistry'
import type { ProjectJSON } from '../../core/project/project'

let unread: () => ReadonlySet<string> = () => new Set()

/** main.tsx, for the room it opens: the ids the room's document has and this client cannot read */
export function setRoomUnreadParts(read: (() => ReadonlySet<string>) | null): void {
  unread = read ?? (() => new Set())
}

/** Give `p`, the room as it reads here, the definitions `saved` has of the parts that cannot be read yet. */
export function keepUnreadParts(p: ProjectJSON, saved: ProjectJSON | undefined): void {
  const ids = unread()
  if (ids.size === 0 || !saved?.packages) return
  const have = new Set((p.packages ?? []).map((x) => x.id))
  const kept = saved.packages.filter((x) => ids.has(x.id) && !have.has(x.id))
  if (kept.length > 0) p.packages = [...(p.packages ?? []), ...kept]
}

/** The unread parts `p` places and has no definition of: with any, `p` would not open again. */
export function partsWithoutDefinition(p: ProjectJSON): string[] {
  const ids = unread()
  if (ids.size === 0) return []
  const have = new Set((p.packages ?? []).map((x) => x.id))
  const placed = new Set(p.scene.parts.flatMap((x) => (x.type === 'part' ? [(x as { packageId: string }).packageId] : [])))
  return [...placed].filter((id) => ids.has(id) && !have.has(id) && !builtInPackage(id))
}

/** the sentence that names them */
export function missingPartsText(ids: readonly string[]): string {
  const shown = ids.slice(0, 4).map((id) => `“${id}”`).join(', ')
  const rest = ids.length > 4 ? ` and ${ids.length - 4} more` : ''
  return `The shared project's part ${shown}${rest} could not be read: its model may still be downloading, or it may be damaged.`
}
