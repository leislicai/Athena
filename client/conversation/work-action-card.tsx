/** Work receipt shown next to the conversation message that requested it. */

import type { AthenaConversationWorkAction } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import css from './work-action-card.module.css'

/** One action and the controls for opening its work and files. */
export interface WorkActionCardProps {
  readonly t: (key: AthenaKey) => string
  readonly card: AthenaConversationWorkAction
  readonly showResult?: boolean
  readonly hiddenOutputKeys?: ReadonlySet<string>
  readonly onOpen: () => void
  readonly onOpenFile: (fileId: string, versionId: string) => void
}

const OPEN_LABEL: Partial<Record<AthenaConversationWorkAction['status'], AthenaKey>> = {
  awaiting_plan: 'conversation.work.reviewPlan',
  awaiting_input: 'conversation.work.resolve',
  awaiting_result: 'conversation.work.reviewResult',
}

/** Compact context summary and live business status. */
export function WorkActionCard({ t, card, showResult = true, hiddenOutputKeys, onOpen, onOpenFile }: WorkActionCardProps) {
  const outcomes = card.outcomes?.filter(file => !hiddenOutputKeys?.has(`${file.fileId}:${file.versionId}`)) ?? []
  return <article className={css.card}>
    <header className={css.head}><strong>{card.title}</strong><span className={css.badge} data-status={card.status}>{t(`conversation.work.${card.status}`)}</span></header>
    <p className={css.next}>{card.status === 'awaiting_input' || card.status === 'awaiting_plan' ? card.nextStep : card.instruction || card.nextStep}</p>
    {!showResult || card.resultSummary === undefined ? null : <p className={css.result}>{card.resultSummary}</p>}
    {outcomes.length > 0 ? <ul className={css.files}>{outcomes.map(file => (
      <li key={`${file.fileId}:${file.versionId}`}><button type="button" onClick={() => onOpenFile(file.fileId, file.versionId)}>{file.name}</button></li>
    ))}</ul> : null}
    <footer className={css.foot}>
      <details>
        <summary>{t('conversation.work.context')}{card.inputs.length > 0 ? ` · ${card.inputs.length} ${t('conversation.work.files')}` : ''}</summary>
        <dl>
          <dt>{t('work.drawer.objective')}</dt><dd>{card.objective}</dd>
          {card.goalTitle === undefined ? null : <><dt>{t('quick.goal')}</dt><dd>{card.goalTitle}</dd></>}
          <dt>{t('work.drawer.next')}</dt><dd>{card.nextStep}</dd>
          {card.expectedOutput === undefined ? null : <><dt>{t('conversation.work.output')}</dt><dd>{card.expectedOutput}</dd></>}
        </dl>
        {card.inputs.length === 0 ? null : <ul className={css.files}>{card.inputs.map(file => (
          <li key={`${file.fileId}:${file.versionId}`}><button type="button" onClick={() => onOpenFile(file.fileId, file.versionId)}>{file.name}</button></li>
        ))}</ul>}
      </details>
      <button type="button" className={css.open} onClick={onOpen}>{t(OPEN_LABEL[card.status] ?? 'conversation.work.open')}</button>
    </footer>
  </article>
}
