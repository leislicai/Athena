/** Use the service's open groups, including items carried over from earlier dates. */
import { openWorkSections } from '../state/work/open-sections.ts'
import type { WorkPageProps } from '../work-list/page.tsx'
import { TaskCard, type WorkGoalLinks } from './task-card.tsx'
import ui from '../theme/page.module.css'
import css from './today.module.css'

export type TodayKind = 'any' | 'materials' | 'resume'
type Props = Pick<WorkPageProps, 't' | 'groups' | 'error' | 'onOpen' | 'onRetry' | 'onSetPinned'> & {
  links: WorkGoalLinks
  pinned: boolean
  relation: 'any' | 'linked' | 'independent'
  kind: TodayKind
  search: string
  filtered: boolean
}

export function TodayPage({ t, links, groups, error, onOpen, onRetry, onSetPinned, pinned, relation, kind, search, filtered }: Props) {
  const open = groups && openWorkSections(groups)
  const pending = !groups ? [] : kind === 'materials' ? groups.needsMaterials : kind === 'resume' ? groups.needsResume
    : open?.pending ?? []
  const sections = [
    { key: 'work.today.pending', rows: pending },
    { key: 'work.today.active', rows: kind === 'any' ? open?.active ?? [] : [] },
  ] as const
  const needle = search.toLowerCase()
  const visible = sections.map(section => ({
    ...section,
    rows: section.rows.filter(row => (!pinned || row.pinned) && (relation === 'any' || !!row.goalId === (relation === 'linked'))
      && row.title.toLowerCase().includes(needle)).sort((a, b) => Number(b.pinned) - Number(a.pinned)),
  }))
  return <>
    {error && <p className={ui.error} role="alert">{t('work.error.load')}
      <button type="button" className={ui.subtle} onClick={onRetry}>{t('action.retry')}</button>
    </p>}
    {!groups && !error && <p role="status" className={ui.loading}>{t('work.list.loading')}</p>}
    {visible.map(section => section.rows.length > 0 && <section key={section.key} className={css.group}>
      <h2>{t(section.key)} <span>{section.rows.length}</span></h2>
      {section.rows.map(task => <TaskCard links={links} key={task.taskId} t={t} task={task} onOpen={onOpen} onSetPinned={onSetPinned} />)}
    </section>)}
    {groups && !error && visible.every(section => !section.rows.length)
      && <p className={ui.empty}>{t(filtered ? 'work.today.noMatch' : 'work.today.empty')}</p>}
  </>
}
