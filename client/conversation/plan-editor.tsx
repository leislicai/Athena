/** Adjust a proposed plan; existing steps keep their stable identities. */

import { useRef, useState } from 'react'
import { IconCloseOutlineRegular, useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaPlanValue as PlanValue } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { PlanRevisionStep } from '../state/work.ts'
import ui from '../theme/page.module.css'
import css from './plan-editor.module.css'

interface EditorStep {
  readonly key: string
  readonly stepId?: string
  readonly title: string
  readonly detail: string
}

let nextKey = 0

/** Plan editor inputs. */
export interface PlanEditorProps {
  readonly t: (key: AthenaKey) => string
  readonly plan: PlanValue
  readonly busy: boolean
  readonly onCancel: () => void
  readonly onSubmit: (steps: readonly PlanRevisionStep[], summary: string) => void
}

/** Modal step editor for one proposed plan. */
export function PlanEditor({ t, plan, busy, onCancel, onSubmit }: PlanEditorProps) {
  const dialog = useRef<HTMLElement>(null)
  useModalLayer(dialog, true, () => { if (!busy) onCancel() })
  const [summary, setSummary] = useState(plan.summary)
  const [steps, setSteps] = useState<EditorStep[]>(plan.steps.map(step => ({
    key: step.stepId,
    stepId: step.stepId,
    title: step.title,
    detail: step.detail ?? '',
  })))

  const update = (key: string, patch: Partial<EditorStep>): void => {
    setSteps(current => current.map(step => step.key === key ? { ...step, ...patch } : step))
  }

  const submit = (): void => {
    const filled = steps.filter(step => step.title.trim() !== '')
    if (filled.length === 0) return
    onSubmit(filled.map(step => ({
      ...step.stepId === undefined ? {} : { stepId: step.stepId },
      title: step.title.trim(),
      ...step.detail.trim() === '' ? {} : { detail: step.detail.trim() },
    })), summary)
  }

  return (
    <div className={ui.backdrop} role="presentation">
      <section ref={dialog} className={`${ui.dialog} ${css.dialog}`} role="dialog" aria-modal="true" aria-label={t('work.editor.title')}>
        <header className={ui.row}>
          <h2>{t('work.editor.title')}</h2>
          <span className={css.version}>{t('work.plan.versionLabel')} v{plan.version}</span>
        </header>
        {plan.inputSelectionRevision === undefined ? null : (
          <p className={css.version}>{t('work.plan.inputs')}
            {plan.inputRefs?.map(ref => <span key={`${ref.fileId}:${ref.versionId}`}> · {ref.fileName} · {t('library.version')} {ref.versionNumber}</span>)}
            {plan.inputRefs?.length ? null : ` · ${t('work.plan.inputsEmpty')}`}
          </p>
        )}
        <label className={css.field}>
          <span>{t('work.editor.summary')}</span>
          <textarea
            rows={2}
            value={summary}
            onChange={event => setSummary(event.target.value)}
            aria-label={t('work.editor.summary')}
          />
        </label>
        <ol className={css.steps}>
          {steps.map((step, index) => (
            <li key={step.key} className={css.step}>
              <span className={css.index}>{index + 1}</span>
              <div className={css.stepFields}>
                <input
                  value={step.title}
                  placeholder={t('work.editor.stepTitle')}
                  aria-label={t('work.editor.stepTitle')}
                  onChange={event => update(step.key, { title: event.target.value })}
                />
                <input
                  value={step.detail}
                  placeholder={t('work.editor.stepDetail')}
                  aria-label={t('work.editor.stepDetail')}
                  onChange={event => update(step.key, { detail: event.target.value })}
                />
              </div>
              <button
                type="button"
                className={css.remove}
                aria-label={t('work.editor.remove')}
                onClick={() => setSteps(current => current.filter(item => item.key !== step.key))}
              >
                <IconCloseOutlineRegular size={16} />
              </button>
            </li>
          ))}
        </ol>
        <div className={ui.row}>
          <button
            type="button"
            className={ui.subtle}
            onClick={() => {
              nextKey += 1
              setSteps(current => [...current, {
                key: `new-${String(nextKey)}`,
                title: '',
                detail: '',
              }])
            }}
          >
            {t('work.editor.addStep')}
          </button>
          <div className={ui.actions}>
            <button type="button" className={ui.subtle} disabled={busy} onClick={onCancel}>
              {t('work.editor.cancel')}
            </button>
            <button
              type="button"
              className={ui.primary}
              disabled={busy || steps.every(step => step.title.trim() === '')}
              onClick={submit}
            >
              {t('work.editor.save')}
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
