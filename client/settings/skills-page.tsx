/** Manage instruction-only personal skills and inspect installed DSH skills. */
import { useEffect, useRef, useState } from 'react'
import type { AthenaSkillDetail, AthenaSkillSaveRequest } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { AssistantState, AssistantStore } from '../state/assistants.ts'
import { skillGuide } from './capability-labels.ts'
import { SettingsPane } from './panes.tsx'
import { CatalogCard } from './catalog-card.tsx'
import ui from '../theme/page.module.css'
import css from './capabilities-page.module.css'

/** @param props - skill directory and operations. @returns skill management workspace. */
export function SkillsPage({ t, store, state }: {
  readonly t: (key: AthenaKey) => string
  readonly store: AssistantStore
  readonly state: AssistantState
}) {
  const [origin, setOrigin] = useState<'default' | 'personal'>('default')
  const [editing, setEditing] = useState(false)
  const [tab, setTab] = useState<'instructions' | 'versions'>('instructions')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [detail, setDetail] = useState<AthenaSkillDetail | null>(null)
  const [draft, setDraft] = useState<AthenaSkillSaveRequest | null>(null)
  const [notice, setNotice] = useState<AthenaKey | null>(null)
  const [viewedVersion, setViewedVersion] = useState<number | undefined>()
  const [loading, setLoading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const skills = (state.capabilities?.skills ?? []).map(skill => {
    const guide = skill.source === 'personal' ? undefined : skillGuide(t, skill.skillId)
    return { ...skill, guide, originalName: skill.name, name: guide?.[0] ?? skill.name, description: guide?.[1] ?? skill.description }
  })
  const sourceSkills = skills.filter(skill => (origin === 'personal') === (skill.source === 'personal'))
  const matches = sourceSkills.filter(skill => `${skill.name} ${skill.description} ${skill.skillId} ${skill.originalName}`.toLowerCase().includes(search.toLowerCase()))
  const incomplete = state.skillsError === 'refresh' || (state.skillsError === 'installed' && origin === 'default')
  const current = skills.find(skill => skill.skillId === selected)

  useEffect(() => {
    if (!creating && !editing && !matches.some(skill => skill.skillId === selected)) setSelected(matches[0]?.skillId ?? null)
  }, [creating, editing, selected, matches])
  useEffect(() => {
    if (selected === null || creating) {
      setLoading(false)
      if (!creating) { setDetail(null); setDraft(null) }
      return
    }
    let active = true
    setLoading(true); setDetail(null); setDraft(null)
    void store.readSkill(selected).then(value => {
      if (!active) return
      setDetail(value)
      setViewedVersion(value?.skill.version)
      if (value !== null) setDraft({ skillId: value.skill.skillId, ...value.skill.version === undefined ? {} : { expectedVersion: value.skill.version },
        name: value.skill.name, description: value.skill.description, content: value.content })
      setLoading(false)
    })
    return () => { active = false }
  }, [creating, selected, store])

  const create = (): void => {
    setSearch(''); setOrigin('personal'); setSelected(null); setCreating(true); setEditing(true); setTab('instructions'); setDetail(null); setNotice(null)
    setDraft({ name: '', description: '', content: t('capabilities.template') })
  }
  const copy = (): void => {
    if (detail === null) return
    setSearch(''); setOrigin('personal'); setCreating(true); setEditing(true); setTab('instructions'); setSelected(null); setDetail(null); setNotice(null)
    setDraft({ name: `${current?.name ?? detail.skill.name} ${t('capabilities.copySuffix')}`,
      description: current?.description ?? detail.skill.description, content: detail.content })
  }
  const copySkill = async (skillId: string): Promise<void> => {
    const value = await store.readSkill(skillId)
    if (value === null) return
    setSearch(''); setOrigin('personal')
    setCreating(true)
    setEditing(true)
    setTab('instructions')
    setSelected(null)
    setDetail(null)
    setNotice(null)
    const source = skills.find(skill => skill.skillId === skillId)
    setDraft({ name: `${source?.name ?? value.skill.name} ${t('capabilities.copySuffix')}`, description: source?.description ?? value.skill.description, content: value.content })
  }
  const save = async (): Promise<void> => {
    if (draft === null) return
    if ([draft.name, draft.description, draft.content].some(value => value.trim() === '')) {
      setNotice('capabilities.required'); return
    }
    const result = await store.saveSkill(draft)
    if (result === null) return
    setSearch(''); setCreating(false); setEditing(false); setSelected(result.skill.skillId); setDetail(result); setViewedVersion(result.skill.version)
    setDraft({ skillId: result.skill.skillId, ...result.skill.version === undefined ? {} : { expectedVersion: result.skill.version },
      name: result.skill.name, description: result.skill.description, content: result.content })
    setNotice('capabilities.saved')
  }
  const editable = creating || editing
  return <section className={`${ui.page} ${ui.wide}`}>
    <header className={ui.heading}><div><h1>{t('capabilities.skills')}</h1><p>{t('prefs.skillsHint')}</p></div>
      <div className={ui.actions}><button type="button" className={ui.primary} disabled={state.busy || creating} onClick={create}>{t('capabilities.newSkill')}</button>
        <button type="button" disabled={state.busy} onClick={() => fileInput.current?.click()}>{t('capabilities.importSkill')}</button>
        <input hidden ref={fileInput} type="file" accept=".md,.txt,text/plain,text/markdown" onChange={event => {
          const file = event.target.files?.[0]
          if (file === undefined) return
          void file.text().then(content => {
            create()
            const name = file.name.replace(/\.(md|txt)$/i, '')
            setDraft({ name, description: name, content })
          }).catch(() => setNotice('capabilities.error'))
          event.target.value = ''
        }} /></div></header>
    {state.error === 'action' && <p className={ui.error} role="alert">{t('capabilities.actionError')}</p>}
    {incomplete && (
      <p className={sourceSkills.length ? css.partial : ui.error} role={sourceSkills.length ? 'status' : 'alert'}>
        {t(state.skillsError === 'installed' ? 'capabilities.installedPartial' : sourceSkills.length ? 'capabilities.skillsPartial' : 'capabilities.error')}
        {sourceSkills.length > 0 && ' ' + t('capabilities.loadedCount').replace('{count}', String(sourceSkills.length))}
        <button type="button" onClick={() => { void store.loadSkills() }}>{t('capabilities.retry')}</button>
      </p>
    )}
    <div className={ui.catalog}>
      <SettingsPane t={t} title={t('settings.skillList')} count={matches.length}>
        <nav className={ui.tabs}><button type="button" aria-pressed={origin === 'default'} onClick={() => { setOrigin('default'); setCreating(false); setEditing(false); setTab('instructions'); setNotice(null); if (creating) setDraft(null) }}>{t('prefs.builtin')}</button><button type="button" aria-pressed={origin === 'personal'} onClick={() => { setOrigin('personal'); setCreating(false); setEditing(false); setTab('instructions'); setNotice(null); if (creating) setDraft(null) }}>{t('prefs.mine')}</button></nav>
        <input type="search" aria-label={t('capabilities.searchSkills')} placeholder={t('capabilities.searchSkills')}
        value={search} onChange={event => setSearch(event.target.value)} />
        {matches.length === 0 && (!incomplete || sourceSkills.length > 0 || search !== '') ? <p>{state.skillsLoading ? t('capabilities.loading')
          : incomplete ? t(search ? 'capabilities.partialMatches' : 'capabilities.partialEmpty')
          : search ? '没有找到匹配的技能。' : origin === 'personal' ? '还没有个人技能，可以新建或从内置技能复制。' : '还没有内置技能。'}</p> : null}
        {matches.map(skill => <CatalogCard key={skill.skillId} t={t} title={skill.name}
          selected={selected === skill.skillId} busy={state.busy}
          onSelect={() => {
            setCreating(false); setEditing(false); setTab('instructions'); setNotice(null); setSelected(skill.skillId)
            if (detail?.skill.skillId === skill.skillId) setDraft({ skillId: skill.skillId,
              ...detail.skill.version === undefined ? {} : { expectedVersion: detail.skill.version },
              name: detail.skill.name, description: detail.skill.description, content: detail.content })
          }}
          onEdit={skill.source === 'personal' ? () => { setCreating(false); setEditing(true); setTab('instructions'); setNotice(null); setSelected(skill.skillId) } : undefined}
          onCopy={() => { void copySkill(skill.skillId) }}
          onDelete={skill.source === 'personal' ? async () => {
            const done = await store.deleteSkill(skill.skillId)
            if (done && selected === skill.skillId) { setSelected(null); setDetail(null); setDraft(null); setEditing(false) }
            return done
          } : undefined}>
          <span className={css.excerpt}>{skill.description}</span>
          <small>{t(skill.source === 'personal' ? 'capabilities.personal' : 'capabilities.installed')}
            {skill.provider === undefined ? '' : ` · ${skill.provider}`}
            {skill.version === undefined ? '' : ` · v${skill.version}`} · {t(skill.enabled ? 'capabilities.enabled' : 'capabilities.disabled')}</small>
        </CatalogCard>)}
      </SettingsPane>
      <div className={`${ui.detail} ${css.detail}`}>
        {loading ? <p>{t('capabilities.loading')}</p> : draft === null ? <p>{t('capabilities.chooseSkill')}</p> : <>
          <header className={ui.row}><h2>{creating ? t('capabilities.newSkill') : current?.name ?? detail?.skill.name}</h2>
            {!creating && current !== undefined ? <button type="button" disabled={state.busy}
              onClick={() => { void store.setCapabilityEnabled('skill', current.skillId, !current.enabled) }}>
              {t(current.enabled ? 'capabilities.disable' : 'capabilities.enable')}</button> : null}</header>
          {!editable && current?.source === 'personal' && <nav className={ui.tabs}>
            <button type="button" aria-pressed={tab === 'instructions'} onClick={() => setTab('instructions')}>{t('catalog.instructions')}</button>
            <button type="button" aria-pressed={tab === 'versions'} onClick={() => setTab('versions')}>{t('catalog.versions')}</button>
          </nav>}
          {!editable && tab === 'instructions' ? <article className={css.guide}>
            <p>{current?.description}</p>
            <h3>{t(current?.source === 'personal' ? 'capabilities.content' : 'prefs.instructions')}</h3><p>{current?.guide?.[2] ?? draft.content}</p>
            {current?.guide && <details><summary>{t('prefs.original')}</summary><pre className={css.schemaBody}>{draft.content}</pre></details>}
          </article> : <>
          {editable && !creating && <nav className={ui.tabs}>
            <button type="button" aria-pressed={tab === 'instructions'} onClick={() => setTab('instructions')}>{t('catalog.instructions')}</button>
            <button type="button" aria-pressed={tab === 'versions'} disabled={creating} onClick={() => setTab('versions')}>{t('catalog.versions')}</button>
          </nav>}
          {tab === 'instructions' ? <div className={css.skillForm}>
          <label className={css.field}>{t('capabilities.name')}<input value={draft.name} readOnly={!editable} disabled={state.busy}
            onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
          <label className={css.field}>{t('capabilities.description')}<input value={draft.description}
            readOnly={!editable} disabled={state.busy} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
          <label className={`${css.field} ${css.contentField}`}>{t('capabilities.content')}<textarea value={draft.content}
            readOnly={!editable} disabled={state.busy} onChange={event => setDraft({ ...draft, content: event.target.value })} /></label>
          </div> : <div className={css.versionBody}>
          {!creating && detail !== null && detail.versions.length > 0 ? <label className={css.field}>
            {t('capabilities.history')}<select value={viewedVersion ?? detail.skill.version} onChange={event => {
              setViewedVersion(Number(event.target.value))
              setEditing(true)
              const version = detail.versions.find(item => item.version === Number(event.target.value))
              if (version !== undefined) setDraft({ ...draft, name: version.name,
                description: version.description, content: version.content })
            }}>{detail.versions.map(version => <option key={version.version} value={version.version}>
              v{version.version} · {new Date(version.createdAt).toLocaleString()}</option>)}</select></label> : null}
          <textarea className={css.versionContent} readOnly value={draft.content} aria-label={t('capabilities.content')} />
          </div>}
          </>}
          {notice === null ? null : <p role="status">{t(notice)}</p>}
          <div className={ui.actions}>{editable ? <button type="button" className={ui.primary} disabled={state.busy} onClick={() => { void save() }}>
            {t(state.busy ? 'capabilities.saving' : 'capabilities.save')}</button> : null}
            {editable ? <button type="button" disabled={state.busy} onClick={() => { setEditing(false); setCreating(false); setNotice(null); setTab('instructions'); setViewedVersion(detail?.skill.version); if (creating) setDraft(null); if (detail !== null) setDraft({ skillId: detail.skill.skillId, ...detail.skill.version === undefined ? {} : { expectedVersion: detail.skill.version }, name: detail.skill.name, description: detail.skill.description, content: detail.content }) }}>{t('catalog.cancel')}</button> : null}
            {!editable && current?.source === 'personal' && <button type="button" onClick={() => {setEditing(true); setTab('instructions')}}>{t('catalog.edit')}</button>}
            {!editable ? <button type="button" disabled={state.busy} onClick={copy}>{t('capabilities.copy')}</button> : null}</div>
        </>}
      </div>
    </div>
  </section>
}
