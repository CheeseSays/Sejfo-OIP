import { defineMessages, t } from '../../core/i18n'
import { commandEnabled, runCommand } from '../commands'
import { getOipProjectApi, reopenFolderToSplit } from '../desktop/desktopProjectBridge'
import { reconnectProjectFolder, unlinkProjectFolder } from '../project/projectFolderLink'
import type { SceneSwapGuard } from '../project/projectFolderLink'
import { overwriteBrokenFolderChanges, overwriteHeldFolderChanges, resolveFolderConflict, syncFolderNow } from '../project/projectFolderSync'
import type { FolderLoss } from '../project/projectFolderSync'
import type { EditorStore } from '../store/store'
import type { EditorState } from '../store/storeState'
import { FolderLinkBanner } from './FolderLinkBanner'

const M = defineMessages('folderLoss', {
  ask: {
    one: "This replaces a file in the folder with the project as it is here, and the folder's version is lost:\n\n{files}\n\nOverwrite it?",
    other: "This replaces {count} files in the folder with the project as it is here, and the folder's versions are lost:\n\n{files}\n\nOverwrite them?",
  },
  deleted: '{path} (deleted)',
  more: '+{count} more',
})

/** as many lines as a native dialog shows without growing off a small screen */
const LISTED = 20

function confirmLoss(lost: readonly FolderLoss[]): boolean {
  const lines = lost.slice(0, LISTED).map((f) => (f.deleted ? t(M.deleted, { path: f.path }) : f.path))
  if (lost.length > LISTED) lines.push(t(M.more, { count: lost.length - LISTED }))
  return confirm(t(M.ask, { count: lost.length, files: lines.join('\n') }))
}

/** The linked folder's banner, wired to the actions each of its states offers. */
export function FolderLinkBannerHost({ store, controller, state }: { store: EditorStore; controller: SceneSwapGuard; state: EditorState }) {
  return (
    <FolderLinkBanner
      folder={state.linkedFolder}
      error={state.folderError}
      errorKind={state.folderErrorKind}
      note={state.folderNote}
      paused={state.pausedFolder}
      conflict={state.folderConflict}
      heldWhileShared={state.folderHeldWhileShared}
      canStopSharing={state.folderHeldWhileShared !== null && commandEnabled('file.stopSharing')}
      onReconnect={() => void reconnectProjectFolder(store, controller)}
      onResolve={(side) => void resolveFolderConflict(side)}
      onStopSharing={() => runCommand('file.stopSharing')}
      onOverwrite={() => void overwriteHeldFolderChanges(confirmLoss)}
      onRetry={() => void syncFolderNow()}
      onOverwriteBroken={() => void overwriteBrokenFolderChanges(confirmLoss)}
      // reopening splits the folder on the desktop only; a browser cannot make the folders (projectFolderLink.ts)
      onReopen={
        getOipProjectApi() !== null
          ? () =>
              void reopenFolderToSplit(store, controller)
                .then((error) => {
                  if (error !== null) alert(error)
                })
                .catch((e: unknown) => alert(e instanceof Error ? e.message : String(e)))
          : undefined
      }
      onChooseFolder={() => runCommand('file.saveProject')}
      onUnlink={() => unlinkProjectFolder(store)}
    />
  )
}
