import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconEllipsisOutlineRegular, Menu, useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaTaskSummary } from '@athena/contracts'
import type { GoalContent } from './types.ts'
import ui from '../theme/page.module.css'
import css from './goals.module.css'

type Props = { props: GoalContent; task?: AthenaTaskSummary }

/** Goal deletion and task detachment share the confirmation pattern, never their command. */
export function GoalMenu({ props, task }: Props) {
  const { t, goal, busy } = props
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  if (task && goal.status !== 'active') return null
  const label = task ? t('goal.unlink') : t('goal.delete')
  const name = task ? t('goal.workMore') + ' · ' + task.title : t('goal.more')
  return <>
    <Menu open={open} onClose={() => setOpen(false)} portal autoFocus compact align="end"
      listClassName={css.menu} items={[{ id: task ? 'unlink' : 'delete', label, danger: !task, disabled: busy }]}
      onSelect={() => {
        setOpen(false)
        trigger.current?.focus({ preventScroll: true })
        if (!busy) setConfirming(true)
      }}
      anchor={<button type="button" className={css.more} ref={trigger} disabled={busy}
        aria-label={name} title={name} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <IconEllipsisOutlineRegular size={17} />
      </button>}
    />
    {confirming && <ConfirmRemoval props={props} task={task} close={() => setConfirming(false)} />}
  </>
}

function ConfirmRemoval({ props, task, close }: { props: GoalContent; task: AthenaTaskSummary | undefined; close: () => void }) {
  const { t, busy } = props
  const [goal] = useState(props.goal)
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const description = useId()
  const dismiss = () => { if (!busy) close() }
  useModalLayer(dialog, true, dismiss)
  const count = goal.progress.linkedTaskCount
  const title = task ? t('goal.unlinkAsk') : t('goal.deleteAsk')
  const waiting = !task && props.generations.some(item => item.status === 'generating')
  const confirm = async () => {
    if (busy || waiting || failed) return
    const goalId = goal.goalId
    const ok = task ? await props.onUnlinkTask({ goalId, taskId: task.taskId })
      : await props.onDeleteGoal({ goalId, expectedRevision: goal.revision, expectedLinkedTaskCount: count })
    if (ok) close()
    else setFailed(true)
  }
  return createPortal(<div className={ui.backdrop} onClick={e => { if (e.target === e.currentTarget) dismiss() }}>
    <div ref={dialog} className={ui.dialog + ' ' + css.confirmDialog} role="alertdialog"
      aria-modal="true" aria-label={title} aria-describedby={description}>
      <h2>{title}</h2>
      <div id={description}>
        <strong>{task?.title ?? goal.title}</strong>
        <p>{task ? t('goal.unlinkHint') : count ? t('goal.deleteHint').replace('{count}', String(count)) : t('goal.deleteEmpty')}</p>
        {waiting && <p role="status">{t('goal.deleteWait')}</p>}
        {failed && <p role="alert">{t('goal.removeError')}</p>}
      </div>
      <div className={ui.actions}>
        <button type="button" data-modal-autofocus onClick={dismiss} disabled={busy}>{t('work.editor.cancel')}</button>
        <button type="button" className={task ? ui.primary : css.danger} disabled={busy || waiting || failed}
          onClick={() => { void confirm() }}>{t(task ? 'goal.unlink' : 'goal.delete')}</button>
      </div>
    </div>
  </div>, document.body)
}
