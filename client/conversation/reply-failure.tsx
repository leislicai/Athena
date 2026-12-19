import { createContext, useContext } from 'react'
import type { AthenaKey } from '../locales.ts'
import type { ModelConnectionsState } from '../state/model-connections.ts'
import css from './conversation.module.css'

type Health = Pick<ModelConnectionsState, 'status' | 'currentState' | 'providers'>
export const RecoveryContext = createContext<{ models: Health; openSettings: () => void } | null>(null)

/** Show the current route's health only on the latest failure. Do not diagnose old messages. */
export function ReplyFailure({ t, latest, stopped = false }: {
  t: (key: AthenaKey) => string
  latest: boolean
  stopped?: boolean | undefined
}) {
  const recovery = useContext(RecoveryContext)
  if (stopped) return <>{t('messages.stopped')}</>
  const models = recovery?.models
  if (!latest || !recovery || models?.status !== 'ready') return <>{t('messages.replyFailed')}</>
  const missing = models.currentState === 'unconfigured' || (models.currentState === null &&
    models.providers.length > 0 && models.providers.every(item => item.state === 'unconfigured'))
  if (!missing && models.currentState !== 'failed') return <>{t('messages.replyFailed')}</>
  return <>{t(missing ? 'messages.modelMissing' : 'messages.modelFailed')}{' '}
    <button type="button" className={css.retry} onClick={recovery.openSettings}>{t('settings.models')}</button>
  </>
}
