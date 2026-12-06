/**
 * A custom part's commands (commands.ts part.*), in the order every surface that lists them shows them: the Inspector
 * header and the Scene dock's right-click menu. The Part Editor entry is the one that applies: Close while this part
 * is open in it. Each surface decides which to grey and which to leave out, but none keeps a list of its own.
 */
export function partCommandIds(openInEditor: boolean): readonly string[] {
  return [
    openInEditor ? 'part.closeScene' : 'part.openScene',
    'part.editBehavior',
    'part.saveAsNew',
    'part.openExternal',
    'part.reveal',
    'part.publish',
    'part.putOnShelf',
  ]
}
