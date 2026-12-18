import { useEffect, useId, useSyncExternalStore } from 'react'
import type { AthenaLabUpdate } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { LabStore } from '../state/lab.ts'
import ui from '../theme/page.module.css'
import css from './lab-page.module.css'

const features = [
  ['guide','lab.guide','lab.guideDetail'],
  ['continuity','lab.continuity','lab.continuityDetail'],
  ['parse','lab.parse','lab.parseDetail'],
  ['audit','lab.audit','lab.auditDetail'],
] as const
const presets = [
  ['A','0000','lab.A'],['B','1000','lab.B'],['C','1100','lab.C'],['D','1110','lab.D'],['E','1101','lab.E'],
  ['F','delivery','lab.F'],
] as const satisfies readonly (readonly [AthenaLabUpdate['key'],string,AthenaKey])[]

export function LabPage({t, store}: { t: (key: AthenaKey) => string; store: LabStore }) {
  const id = useId()
  const { value, saving, error } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const signature=value?.delivery ? 'delivery' : value ? features.map(([k])=>Number(value[k])).join('') : ''
  const group=presets.find(([,bits])=>bits===signature)?.[0]
  useEffect(() => {
    const refresh = () => { void store.load() }
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [store])
  return (
    <section className={ui.page} aria-labelledby={id}>
      <header className={ui.heading}>
        <div>
          <h1 id={id}>{t('lab.title')}</h1>
          <p>{t('lab.subtitle')}</p>
        </div>
      </header>
      {error && <div className={css.error} role="alert">
        {t(error === 'read' ? 'lab.readError' : 'lab.writeError')}
        <button className={ui.subtle} type="button" onClick={() => void store.load()}>{t('lab.retry')}</button>
      </div>}
      {!value && !error && <p role="status">{t('lab.loading')}</p>}
      {value && <>
        <div className={css.compare} aria-busy={!!saving}>
          <header>
            <h2>{t('lab.presets')}{value.compare && <> · {group ?? t('lab.custom')}</>}</h2>
            <button type="button" role="switch" className={css.pin} aria-checked={value.compare}
              disabled={!!saving} onClick={()=>void store.change('compare')}>
              {t('lab.compare')} <span className={css.switch} aria-hidden="true" />
            </button>
          </header>
          <p>{t('lab.compareDetail')}</p>
          {value.compare && <>
          <div className={css.groups} role="group" aria-label={t('lab.presets')}>
            {presets.map(([key,bits,label])=><button key={key} type="button" aria-label={key+' '+t(label)} aria-pressed={signature===bits}
              disabled={!!saving} onClick={()=>void store.change(key)}>
              <strong>{key}</strong><span>{t(label)}</span>
            </button>)}
          </div>
            {value.delivery && <p className={css.delivery}>{t('lab.deliveryDetail')}</p>}
            <p>{t('lab.compareHint')}</p>
            <button type="button" role="switch" className={css.pin} aria-checked={!!value.personalize}
              disabled={!!saving} onClick={()=>void store.change('personalize')}>
              {t('lab.personalize')} <span className={css.switch} aria-hidden="true" />
            </button>
            <p>{t('lab.personalizeHint')}</p>
          </>}
        </div>
        {value.compare && !value.delivery && <div className={css.list} aria-busy={!!saving}>
          {features.map(([key,label,detail]) => (
            <button type="button" key={key} className={css.row} role="switch" aria-checked={value[key]}
              aria-labelledby={id+key} aria-describedby={id+key+'-detail'} aria-disabled={!!saving}
              onClick={() => { if (!saving) void store.change(key) }}>
              <span className={css.copy}>
                <span className={css.label} id={id+key}>{t(label)}</span>
                <span id={id+key+'-detail'}>{t(detail)}
                  {(key==='parse' || key==='audit') && <span className={css.cost}>{t('lab.extra')}</span>}
                </span>
              </span>
              <span className={css.switch} aria-hidden="true" />
            </button>
          ))}
        </div>}
        <p className={css.note} role="status">{t(saving ? 'lab.saving' : 'lab.note')}</p>
      </>}
    </section>
  )
}
