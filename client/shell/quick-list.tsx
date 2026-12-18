import { QuickGroup, useGroupFlag } from './quick-groups.tsx'
import { IconActivity, IconWorkList, IconToday, IconLibrary } from './nav-icons.tsx'
import { ChatActivity } from './chat-activity.tsx'
import { QuickResults } from './quick-results.tsx'
import css from './quick.module.css'
import { Icon, WorkBadge, primaryLabel, type QuickPanelProps } from './quick-panel-types.tsx'
import type { useQuickRoute } from './use-quick-route.tsx'
import type { useQuickDetail } from './use-quick-detail.tsx'
import type { useQuickActions } from './use-quick-actions.tsx'

type Inputs = Pick<QuickPanelProps, 't' | 'work' | 'onRefresh' | 'state' | 'feed'>
  & Pick<ReturnType<typeof useQuickRoute>, 'heading' | 'rows' | 'entering' | 'supplementing'>
  & Pick<ReturnType<typeof useQuickDetail>, 'showDetail'>
  & Pick<ReturnType<typeof useQuickActions>, 'primaryAction'>

const previewSize = 3

function WorkSection({ kind, inputs }: { kind: 'pending' | 'active'; inputs: Inputs }) {
  const { rows, t, entering, state, supplementing, primaryAction, showDetail } = inputs
  const [expanded, setExpanded] = useGroupFlag('expanded:' + kind)
  if (!rows) return null
  const items = rows[kind]
  const pending = kind === 'pending'
  const title = t(pending ? 'work.today.pending' : 'quick.inProgress')
  const Glyph = pending ? IconWorkList : IconToday
  const canPreview = !pending && items.length > previewSize
  const preview = canPreview && !expanded
  return <QuickGroup name={kind} title={title} count={items.length} glyph={<Glyph size={18} />}
    initial={!pending && items.length > 0}>
    {!items.length ? (
      <p className={css.secondary}>{t(pending ? 'quick.noPending' : 'quick.noWork')}</p>
    ) : <ul className={css.list}>{(preview ? items.slice(0, previewSize) : items).map(row => (
      <li className={css.workRow} key={row.taskId}>
        <button type="button" className={css.rowDetail} onClick={() => showDetail(row)} disabled={entering !== null}>
          <span className={css.workIcon}><Icon name="work" /></span>
          <span className={css.rowText}><strong title={row.title}>{row.title}</strong>{kind === 'pending'
            ? <WorkBadge t={t} task={row} />
            : <span className={css.progressText}>{row.nextText}
              {row.stepCounts.total > 0 && <small>{row.stepCounts.done}/{row.stepCounts.total} {t('work.details.stepsDone')}</small>}
            </span>}</span>
        </button>
        <button type="button" className={css.rowEnter} aria-label={`${t(primaryLabel(row))}：${row.title}`}
          disabled={entering !== null || state.sending || supplementing} onClick={() => primaryAction(row)}>
          {t(entering === row.taskId ? 'quick.entering' : primaryLabel(row))}<Icon name="next" />
        </button>
      </li>
    ))}</ul>}
    {canPreview && <button type="button" className={css.activityLink} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? t('quick.hide') : t('quick.more') + ' · ' + items.length}</button>}
  </QuickGroup>
}

/** Each section can be read alongside any other section. */
export function renderQuickList(inputs: Inputs) {
  const { heading, t, rows, work, onRefresh, feed } = inputs
  return <>
    <h1 className={css.listTitle} ref={heading} tabIndex={-1}>{t('quick.open')}</h1>
    {work.todayError ? <p className={css.notice} role="alert">{t('work.error.load')}
      <button type="button" className={css.secondaryButton} onClick={onRefresh}>{t('action.retry')}</button>
    </p> : !rows ? <p className={css.secondary} role="status">{t('work.list.loading')}</p> : <>
      <WorkSection kind="pending" inputs={inputs} />
      <WorkSection kind="active" inputs={inputs} />
    </>}
    <QuickGroup name="results" title={t('quick.outputsFilter')} glyph={<IconLibrary size={18} />}
      initial={false} unread={feed.unread ? t('quick.unread') : undefined}>
      {feed.readResults ? <QuickResults t={t} feed={feed} read={feed.readResults} />
        : <ChatActivity t={t} feed={feed} outputs />}
    </QuickGroup>
    <QuickGroup name="activity" title={t('quick.all')} glyph={<IconActivity size={18} />}>
      <ChatActivity t={t} feed={feed} outputs={false} />
    </QuickGroup>
  </>
}
