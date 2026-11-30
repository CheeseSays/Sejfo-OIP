import { defineMessages, t } from '../../core/i18n'
import type { FolderErrorKind } from '../store/storeState'

const M = defineMessages('folderLink', {
  notInSync: '⚠ Folder not in sync',
  inFolder: '{folder}: {text}',
  unlink: 'Unlink folder',
  conflictTitle: '⚠ Changed in two places',
  moreFiles: '{list}, +{count} more',
  conflict: {
    one: 'This file was changed both here and in the folder: {files}. Saving is paused until you pick which version to keep.',
    other: 'These files were changed both here and in the folder: {files}. Saving is paused until you pick which version to keep.',
  },
  conflictInFolder: {
    one: 'This file was changed both here and in the folder "{folder}": {files}. Saving is paused until you pick which version to keep.',
    other:
      'These files were changed both here and in the folder "{folder}": {files}. Saving is paused until you pick which version to keep.',
  },
  useFolder: 'Use folder version',
  keepMine: 'Keep my version',
  pausedTitle: 'Folder link paused',
  paused: 'This project lives in the folder “{folder}”. Your browser needs permission again to keep it in step.',
  reconnect: 'Reconnect',
  forget: 'Forget folder',
  ignoredTitle: 'Some files were ignored',
  heldTitle: '⚠ Folder changed while shared',
  held: {
    one: 'This file changed in the folder "{folder}": {files}. It is not loaded while the project is shared, and edits made here are not saved to the folder until you choose.',
    other:
      'These files changed in the folder "{folder}": {files}. They are not loaded while the project is shared, and edits made here are not saved to the folder until you choose.',
  },
  stopSharing: 'Stop sharing',
  stopSharingRunning: 'Stop the simulation first',
  overwrite: 'Overwrite folder',
  overwriteTip: 'Replace those files with the shared version. The folder changes are lost.',
  overwriteBrokenTip: "Replace the folder's changed files with the project as it is here. The folder changes are lost.",
  retry: 'Try again',
  reopen: 'Reopen and split',
  chooseFolder: 'Choose folder…',
  appOnly: 'Keep in app only',
})

/** the first three paths, and how many more */
function fileList(paths: readonly string[]): string {
  const listed = paths.slice(0, 3).join(', ')
  return paths.length > 3 ? t(M.moreFiles, { list: listed, count: paths.length - 3 }) : listed
}

/**
 * Sticky banner for the linked folder's states: it could not be read, it is remembered but waiting on
 * permission, or it loaded with files that did nothing.
 *
 * Same reasoning and chrome as AutosaveBanner. While a folder is linked it is the source of truth, so a
 * failed read means the screen no longer matches the disk. An author must not miss that. It is also the
 * common case in an agent loop, where the failure is the signal (an ST file that won't compile, a part
 * script that won't bake).
 *
 * Not a timed toast, as with autosave: the condition persists until the folder is fixed, and the next
 * good sweep clears it.
 */
export function FolderLinkBanner({
  folder,
  error,
  errorKind = null,
  note = null,
  paused = null,
  conflict = null,
  heldWhileShared = null,
  canStopSharing = false,
  onResolve,
  onReconnect,
  onStopSharing,
  onOverwrite,
  onRetry,
  onOverwriteBroken,
  onReopen,
  onChooseFolder,
  onUnlink,
}: {
  folder: string | null
  error: string | null
  /** what kind of failure `error` is, which picks its buttons (storeState.ts FolderErrorKind). A kind whose handler
   *  is not passed (reopening needs the desktop) shows only the Unlink button. */
  errorKind?: FolderErrorKind
  onRetry?: () => void
  onOverwriteBroken?: () => void
  onReopen?: () => void
  onChooseFolder?: () => void
  /**
   * A non-fatal note about the last load - today, files the manifest does not reference, which
   * therefore did nothing. Shown only when there is no error, because an error is the bigger problem
   * and two stacked banners read as noise. `role="status"` rather than `"alert"`: the note should be
   * seen without interrupting.
   *
   * It gets a banner because otherwise nothing is shown: an ignored file looks identical to an
   * applied one, and the downstream symptom names the wrong cause (an unreferenced ST program
   * surfaces as `tag "X" never appeared`).
   */
  note?: string | null
  /**
   * A folder this document is remembered as following, which is not followed yet because the
   * browser wants permission re-granted and only a click can ask (projectFolderLink's restore path).
   *
   * It gets a banner because otherwise the link looks dead: the handle survived, the project did not
   * reopen from disk, and nothing on screen would say why. Shown as `status` rather than `alert`:
   * nothing is wrong, one click is left to make.
   */
  paused?: string | null
  /**
   * Files changed both in the app and in the folder since the two last agreed (desktop only). Nothing is
   * written or loaded while this is set, so it is sticky and it asks: the user picks which version wins.
   * An `alert`, because until it is answered the folder and the screen have stopped matching.
   */
  conflict?: string[] | null
  onResolve?: (side: 'disk' | 'mine') => void
  /**
   * Files the folder changed while the project is shared (projectFolderSync.ts). They are not loaded, and the folder
   * is not written, until the user stops sharing (the sync then loads them) or overwrites them with the shared
   * version. Unlink is not offered: it fixes neither side, and a shared project cannot link a folder again.
   */
  heldWhileShared?: string[] | null
  /** Stop sharing is possible now (the `file.stopSharing` command's enablement: not while running) */
  canStopSharing?: boolean
  onStopSharing?: () => void
  onOverwrite?: () => void
  onReconnect?: () => void
  onUnlink: () => void
}) {
  if (error) {
    const action = (label: string, run: (() => void) | undefined, tip?: string) =>
      run && (
        <button type="button" className="autosave-banner-action" title={tip} onClick={run}>
          {label}
        </button>
      )
    return (
      <div className="autosave-banner" role="alert" data-testid="folder-error" data-kind={errorKind ?? undefined}>
        {/* "in sync", not "loading": the project and the folder are synced both ways, so a failed
            write is as much a reason as a failed read */}
        <span className="autosave-banner-title">{t(M.notInSync)}</span>
        <span className="autosave-banner-body">{folder !== null ? t(M.inFolder, { folder, text: error }) : error}</span>
        {errorKind === 'retry' && action(t(M.retry), onRetry)}
        {errorKind === 'broken' && action(t(M.overwrite), onOverwriteBroken, t(M.overwriteBrokenTip))}
        {errorKind === 'splitOff' && action(t(M.reopen), onReopen)}
        {errorKind === 'noFolder' ? (
          <>
            {action(t(M.chooseFolder), onChooseFolder)}
            {action(t(M.appOnly), onUnlink)}
          </>
        ) : (
          action(t(M.unlink), onUnlink)
        )}
      </div>
    )
  }
  if (heldWhileShared && heldWhileShared.length > 0) {
    return (
      <div className="autosave-banner" role="alert" data-testid="folder-held-while-shared">
        <span className="autosave-banner-title">{t(M.heldTitle)}</span>
        <span className="autosave-banner-body">
          {t(M.held, { count: heldWhileShared.length, folder: folder ?? '', files: fileList(heldWhileShared) })}
        </span>
        {onStopSharing && (
          <button
            type="button"
            className="autosave-banner-action"
            disabled={!canStopSharing}
            title={canStopSharing ? undefined : t(M.stopSharingRunning)}
            onClick={onStopSharing}
          >
            {t(M.stopSharing)}
          </button>
        )}
        {onOverwrite && (
          <button type="button" className="autosave-banner-action" title={t(M.overwriteTip)} onClick={onOverwrite}>
            {t(M.overwrite)}
          </button>
        )}
      </div>
    )
  }
  if (conflict && conflict.length > 0) {
    const shown = fileList(conflict)
    return (
      <div className="autosave-banner" role="alert" data-testid="folder-conflict">
        <span className="autosave-banner-title">{t(M.conflictTitle)}</span>
        <span className="autosave-banner-body">
          {folder !== null
            ? t(M.conflictInFolder, { count: conflict.length, folder, files: shown })
            : t(M.conflict, { count: conflict.length, files: shown })}
        </span>
        {onResolve && (
          <>
            <button type="button" className="autosave-banner-action" onClick={() => onResolve('disk')}>
              {t(M.useFolder)}
            </button>
            <button type="button" className="autosave-banner-action" onClick={() => onResolve('mine')}>
              {t(M.keepMine)}
            </button>
          </>
        )}
      </div>
    )
  }
  if (paused) {
    return (
      <div className="autosave-banner" role="status">
        <span className="autosave-banner-title">{t(M.pausedTitle)}</span>
        <span className="autosave-banner-body">{t(M.paused, { folder: paused })}</span>
        {onReconnect && (
          <button type="button" className="autosave-banner-action" onClick={onReconnect}>
            {t(M.reconnect)}
          </button>
        )}
        <button type="button" className="autosave-banner-action" onClick={onUnlink}>
          {t(M.forget)}
        </button>
      </div>
    )
  }
  if (note) {
    return (
      <div className="autosave-banner" role="status">
        <span className="autosave-banner-title">{t(M.ignoredTitle)}</span>
        <span className="autosave-banner-body">{folder !== null ? t(M.inFolder, { folder, text: note }) : note}</span>
      </div>
    )
  }
  return null
}
