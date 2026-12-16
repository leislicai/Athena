/** Manage Host-backed assistant templates, immutable versions, and defaults. */

import { useEffect, useState } from 'react'
import type { ModelCatalog, ModelSelection } from '@athena/platform/api-session-controller/types'
import type {
  AthenaAssistantCategory,
  AthenaAssistantConfig,
  AthenaAssistantMethodStep,
  AthenaAssistantVersion,
} from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { AssistantState, AssistantStore } from '../state/assistants.ts'
import { toolLabel } from './capability-labels.ts'
import { CatalogCard } from './catalog-card.tsx'
import ui from '../theme/page.module.css'
import css from './helpers-page.module.css'

interface Props {
  readonly t: (key: AthenaKey) => string
  readonly store: AssistantStore
  readonly state: AssistantState
  readonly models: ModelCatalog | null
}

const CATEGORIES: readonly AthenaAssistantCategory[] = ['general', 'customer-visit', 'requirements-analysis', 'prototype-design', 'code-development']

/** Fields for a new config before it receives a Host identity. */
function emptyConfig(category: AthenaAssistantCategory, _t: (key: AthenaKey) => string): AthenaAssistantConfig {
  const methodSteps: readonly AthenaAssistantMethodStep[] = []
  return {
    category,
    name: '',
    description: '',
    role: '',
    instructions: '',
    methodSteps,
    inputRequirements: [],
    deliverableRequirements: [],
    skillNames: [],
    toolProfileKey: 'custom',
    toolNames: [],
  }
}

function modelKey(selection: ModelSelection | undefined): string {
  return selection === undefined ? '' : JSON.stringify([selection.provider, selection.model, selection.reasoningEffort ?? ''])
}

function modelValue(value: string, catalog: ModelCatalog | null): ModelSelection | undefined {
  if (value === '' || catalog === null) return undefined
  for (const group of catalog.groups) {
    for (const model of group.models) {
      for (const reasoning of model.reasoning?.efforts ?? [undefined]) {
        const selection: ModelSelection = {
          provider: group.id,
          model: model.id,
          ...(reasoning === undefined ? {} : { reasoningEffort: reasoning.id }),
        }
        if (modelKey(selection) === value) return selection
      }
    }
  }
  return undefined
}

function configFrom(version: AthenaAssistantVersion): AthenaAssistantConfig {
  return {
    category: version.category,
    name: version.name,
    description: version.description,
    role: version.role,
    instructions: version.instructions,
    methodSteps: version.methodSteps,
    inputRequirements: version.inputRequirements,
    deliverableRequirements: version.deliverableRequirements,
    skillNames: version.skillNames,
    ...(version.modelSelection === undefined ? {} : { modelSelection: version.modelSelection }),
    toolProfileKey: version.toolProfileKey,
    ...(version.toolNames === undefined ? {} : { toolNames: version.toolNames }),
  }
}

/** Render the helper catalogue and one editable/read-only version. */
export function HelpersPage({ t, store, state, models }: Props) {
  const [origin, setOrigin] = useState<'default' | 'personal'>('default')
  const listedAssistants = state.assistants.filter(item => (item.origin ?? 'personal') === origin)
  const [toolQuery, setToolQuery] = useState('')
  const [skillQuery, setSkillQuery] = useState('')
  const [toolPage, setToolPage] = useState(0)
  const [skillPage, setSkillPage] = useState(0)
  const [editing, setEditing] = useState(false)
  const [tab, setTab] = useState<'basics' | 'skills' | 'tools' | 'versions'>('basics')
  const [selectedAssistantId, setSelectedAssistantId] = useState<string | null>(null)
  const [viewedVersionId, setViewedVersionId] = useState<string | null>(null)
  const [newConfig, setNewConfig] = useState<AthenaAssistantConfig | null>(null)
  const [config, setConfig] = useState<AthenaAssistantConfig | null>(null)

  useEffect(() => {
    if (state.options === null && !state.loading && state.error === null) void store.load(state.sessionId)
  }, [state.loading, state.options, state.sessionId, state.error, store])

  useEffect(() => {
    const first = listedAssistants[0]
    if (newConfig === null && !listedAssistants.some(item => item.assistantId === selectedAssistantId) && first !== undefined) {
      setSelectedAssistantId(first.assistantId)
      void store.loadDetail(first.assistantId)
    }
  }, [newConfig, selectedAssistantId, listedAssistants, store])

  useEffect(() => {
    if (newConfig === null && state.detail !== null && state.detail.assistant.assistantId === selectedAssistantId) {
      setViewedVersionId(state.detail.head.versionId)
      setConfig(configFrom(state.detail.head))
    }
  }, [newConfig, selectedAssistantId, state.detail])

  const detail = state.detail?.assistant.assistantId === selectedAssistantId ? state.detail : null
  const viewed = detail?.versions.find(version => version.versionId === viewedVersionId) ?? detail?.head ?? null
  const editingHead = detail !== null && (viewedVersionId === null || viewedVersionId === detail.head.versionId)
  const editingNew = newConfig !== null
  const form = editingNew ? newConfig : config
  const options = state.options
  const selectedTools = form?.toolNames
    ?? options?.toolProfiles.find(profile => profile.key === form?.toolProfileKey)?.toolNames ?? []
  const workTools = options?.tools?.filter(tool => !tool.system) ?? []
  const matchingTools = workTools.filter(tool => `${(tool.displayName ?? toolLabel(t, tool.name))} ${tool.name}`.toLowerCase().includes(toolQuery.toLowerCase()))
  const matchingSkills = (options?.skills ?? []).filter(skill => `${skill.displayName ?? skill.name} ${skill.description}`.toLowerCase().includes(skillQuery.toLowerCase()))
  const toolPages = Math.max(1, Math.ceil(matchingTools.length / 4))
  const skillPages = Math.max(1, Math.ceil(matchingSkills.length / 4))
  const activeToolPage = Math.min(toolPage, toolPages - 1)
  const activeSkillPage = Math.min(skillPage, skillPages - 1)

  const update = (patch: Partial<AthenaAssistantConfig>): void => {
    if (form === null) return
    const next = { ...form, ...patch }
    if (editingNew) setNewConfig(next)
    setConfig(next)
  }
  const updateModel = (value: string): void => {
    const selection = modelValue(value, models)
    if (selection !== undefined) update({ modelSelection: selection })
    else if (form !== null) {
      const { modelSelection: _modelSelection, ...next } = form
      if (editingNew) setNewConfig(next)
      setConfig(next)
    }
  }
  const selectAssistant = (assistantId: string): void => {
    setSelectedAssistantId(assistantId)
    setViewedVersionId(null)
    setNewConfig(null)
    setConfig(null)
    void store.loadDetail(assistantId)
  }
  const copyAssistant = async (assistantId: string): Promise<void> => {
    await store.loadDetail(assistantId)
    const source = store.getSnapshot().detail
    if (source?.assistant.assistantId !== assistantId) return
    if (!await store.clone(source, source.head.versionId)) return
    const created = store.getSnapshot().detail
    if (created === null) return
    setOrigin('personal')
    setSelectedAssistantId(created.assistant.assistantId)
    setConfig(configFrom(created.head))
    setViewedVersionId(created.head.versionId)
    setEditing(true)
    setTab('basics')
  }
  const beginCreate = (): void => {
    setOrigin('personal')
    setEditing(true); setTab('basics')
    setSelectedAssistantId(null)
    setViewedVersionId(null)
    setConfig(null)
    setNewConfig(emptyConfig('general', t))
  }
  const save = (): void => {
    if (form === null) return
    const explicit = { ...form, skillNames: form.skillNames.filter(name => options?.skills.some(skill => skill.name === name)), toolProfileKey: 'custom', toolNames: [...selectedTools] }
    if (editingNew) {
      void store.create(explicit).then((saved) => {
        if (saved) {
          setEditing(false)
          setNewConfig(null)
          setSelectedAssistantId(store.getSnapshot().detail?.assistant.assistantId ?? null)
        }
      })
    } else if (detail !== null) {
      void store.save(detail, explicit).then((saved) => {
        if (saved) { setEditing(false); setViewedVersionId(store.getSnapshot().detail?.head.versionId ?? null) }
      })
    }
  }
  const versionIsDefault = (version: AthenaAssistantVersion): boolean => options?.defaults.some(item =>
    item.category === version.category && item.assistantId === version.assistantId && item.versionId === version.versionId,
  ) ?? false
  const setDefault = (version: AthenaAssistantVersion): void => {
    void store.setDefault(version.category, version.assistantId, version.versionId)
  }


  return (
    <section className={`${ui.page} ${ui.wide}`}>
      <header className={ui.heading}>
        <div>
          <h1>{t('assistant.title')}</h1>
          <p className={css.muted}>{t('assistant.subtitle')}</p>
        </div>
        <button type="button" className={ui.primary} disabled={state.busy || state.loading} onClick={beginCreate}>{t('assistant.new')}</button>
      </header>
      {state.error !== null ? <p className={ui.error} role="alert">{t(state.error === 'load' ? 'assistant.loadError' : 'assistant.actionError')} <button type="button" className={ui.subtle} disabled={state.loading} onClick={() => { void store.load(state.sessionId) }}>{t('capabilities.retry')}</button></p> : null}
      {state.notice !== null ? <p className={css.notice} role="status">{t(`assistant.notice.${state.notice}`)}</p> : null}
      <div className={`${ui.split} ${ui.catalog}`}>
        <aside className={ui.index} aria-label={t('assistant.list')}>
          <h2>{t('assistant.list')}</h2>
          <nav className={ui.tabs}>{(['default', 'personal'] as const).map(value => <button type="button" key={value} aria-pressed={origin === value} onClick={() => { setOrigin(value); setSelectedAssistantId(null); setNewConfig(null); setConfig(null); setEditing(false) }}>{value === 'default' ? '默认' : '个人'}</button>)}</nav>
          {state.loading && listedAssistants.length === 0 ? <p className={css.muted}>{t('assistant.loading')}</p> : null}
          {!state.loading && listedAssistants.length === 0 ? <p className={css.muted}>{origin === 'personal' ? '还没有个人助手，可以新建或从默认助手复制。' : '还没有默认助手配置。'}</p> : null}
          <ul className={css.list}>
            {listedAssistants.map(item => (
              <li key={item.assistantId}>
                <CatalogCard t={t} title={item.name} selected={selectedAssistantId === item.assistantId} busy={state.busy}
                  onSelect={() => { setEditing(false); setTab('basics'); selectAssistant(item.assistantId) }}
                  onEdit={item.origin === 'default' ? undefined : () => { setEditing(true); setTab('basics'); selectAssistant(item.assistantId) }}
                  onCopy={() => { void copyAssistant(item.assistantId) }}
                  onDelete={item.origin === 'default' ? undefined : async () => {
                    const done = await store.deleteAssistant(item)
                    if (done && selectedAssistantId === item.assistantId) { setSelectedAssistantId(null); setConfig(null); setViewedVersionId(null); setNewConfig(null); setEditing(false) }
                    return done
                  }}>
                  <span className={css.listMeta}>{t(`assistant.category.${item.category}`)} · v{item.headVersion}</span>
                  <span className={item.state === 'active' ? css.stateActive : css.stateDisabled}>{t(`assistant.state.${item.state}`)}</span>
                </CatalogCard>
              </li>
            ))}
          </ul>
        </aside>
        <div className={`${ui.detail} ${css.detail}`}>
          {form === null || (!editingNew && detail === null) ? (
            <p className={css.muted}>{t(state.loading ? 'assistant.loading' : 'assistant.selectHint')}</p>
          ) : (
            <>
              {editingNew ? <h2>{t('assistant.new')}</h2> : (
                <div className={ui.row}>
                  <h2>{viewed?.name ?? detail?.assistant.name ?? ''}</h2>
                  <span className={css.version}>{viewed === null ? '' : `${t('assistant.version')} v${viewed.version}`}</span>
                </div>
              )}
              <nav className={ui.tabs}>
                {(['basics', 'skills', 'tools', 'versions'] as const).map(key => <button key={key} type="button"
                  aria-pressed={tab === key} disabled={editingNew && key === 'versions'} onClick={() => setTab(key)}>
                  {t(key === 'basics' ? 'catalog.basics' : key === 'versions' ? 'catalog.versions'
                    : key === 'skills' ? 'capabilities.skills' : 'capabilities.tools')}</button>)}
              </nav>
              {!editingNew && detail !== null && tab === 'versions' ? (
                <div className={css.history}>
                  <label>{t('assistant.history')}
                    <select value={viewedVersionId ?? detail.head.versionId} onChange={(event) => { setViewedVersionId(event.target.value); setConfig(configFrom(detail.versions.find(version => version.versionId === event.target.value) ?? detail.head)) }}>
                      {detail.versions.map(version => <option key={version.versionId} value={version.versionId}>{t('assistant.version')} v{version.version}</option>)}
                    </select>
                  </label>
                  <button type="button" className={ui.subtle} disabled={state.busy || viewed === null} onClick={() => {
                    if (viewed === null) return
                    void store.clone(detail, viewed.versionId).then((cloned) => {
                      if (!cloned) return
                      const created = store.getSnapshot().detail
                      if (created === null) return
                      setOrigin('personal'); setEditing(true); setTab('basics')
                      setSelectedAssistantId(created.assistant.assistantId)
                      setViewedVersionId(created.head.versionId)
                      setConfig(configFrom(created.head))
                    })
                  }}>{t('assistant.clone')}</button>
                  {viewed === null ? null : <button type="button" className={ui.subtle} disabled={state.busy || versionIsDefault(viewed) || detail.assistant.state !== 'active'} onClick={() => setDefault(viewed)}>{versionIsDefault(viewed) ? t('assistant.default') : t('assistant.setDefault')}</button>}
                </div>
              ) : null}
              {editingNew && tab === 'basics' ? <label className={css.field}>{t('assistant.category')}
                <select value={form.category} onChange={event => update({ ...emptyConfig(event.target.value as AthenaAssistantCategory, t), name: form.name, description: form.description, role: form.role, instructions: form.instructions })}>
                  {CATEGORIES.map(category => <option key={category} value={category}>{t(`assistant.category.${category}`)}</option>)}
                </select>
              </label> : null}
              {!editingHead && !editingNew ? <p className={css.muted}>{t('assistant.historyReadOnly')}</p> : null}
              <fieldset disabled={state.busy} className={css.form}>
                <div className={css.basics} hidden={tab !== 'basics'}>
                <label className={css.field}>{t('assistant.name')}<input readOnly={!editing} value={form.name} onChange={event => update({ name: event.target.value })} /></label>
                <label className={css.field}>{t('assistant.description')}<textarea rows={2} readOnly={!editing} value={form.description} onChange={event => update({ description: event.target.value })} /></label>
                <label className={css.field}>{t('assistant.role')}<textarea rows={2} readOnly={!editing} value={form.role} onChange={event => update({ role: event.target.value })} /></label>
                <label className={css.field}>{t('assistant.instructions')}<textarea rows={4} readOnly={!editing} value={form.instructions} onChange={event => update({ instructions: event.target.value })} /></label>
                <label className={css.field}>{t('assistant.model')}
                  <select disabled={!editing} value={modelKey(form.modelSelection)} onChange={event => updateModel(event.target.value)}>
                    <option value="">{t('assistant.modelDefault')}</option>
                    {models?.groups.flatMap(group => group.models.flatMap((model) => {
                      const efforts = model.reasoning?.efforts ?? []
                      return efforts.length === 0
                        ? [<option key={`${group.id}:${model.id}`} value={modelKey({ provider: group.id, model: model.id })}>{group.name} · {model.name}</option>]
                        : efforts.map(effort => <option key={`${group.id}:${model.id}:${effort.id}`} value={modelKey({ provider: group.id, model: model.id, reasoningEffort: effort.id })}>{group.name} · {model.name} · {effort.name}</option>)
                    }))}
                  </select>
                </label>
                </div>
                <fieldset className={css.skillFieldset} hidden={tab !== 'tools'}>
                  <legend>{t('capabilities.toolSelection')}</legend>
                  <p className={css.muted}>{t('capabilities.toolSelectionHint')}</p>
                  <div className={ui.actions}>
                    <button type="button" className={ui.subtle} disabled={!editing} onClick={() => update({ toolProfileKey: 'custom',
                      toolNames: workTools.filter(tool => tool.enabled).map(tool => tool.name) })}>{t('capabilities.selectAll')}</button>
                    <button type="button" className={ui.subtle} disabled={!editing} onClick={() => update({ toolProfileKey: 'custom', toolNames: [] })}>
                      {t('capabilities.clear')}</button>
                  </div>
                  <input type="search" aria-label={t('capabilities.searchTools')} placeholder={t('capabilities.searchTools')}
                    value={toolQuery} onChange={event => { setToolQuery(event.target.value); setToolPage(0) }} />
                  <div className={css.checkList}>
                  {matchingTools.slice(activeToolPage * 4, activeToolPage * 4 + 4).map(tool => <label key={tool.name} className={css.checkRow}>
                    <input type="checkbox" checked={selectedTools.includes(tool.name)}
                      disabled={!editing || !editingHead && !editingNew || !tool.enabled && !selectedTools.includes(tool.name)} onChange={event => update({
                        toolProfileKey: 'custom', toolNames: event.target.checked ? [...selectedTools, tool.name]
                          : selectedTools.filter(name => name !== tool.name),
                      })} />
                    <span><strong>{(tool.displayName ?? toolLabel(t, tool.name))}</strong><small>{tool.name}
                      {tool.enabled ? '' : ` · ${t('capabilities.disabled')}`}</small></span>
                  </label>)}
                  {selectedTools.filter(name => !workTools.some(tool => tool.name === name)).map(name =>
                    <label key={name} className={css.checkRow}><input type="checkbox" checked disabled={!editing} onChange={() => update({
                      toolNames: selectedTools.filter(item => item !== name), toolProfileKey: 'custom',
                    })} /><span>{toolLabel(t, name)}<small>{t('capabilities.missingTool')}</small></span></label>)}
                  </div>
                  <div className={css.pagination}>
                    <button type="button" disabled={activeToolPage === 0} onClick={() => setToolPage(activeToolPage - 1)}>{t('catalog.previous')}</button>
                    <span>{activeToolPage + 1} / {toolPages}</span>
                    <button type="button" disabled={activeToolPage + 1 >= toolPages} onClick={() => setToolPage(activeToolPage + 1)}>{t('catalog.next')}</button>
                  </div>
                </fieldset>
                <fieldset className={css.skillFieldset} hidden={tab !== 'skills'}>
                  <legend>{t('assistant.skills')}</legend>
                  <p className={css.muted}>{t('capabilities.skillSelectionHint')}</p>
                  <input type="search" aria-label={t('capabilities.searchSkills')} placeholder={t('capabilities.searchSkills')}
                    value={skillQuery} onChange={event => { setSkillQuery(event.target.value); setSkillPage(0) }} />
                  <div className={css.checkList}>
                  {matchingSkills.slice(activeSkillPage * 4, activeSkillPage * 4 + 4).map(skill => (
                    <label key={skill.name} className={css.checkRow}>
                      <input type="checkbox" disabled={!editing || !editingHead && !editingNew || !skill.modelInvocable && !form.skillNames.includes(skill.name)}
                        checked={form.skillNames.includes(skill.name)} onChange={event => update({ skillNames: event.target.checked ? [...form.skillNames, skill.name] : form.skillNames.filter(name => name !== skill.name) })} />
                      <span><strong>{skill.displayName ?? skill.name}</strong><small>{skill.description}{skill.modelInvocable ? '' : ` · ${t('capabilities.disabled')}`}</small></span>
                    </label>
                  ))}
                  </div>
                  <div className={css.pagination}>
                    <button type="button" disabled={activeSkillPage === 0} onClick={() => setSkillPage(activeSkillPage - 1)}>{t('catalog.previous')}</button>
                    <span>{activeSkillPage + 1} / {skillPages}</span>
                    <button type="button" disabled={activeSkillPage + 1 >= skillPages} onClick={() => setSkillPage(activeSkillPage + 1)}>{t('catalog.next')}</button>
                  </div>
                  {(options?.skills.length ?? 0) === 0 ? <p className={css.muted}>{t('assistant.noSkills')}</p> : null}
                </fieldset>

              </fieldset>
              <div className={ui.actions}>
                {editing && !editingNew ? <button type="button" className={ui.subtle} onClick={() => { setEditing(false); if (detail !== null) setConfig(configFrom(detail.head)) }}>{t('catalog.cancel')}</button> : null}
                {editingNew ? null : detail === null ? null : <button type="button" className={ui.subtle} disabled={state.busy} onClick={() => { void store.setState(detail.assistant, detail.assistant.state === 'active' ? 'disabled' : 'active') }}>{t(detail.assistant.state === 'active' ? 'assistant.disable' : 'assistant.enable')}</button>}
                {!editing ? null : <button type="button" className={ui.primary} disabled={state.busy || form.name.trim() === '' || (!editingHead && !editingNew)} onClick={save}>{t('assistant.saveVersion')}</button>}
              </div>
              {viewed?.skillSnapshots.length ? <p hidden={tab !== 'versions'} className={css.muted}>{t('assistant.pinnedSkills')}: {viewed.skillSnapshots.map(item => `${item.name} · ${item.contentSha256.slice(0, 12)}`).join(' · ')}</p> : null}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
