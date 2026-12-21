/** Adjust a proposed plan; existing steps keep their stable identities. */

import { useLayoutEffect, useRef, useState } from 'react'
import { IconCloseOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaPlanValue as PlanValue } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { PlanRevisionStep } from '../state/work.ts'
import { EditorDialog } from '../theme/editor-dialog.tsx'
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
  const list = useRef<HTMLOListElement>(null)
  const focusStep = useRef<number | null>(null)
  const add = useRef<HTMLButtonElement>(null)
  const [summary, setSummary] = useState(plan.summary)
  const [steps, setSteps] = useState<EditorStep[]>(plan.steps.map(step => ({
    key: step.stepId,
    stepId: step.stepId,
    title: step.title,
    detail: step.detail ?? '',
  })))

  useLayoutEffect(() => {
    const index = focusStep.current
    if (index === null) return
    focusStep.current = null
    const field = list.current?.children[Math.min(index, steps.length - 1)]?.querySelector('textarea')
    const target = field ?? add.current
    target?.focus()
  }, [steps])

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

  return <EditorDialog title={t('work.editor.title')} className={css.dialog} busy={busy}
    context={<span className={css.version}>{t('work.plan.versionLabel')} v{plan.version}</span>}
    submit={t('work.editor.save')} cancel={t('work.editor.cancel')} onCancel={onCancel}
    disabled={steps.every(step => !step.title.trim())} onSubmit={submit}
    extra={<button type="button" ref={add} className={css.add} disabled={busy} onClick={() => {
      nextKey += 1
      focusStep.current = steps.length
      setSteps(current => [...current, { key: 'new-' + String(nextKey), title: '', detail: '' }])
    }}>{t('work.editor.addStep')}</button>}>
    {plan.inputSelectionRevision === undefined ? null : (
      <p className={css.version}>{t('work.plan.inputs')}
        {plan.inputRefs?.map(ref => <span key={`${ref.fileId}:${ref.versionId}`}> · {ref.fileName} · {t('library.version')} {ref.versionNumber}</span>)}
        {plan.inputRefs?.length ? null : ` · ${t('work.plan.inputsEmpty')}`}
      </p>
    )}
    <label className={css.field}>
      <span>{t('work.editor.summary')}</span>
      <textarea
        data-modal-autofocus disabled={busy} rows={2}
        value={summary}
        onChange={event => setSummary(event.target.value)}
        aria-label={t('work.editor.summary')}
      />
    </label>
    <ol className={css.steps} ref={list}>
      {steps.map((step, index) => (
        <li key={step.key} className={css.step}>
          <span className={css.index}>{index + 1}</span>
          <div className={css.stepFields}>
            <textarea rows={1} disabled={busy}
              value={step.title}
              placeholder={t('work.editor.stepTitle')}
              aria-label={t('work.editor.stepTitle')}
              onChange={event => update(step.key, { title: event.target.value })}
            />
            <textarea rows={1} disabled={busy}
              value={step.detail}
              placeholder={t('work.editor.stepDetail')}
              aria-label={t('work.editor.stepDetail')}
              onChange={event => update(step.key, { detail: event.target.value })}
            />
          </div>
          <button
            type="button"
            className={css.remove}
            disabled={busy} aria-label={t('work.editor.remove')}
            onClick={() => {
              focusStep.current = index
              setSteps(current => current.filter(item => item.key !== step.key))
            }}
          >
            <IconCloseOutlineRegular size={16} />
          </button>
        </li>
      ))}
    </ol>
  </EditorDialog>
}
