import { QuickGroup, useGroupFlag } from './quick-groups.tsx'
import { ChatActivity } from './chat-activity.tsx'
import { QuickResults } from './quick-results.tsx'
import css from './quick.module.css'
import { Icon, WorkBadge, primaryLabel, type QuickPanelProps } from './quick-panel-types.tsx'
import type { useQuickRoute } from './use-quick-route.tsx'
import type { useQuickDetail } from './use-quick-detail.tsx'
import type { useQuickActions } from './use-quick-actions.tsx'

type Inputs = Pick<QuickPanelProps, 't' | 'work' | 'onRefresh' | 'state' | 'feed' | 'onReturnToQuestion'>
  & Pick<ReturnType<typeof useQuickRoute>, 'filter' | 'heading' | 'rows' | 'entering' | 'supplementing'>
  & Pick<ReturnType<typeof useQuickDetail>, 'showDetail'>
  & Pick<ReturnType<typeof useQuickActions>, 'primaryAction'>

const previewSize = 3

function WorkSection({ kind, inputs }: { kind: 'pending' | 'active'; inputs: Inputs }) {
  const { rows, filter, t, entering, state, supplementing, primaryAction, showDetail } = inputs
  const [expanded, setExpanded] = useGroupFlag('expanded:' + kind)
  if (!rows) return null
  const items = rows[kind]
  if (!items.length && (kind === 'active' || inputs.onReturnToQuestion)) return null
  const title = t(kind === 'pending' ? 'work.today.pending' : 'quick.inProgress')
  const preview = filter === 'quick.all' && !expanded && items.length > previewSize
  const label = <h2 className={css.listHeading} aria-label={title}>{title}<span className={css.count}>{items.length}</span></h2>
  if (!items.length) return <div className={css.group}>
    {label}
    {filter !== 'quick.all' && <div className={css.empty}><span className={css.emptyIcon}><Icon name="work" /></span>
      {t(kind === 'pending' ? 'quick.noPending' : 'quick.noWork')}
    </div>}
  </div>
  return <QuickGroup name={filter + ':' + kind} title={label}>
    <ul className={css.list}>{(preview ? items.slice(0, previewSize) : items).map(row => (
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
    ))}</ul>
    {preview && <button type="button" className={css.activityLink} onClick={() => setExpanded(true)}>{t('quick.more')} · {items.length}</button>}
  </QuickGroup>
}

/** Only live execution is pinned above the event history. */
export function renderQuickList(inputs: Inputs) {
  const { filter, heading, t, rows, work, onRefresh, feed } = inputs
  const all = filter === 'quick.all'
  const outputs = filter === 'quick.outputsFilter'
  return <>
    <h1 className={css.listTitle} ref={heading} tabIndex={-1} data-visible={outputs}>{t(filter)}</h1>
    {!outputs && inputs.onReturnToQuestion && <button type="button" className={css.returnQuestion}
      disabled={inputs.entering !== null || inputs.state.sending || inputs.supplementing}
      onClick={inputs.onReturnToQuestion}>{t('question.return')}<Icon name="next" /></button>}
    {!outputs && (work.todayError ? <p className={css.notice} role="alert">{t('work.error.load')}
      <button type="button" className={css.secondaryButton} onClick={onRefresh}>{t('action.retry')}</button>
    </p> : !rows ? <p className={css.secondary} role="status">{t('work.list.loading')}</p> : <>
      <WorkSection key={filter} kind={all ? 'active' : 'pending'} inputs={inputs} />
    </>)}
    {outputs && feed.readResults ? <QuickResults t={t} feed={feed} read={feed.readResults} />
      : (all || outputs) && <ChatActivity key={filter} t={t} feed={feed} outputs={outputs} />}
  </>
}
