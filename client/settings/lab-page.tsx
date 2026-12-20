import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { AthenaComparisonChoice, AthenaLabMode, AthenaLabFeatures, AthenaLabSettings, AthenaQuestionPreference, AthenaQuestionUpdate } from '@athena/contracts'
import { Tooltip } from '@athena/platform/client-ui-primitives'
import type { AthenaKey } from '../locales.ts'
import { labModeName, type LabStore } from '../state/lab.ts'
import ui from '../theme/page.module.css'
import css from './lab-page.module.css'

type Labels = { t: (key: AthenaKey) => string }
const modes = ['smart', 'native', 'custom'] as const
const sections = ['modes', 'comparison'] as const

function ModeChoices({t, selected, title, saving, choose, comparison = false}: Labels & {
  selected: AthenaLabMode
  title: string
  saving: boolean
  comparison?: boolean
  choose: (mode: AthenaLabMode) => void
}) {
  const id = useId()
  return <div className={css.modes} role="radiogroup" aria-label={title}>
    {modes.map(mode => <label key={mode} className={css.mode} data-selected={selected === mode}>
      <input type="radio" name={id} value={mode} checked={selected === mode}
        aria-label={labModeName(t, mode)} aria-describedby={id+mode} disabled={saving}
        onChange={() => choose(mode)} />
      <span className={css.title}>{labModeName(t, mode)}
        {!comparison && mode === 'smart' && <small>{t('lab.recommended')}</small>}
      </span>
      <span className={css.detail} id={id+mode}>
        {comparison ? t(`lab.compare.${mode}`) : t(`lab.${mode}Hint`)}
      </span>
    </label>)}
  </div>
}

function FeatureSwitch({t, feature, checked, disabled, change}: Labels & {
  feature: keyof AthenaLabFeatures | 'compare'
  checked: boolean
  disabled: boolean
  change: () => void
}) {
  const id = useId()
  const label = t(`lab.${feature}`)
  return <div className={css.row}>
    <div>
      <div className={css.title}><span id={id}>{label}</span>
        <span aria-hidden="true" className={css.state} data-active={checked}>{t(checked ? 'lab.on' : 'lab.off')}</span>
      </div>
      <p className={css.detail} id={id+'-detail'}>{t(`lab.${feature}Detail`)}</p>
      {feature === 'guide' && !checked && <p className={css.detail} id={id+'-off'}>{t('lab.guideOff')}</p>}
    </div>
    <div className={css.controls}>
      <button type="button" className={css.toggle} role="switch" aria-checked={checked}
        aria-labelledby={id} aria-describedby={feature === 'guide' && !checked ? id+'-detail '+id+'-off' : id+'-detail'}
        disabled={disabled} onClick={change}>
        <span className={css.switch} aria-hidden="true" />
      </button>
      <Tooltip portal side="top" align="end" openOnClick maxWidth={310} label={t(`lab.${feature}Hint`)}>
        <button type="button" className={css.help} aria-label={label+' · '+t('lab.help')}>
          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" aria-hidden="true">
            <circle cx="10" cy="10" r="8.35" />
            <path d="M7.62 7.65a2.4 2.4 0 1 1 3.65 2.06C10.24 10.37 10 10.66 10 11.55M10 14.12v.04" />
          </svg>
        </button>
      </Tooltip>
    </div>
  </div>
}

function QuestionPreference({t, preference, saving, update}: Labels & {
  preference: AthenaQuestionPreference
  saving: boolean
  update: (request: AthenaQuestionUpdate) => void
}) {
  const [confirm, setConfirm] = useState(false)
  const id = useId()
  const {mode, effective, votes} = preference
  return <section className={css.preference} aria-label={t('lab.preference')}>
    <div className={css.prefTitle}>
      <strong>{t('lab.preference')}</strong>
      <span aria-live="polite" aria-atomic="true">{t('lab.effective')} · {t(`lab.${effective}`)}</span>
    </div>
    <div className={css.choices} role="group" aria-label={t('lab.preference')} aria-describedby={id}>
      {(['auto', 'fewer', 'balanced', 'more'] as const).map(choice =>
        <button key={choice} type="button" disabled={saving} aria-pressed={mode === choice}
          onClick={() => {
            setConfirm(false)
            if (choice !== mode) update({action:'set', mode:choice})
          }}>{t(`lab.${choice}`)}</button>)}
    </div>
    <p className={css.detail} id={id}>{t(`lab.preference.${mode}`)}</p>
    <details className={css.explainer}>
      <summary>{t('lab.ratingHelp')}</summary>
      <p className={css.detail}>{t('lab.how')}</p>
      <p className={css.detail}>{t('lab.manual')}</p>
    </details>
    {(votes.length > 0 || mode !== 'auto') && <div className={css.prefActions}>
      {votes.length > 0 && <span>{(['missed', 'right', 'excess'] as const).map(key =>
        t(`lab.${key}`) + ' ' + votes.filter(v => v.value === key).length).join(' · ')}</span>}
      {confirm && <p id={id+'-reset'}>{t('lab.resetDetail')}</p>}
      <div>
        {confirm && <button type="button" onClick={() => setConfirm(false)}>{t('lab.cancel')}</button>}
        <button type="button" disabled={saving} aria-describedby={confirm ? id+'-reset' : undefined} onClick={() => {
          if (confirm) update({action:'forget'})
          setConfirm(!confirm)
        }}>{t(confirm ? 'lab.confirmReset' : 'lab.reset')}</button>
      </div>
    </div>}
  </section>
}

export function LabPage({t, store}: Labels & { store: LabStore }) {
  const id = useId()
  const [section, setSection] = useState<typeof sections[number]>('modes')
  const { value, saving, error, reloading } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  useEffect(() => {
    const refresh = () => { void store.load() }
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [store])
  return (
    <section className={ui.page} aria-labelledby={id}>
      <header className={ui.heading}>
        <h1 id={id}>{t('lab.title')}</h1>
        {value && <p className={css.current} aria-live="polite" aria-atomic="true">
          {t('lab.daily')} <strong>{labModeName(t,value.mode)}</strong>
        </p>}
      </header>
      <nav className={css.tabs} aria-label={t('lab.title')}>
        {sections.map(key => <button key={key} type="button" aria-current={section === key ? 'page' : undefined}
          aria-description={key === 'comparison' && value ? t(value.compare ? 'lab.on' : 'lab.off') : undefined}
          onClick={() => setSection(key)}>
          {t(`lab.${key}`)}
          {key === 'comparison' && value?.compare && <span className={css.state} data-active="true" aria-hidden="true">{t('lab.on')}</span>}
        </button>)}
      </nav>
      {error && <div className={css.error} role="alert">
        {t(error === 'read' ? 'lab.readError' : 'lab.writeError')}
        <button className={ui.subtle} type="button" disabled={reloading} onClick={() => void store.load()}>
          {t(reloading?'lab.loading':'lab.retry')}
        </button>
      </div>}
      {!value && !error && <p role="status">{t('lab.loading')}</p>}
      {value && <div aria-busy={!!saving}>
        {section === 'modes' ? <>
          <p className={css.hint}>{t('lab.modeHint')}</p>
          <ModeChoices t={t} title={t('lab.modes')} selected={value.mode} saving={!!saving}
            choose={mode => void store.change(mode)} />
          <section className={css.baseline} aria-labelledby={id+'-baseline'}>
            <h2 id={id+'-baseline'}>{t('lab.always')}</h2>
            <p className={css.detail}>{t('lab.note')}</p>
          </section>
          <div className={css.toolbar}>
            <h2>{t('lab.features')}</h2>
            {value.mode === 'custom' ?
              <button type="button" disabled={!!saving} aria-describedby={id+'-restore'}
                onClick={() => void store.change('reset')}>{t('lab.restore')}</button>
              : <span className={css.detail}>{t('lab.locked')}</span>}
          </div>
          {value.mode === 'custom' && <p className={css.hint} id={id+'-restore'}>{t('lab.restoreDetail')}</p>}
          <div className={css.list}>
            <div>
              <FeatureSwitch t={t} feature="guide" checked={value.guide}
                disabled={!!saving || value.mode !== 'custom'} change={() => void store.change('guide')} />
              {value.guide && value.preference && <QuestionPreference t={t} preference={value.preference}
                saving={!!saving} update={request => void store.updatePreference(request)} />}
            </div>
            <FeatureSwitch t={t} feature="audit" checked={value.audit}
              disabled={!!saving || value.mode !== 'custom'} change={() => void store.change('audit')} />
            <FeatureSwitch t={t} feature="agents" checked={value.agents}
              disabled={!!saving || value.mode !== 'custom'} change={() => void store.change('agents')} />
          </div>
        </> : <>
          <div className={css.list}>
            <FeatureSwitch t={t} feature="compare" checked={value.compare} disabled={!!saving}
              change={() => void store.change('compare')} />
          </div>
          {value.compare && <>
            <div className={css.toolbar}><h2>{t('lab.compareMode')}</h2></div>
            <p className={css.hint}>{t('lab.compareScope')}</p>
            <ModeChoices comparison t={t} title={t('lab.compareMode')} selected={value.compareMode} saving={!!saving}
              choose={mode => void store.change(mode, 'comparison')} />
            {value.compareQuestions && <CompareQuestions t={t} value={value.compareQuestions} saving={!!saving}
              choose={choice=>void store.change(choice,'comparison')} />}
          </>}
          <section className={css.baseline} aria-labelledby={id+'-isolation'}>
            <h2 id={id+'-isolation'}>{t('lab.isolation')}</h2>
            <p className={css.detail}>{t('lab.isolationDetail')}</p>
          </section>
          <div className={css.toolbar}><h2>{t('lab.instructions')}</h2></div>
          <ol className={css.steps}>
            <li>{t('lab.stepOne')}</li><li>{t('lab.stepTwo')}</li><li>{t('lab.stepThree')}</li>
            <li>{t('lab.stepFour')}</li>
          </ol>
          <p className={css.note}>{t('metrics.hint')}</p>
        </>}
        <div role="status" className={css.note}>{saving && t('lab.saving')}</div>
      </div>}
    </section>
  )
}

function CompareQuestions({t,value,saving,choose}:Labels & {
  value: NonNullable<AthenaLabSettings['compareQuestions']>
  saving: boolean
  choose: (choice:AthenaComparisonChoice)=>void
}) {
  const id=useId()
  if (value.effective==='model') return <p className={css.note} role="status">{t('lab.compareUnguided')}</p>
  return <section className={css.preference+' '+css.trial} aria-label={t('lab.comparePreference')}>
    <div className={css.prefTitle}>
      <strong>{t('lab.comparePreference')}</strong>
      <span aria-live="polite" aria-atomic="true">{t('lab.effective')} · {t(`lab.${value.effective}`)}</span>
    </div>
    <div className={css.choices} role="group" aria-label={t('lab.comparePreference')} aria-describedby={id}>
      {(['follow','fewer','balanced','more'] as const).map(choice=>
        <button key={choice} type="button" disabled={saving} aria-pressed={value.choice===choice}
          onClick={()=>{if (value.choice!==choice) choose(choice)}}>{t(`lab.${choice}`)}</button>)}
    </div>
    <p className={css.detail} id={id}>{t(`lab.preference.${value.effective}`)} {t('lab.comparePreferenceHint')}</p>
  </section>
}
