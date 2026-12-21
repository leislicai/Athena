import { useRef, useState } from 'react'
import { ConfirmDialog } from '../theme/confirm-dialog.tsx'
import { IconEllipsisOutlineRegular, Menu } from '@athena/platform/client-ui-primitives'
import type { AthenaTaskSummary } from '@athena/contracts'
import type { GoalContent } from './types.ts'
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
  const count = goal.progress.linkedTaskCount
  const title = task ? t('goal.unlinkAsk') : t('goal.deleteAsk')
  const waiting = !task && props.generations.some(item => item.status === 'generating')
  return <ConfirmDialog t={t} title={title} target={task?.title ?? goal.title} destructive={!task}
    confirm={t(task ? 'goal.unlink' : 'goal.delete')} cancel={t('work.editor.cancel')} disabled={busy || waiting}
    failure={t('goal.removeError')} requireNewReview onClose={close}
    onConfirm={() => task ? props.onUnlinkTask({ goalId: goal.goalId, taskId: task.taskId })
      : props.onDeleteGoal({ goalId: goal.goalId, expectedRevision: goal.revision, expectedLinkedTaskCount: count })}>
    <p>{task ? t('goal.unlinkHint') : count ? t('goal.deleteHint').replace('{count}', String(count)) : t('goal.deleteEmpty')}</p>
    {waiting && <p role="status">{t('goal.deleteWait')}</p>}
  </ConfirmDialog>
}
