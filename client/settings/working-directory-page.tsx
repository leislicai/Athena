/** Settings section showing the Athena working directory and moving it to a new location. */

import { useEffect, useId, useRef, useState } from 'react'
import type { AthenaLibraryRootValue } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { RelocationState } from '../state/library.ts'
import { IconFolderOpenOutlineRegular } from '@athena/platform/client-ui-primitives'
import ui from '../theme/page.module.css'
import css from './working-directory-page.module.css'

interface Props {
  readonly t: (key: AthenaKey) => string
  readonly loading?: boolean
  readonly root: AthenaLibraryRootValue | undefined
  readonly relocation: RelocationState
  readonly onPick: () => Promise<string | null>
  readonly onRelocate: (path: string) => void
}

/** Message per failure code: Host error codes and the refusal reasons of a chosen folder. Other codes use the general message. */
const ERROR_KEYS: Readonly<Record<string, AthenaKey>> = {
  'athena-working-directory/busy': 'settings.workingDirectory.error.busy',
  'athena-working-directory/copy-failed': 'settings.workingDirectory.error.copyFailed',
  'not-empty': 'settings.workingDirectory.error.notEmpty',
  nested: 'settings.workingDirectory.error.nested',
  'program-directory': 'settings.workingDirectory.error.program',
  'contains-program-directory': 'settings.workingDirectory.error.containsProgram',
}

/**
 * Choose the failure message to show. A failed folder picker is newer than the last move result, so it wins.
 * @param pickerFailed - whether the latest attempt to open the folder picker failed.
 * @param relocation - progress of the latest move.
 * @returns the message key, or undefined when nothing failed.
 */
function failureKey(pickerFailed: boolean, relocation: RelocationState): AthenaKey | undefined {
  if (pickerFailed) return 'settings.workingDirectory.error.picker'
  if (relocation.phase !== 'failed') return undefined
  return ERROR_KEYS[relocation.code ?? ''] ?? 'settings.workingDirectory.error.generic'
}

/**
 * Working directory section.
 * @param props - current root, move progress, folder picker and move action.
 * @returns the section.
 */
export function WorkingDirectoryPage({ t, root, loading, relocation, onPick, onRelocate }: Props) {
  const id = useId()
  const [pending, setPending] = useState<string | null>(null)
  const [pickerFailed, setPickerFailed] = useState(false)
  const changeButton = useRef<HTMLButtonElement>(null)
  const moveButton = useRef<HTMLButtonElement>(null)
  const hadConfirmation = useRef(false)
  const moving = relocation.phase === 'moving'
  const oldKept = relocation.oldRootRemoved === false
  const awaitingConfirmation = pending !== null
  // A settled result reports the previous attempt, so it gives way to a new destination. The warning about an old folder that
  // is still there asks the user to act, so it stays until the next move starts.
  const errorKey = awaitingConfirmation ? undefined : failureKey(pickerFailed, relocation)
  const showResult = relocation.phase === 'moved' && (oldKept || !awaitingConfirmation)

  // The confirmation replaces the change button, so keyboard focus follows the control that takes its place.
  useEffect(() => {
    if (pending !== null) moveButton.current?.focus()
    else if (hadConfirmation.current) changeButton.current?.focus()
    hadConfirmation.current = pending !== null
  }, [pending])

  const pick = (): void => {
    setPickerFailed(false)
    void onPick().then((path) => { setPending(path) }).catch(() => { setPickerFailed(true) })
  }
  const move = (path: string): void => {
    onRelocate(path)
    setPending(null)
  }

  return (
    <section className={`${ui.page} ${ui.wide}`} aria-labelledby={`${id}-title`}>
      <header className={ui.heading}><div><h1 id={`${id}-title`}>{t('settings.workingDirectory')}</h1>
      <p>{t('settings.workingDirectory.description')}</p></div></header>
      <div className={css.card}>
        {root === undefined ? <p className={css.confirmText}>{t(loading ? 'prefs.loadingRoot' : 'prefs.noRoot')}</p> : (
          <div className={css.location}>
            <span className={css.label}><IconFolderOpenOutlineRegular size={18} />{t('settings.workingDirectory.location')}</span>
            <code className={css.path}>{root.displayPath}</code>
            {root.status === 'offline' ? <span className={css.offline}>{t('settings.workingDirectory.offline')}</span> : null}
          </div>
        )}
        <aside className={css.advice}>
          <h3>{t('prefs.storageRules')}</h3>
          <p>{t('prefs.storageHint')}</p>
          <p>{t('prefs.emptyFolder')}</p>
        </aside>
        <div className={css.action}>
          {pending === null || moving ? (
            <button ref={changeButton} type="button" className={ui.primary} disabled={moving || loading || !root} onClick={pick}>
              {t(moving ? 'settings.workingDirectory.moving' : 'settings.workingDirectory.change')}
            </button>
          ) : (
            <div className={css.confirm}>
              <span className={css.label}><IconFolderOpenOutlineRegular size={18}/>{t('prefs.destination')}</span>
              <p id={`${id}-confirm`} className={css.confirmText}>{t('settings.workingDirectory.confirm')}</p>
              <code id={`${id}-target`} className={css.path}>{pending}</code>
              <div className={css.buttons}>
                <button
                  ref={moveButton}
                  type="button"
                  className={ui.primary}
                  aria-describedby={`${id}-confirm ${id}-target`}
                  onClick={() => { move(pending) }}
                >
                  {t('settings.workingDirectory.move')}
                </button>
                <button type="button" className={ui.subtle} onClick={() => { setPending(null) }}>
                  {t('settings.workingDirectory.cancel')}
                </button>
              </div>
            </div>
          )}
          {errorKey === undefined ? null : <p className={ui.error} role="alert">{t(errorKey)}</p>}
          {showResult ? (
            <div className={css.result} role="status">
              <p className={oldKept ? css.warning : css.notice}>
                {t(oldKept ? 'settings.workingDirectory.oldKept' : 'settings.workingDirectory.moved')}
              </p>
              {relocation.previousPath === undefined ? null : <code className={css.path}>{relocation.previousPath}</code>}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
