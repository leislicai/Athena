import {
  IconCheckCircleOutlineRegular, IconChecklistOutlineRegular, IconChevronRightOutlineRegular,
  IconClockOutlineRegular, IconCloseOutlineRegular, IconDeliverDocRegular, IconGoalOutlineRegular, IconPlusOutlineRegular,
} from '@athena/platform/client-ui-primitives'
import type { AthenaGoalAction } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { statusLabelKey } from '../state/work-status.ts'
import type { GoalContent, GoalOverlay } from './types.ts'
import { GoalMenu } from './goal-menu.tsx'
import { LinkedWork } from './linked-work.tsx'
import { Analysis } from './analysis.tsx'
import css from './goals.module.css'

type Section = { props: GoalContent; open: (panel: GoalOverlay) => void }
const actionKeys: Record<AthenaGoalAction, AthenaKey> = {
  review: 'goal.review', start: 'goal.start', attention: 'goal.attention', progress: 'goal.progressing',
  empty: 'goal.noWork', achieved: 'goal.achieved',
}
const icons = {
  review: IconDeliverDocRegular, start: IconChecklistOutlineRegular, attention: IconGoalOutlineRegular,
  progress: IconClockOutlineRegular, empty: IconPlusOutlineRegular, achieved: IconCheckCircleOutlineRegular,
}

function CurrentAction({ props, open }: Section) {
  const { goal, t, overview } = props
  if (!overview) return <p className={css.muted}>{props.loading ? t('goal.loading') : !props.error && t('goal.upgradeHost')}</p>
  const task = overview.nextTask
  const state = overview.action
  if (!state) return <p className={css.muted}>{t('goal.upgradeHost')}</p>
  if (state === 'empty' && (goal.progress.linkedTaskCount || props.linkedTasks.length)) return null
  const Icon = icons[state]
  const label = task ? 'work.drawer.title' : state === 'empty' ? 'goal.linkTask'
    : state === 'achieved' ? 'goal.history' : 'goal.details'
  const go = () => task ? props.onOpenTask(task.taskId) : open(state === 'empty' ? 'link' : 'details')
  return <section className={css.hero} data-action={state}>
    <div>
      <span className={css.eyebrow}><Icon size={16} />{t(actionKeys[state])}</span>
      <h3>{task?.title ?? (state === 'achieved' ? goal.progress.summary : t(state === 'empty' ? 'goal.startAction' : 'goal.reviewGoal'))}</h3>
      {state !== 'empty' && <p>{task?.nextText || t(state === 'achieved' ? 'goal.doneHint' : 'goal.checkProgress')}</p>}
      <button onClick={go} disabled={props.busy}>{t(label)} <IconChevronRightOutlineRegular size={15} /></button>
    </div>
    <span className={css.emblem} aria-hidden="true"><Icon size={38} /></span>
  </section>
}

function Concerns({ props, open }: Section) {
  const { t, goal, overview, analysis } = props
  const blocked = overview?.blockedTasks ?? []
  const concerns = analysis?.concerns ?? []
  if (goal.status === 'achieved' || !(blocked.length || concerns.length)) return null
  return <section className={css.section}>
    <h3>{t('goal.concerns')}</h3>
    {blocked.map(task => <button key={task.taskId} className={css.concern} onClick={() => props.onOpenTask(task.taskId)}>
      <span className={css.warn}>{t(statusLabelKey(task.status))}</span><strong>{task.title}</strong><small>{task.nextText}</small>
    </button>)}
    {concerns.slice(0, 3).map((item, i) => <button className={css.concern} key={i} onClick={() => open('analysis')}>
      <span className={item.state === 'dependency' ? css.pill : css.warn}>{t(`goal.${item.state}`)}</span>
      <strong>{item.title}</strong><small>{item.detail}</small>
    </button>)}
    {concerns.length > 3 && <button className={css.link} onClick={() => open('analysis')}>{t('goal.fullAnalysis')}</button>}
  </section>
}

function Materials({props}: Section) {
  const {goal, materials, t, busy, onChooseMaterials, onRemoveMaterial} = props
  return <section className={css.section}>
    <div className={css.row}>
      <h3>{t('goal.materials')} <small>{materials?.length ?? 0}</small></h3>
      {goal.status === 'active' && onChooseMaterials && <button className={css.link} onClick={() => onChooseMaterials(goal.goalId)} disabled={busy}>{t('goal.select')}</button>}
    </div>
    {!materials?.length && goal.status === 'active' && <p className={css.muted}>{t('goal.noMaterials')}</p>}
    {materials?.map(file => <div key={file.linkId} className={css.file}>
      <button onClick={() => props.onOpenMaterial?.(file.fileId, file.versionId)}>
        <IconDeliverDocRegular size={16} /><span>{file.fileName}</span><small>v{file.versionNumber}</small>
      </button>
      {goal.status === 'active' && onRemoveMaterial && <button aria-label={`${t('goal.removeMaterial')} ${file.fileName}`}
        disabled={busy} onClick={() => onRemoveMaterial(file.linkId)}><IconCloseOutlineRegular size={14} /></button>}
    </div>)}
    {!!props.acceptedFiles?.length && <><h4>{t('goal.received')}</h4><Outcomes props={props} /></>}
  </section>
}

export function Outcomes({props}: {props: GoalContent}) {
  return props.acceptedFiles?.map(file => <button key={file.versionId} className={css.link}
    onClick={() => props.onOpenMaterial?.(file.fileId, file.versionId)}>{file.name} · v{file.versionNumber}</button>)
}

function Suggestions({props, open}: Section) {
  const {goal, t, suggestions, analysis, generations} = props
  const batch = analysis?.generationId ?? generations.find(g => g.status === 'ready')?.generationId
  const proposals = suggestions.filter(s => s.status === 'proposed' && (!batch || s.generationId === batch))
  if (goal.status === 'achieved') return null
  return <section className={css.section}>
    <h3>{t('goal.suggestions')} <small>{proposals.length}</small></h3>
    {!proposals.length && <p className={css.muted}>{t('goal.noSuggestions')}</p>}
    {proposals.map(s => <button className={css.entry} key={s.suggestionId} onClick={() => open({ suggestionId: s.suggestionId })}>
      <span className={css.tile}><IconChecklistOutlineRegular size={19} /></span>
      <span><strong>{s.title} <span className={css.pill}>{t(s.complexity === 'complex' ? 'goal.complex' : 'goal.simple')}</span></strong>
        <small>{s.decision && <b className={css.method}>{t(`goal.decision.${s.decision.kind}`)} · </b>}{s.rationale || s.objective}</small></span>
      <span className={css.hint}>{t('goal.viewSuggestion')} ›</span>
    </button>)}
  </section>
}

export function GoalWorkspace({ props, open }: Section) {
  const { goal, t } = props
  return <article className={css.workspace}>
    <header className={css.header}>
      <div>
        <h2 title={goal.title}>{goal.title}</h2>
        <span className={css.status} data-status={goal.status}>{t(goal.status === 'active' ? 'goal.active' : 'goal.achieved')}</span>
        <div className={css.headerActions}>
          {goal.status === 'active' && <button disabled={props.busy} onClick={() => open('edit')}>{t('goal.edit')}</button>}
          <GoalMenu props={props} />
        </div>
      </div>
      <div>
        {goal.expectedOutcome && goal.expectedOutcome !== goal.title && <span className={css.subtitle}>{goal.expectedOutcome}</span>}
        <button className={css.link} onClick={() => open('details')}>{t('goal.details')} ›</button>
      </div>
    </header>
    <div className={css.main}>
      <CurrentAction props={props} open={open} />
      <div className={css.analysis}><Analysis props={props} expand={() => open('analysis')} /></div>
      <div className={css.suggestions}><Suggestions props={props} open={open} /></div>
    </div>
    <aside className={css.rail}>
      <div className={css.attention}><Concerns props={props} open={open} /></div>
      <div className={css.related}><LinkedWork props={props} open={open} /><Materials props={props} open={open} /></div>
    </aside>
  </article>
}
