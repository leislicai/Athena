/** Existing Settings route with model, professional-assistant and working directory sections. */

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { AthenaKey } from '../locales.ts'
import type { LibraryState, LibraryStore } from '../state/library.ts'
import type { SharedConversation } from '../state/shared-conversation.ts'
import type { AssistantState, AssistantStore } from '../state/assistants.ts'
import type { ModelConnectionsStore } from '../state/model-connections.ts'
import { ModelConnectionsPage } from './model-connections-page.tsx'
import { SkillsPage } from './skills-page.tsx'
import { ToolsPage } from './tools-page.tsx'
import { HelpersPage } from './helpers-page.tsx'
import { WorkingDirectoryPage } from './working-directory-page.tsx'
import ui from '../theme/page.module.css'
import css from './settings-page.module.css'

interface Props {
  readonly onMemory?: () => void
  readonly t: (key: AthenaKey) => string
  readonly conversation: SharedConversation
  readonly modelConnections: ModelConnectionsStore
  readonly initialSection?: 'assistants' | 'skills' | 'tools' | 'models' | 'workingDirectory'
  readonly selectedProvider?: string | undefined
  readonly assistantStore: AssistantStore
  readonly assistantState: AssistantState
  /** Library store that moves the working directory. */
  readonly libraryStore: LibraryStore
  /** Library roots and the progress of the latest move. */
  readonly libraryState: LibraryState
  /** Open the native folder picker; resolves to the chosen path, or null when cancelled, and rejects when there is no picker. */
  readonly pickDirectory: () => Promise<string | null>
}

/** Keep the settings sections inside the existing single Settings route. */
export function SettingsPage({
  t, conversation, modelConnections, initialSection, selectedProvider, assistantStore, assistantState,
  libraryStore, libraryState, pickDirectory, onMemory,
}: Props) {
  const [section, setSection] = useState<'assistants' | 'skills' | 'tools' | 'models' | 'workingDirectory'>(initialSection ?? 'assistants')
  const modelState = useSyncExternalStore(modelConnections.subscribe, modelConnections.getSnapshot)
  const models = modelState.catalog
  useEffect(() => { if (initialSection !== undefined) setSection(initialSection) }, [initialSection, selectedProvider])

  useEffect(() => {
    if (section === 'skills') void assistantStore.loadSkills()
    if (section === 'tools') { void assistantStore.loadTools(); void assistantStore.loadToolSources() }
  }, [section, assistantState.sessionId, assistantStore])

  // The working directory section reads the managed root, so load the roots once when none are known yet.
  useEffect(() => {
    if (libraryState.roots.length === 0) void libraryStore.start()
  }, [libraryStore, libraryState.roots.length])

  // A settled move result belongs to one visit to the section; it must not come back when the section opens again.
  useEffect(() => {
    if (section !== 'workingDirectory') return
    return () => { libraryStore.dismissRelocation() }
  }, [section, libraryStore])

  // Starting a pick settles the previous attempt, so its message never sits beside the next confirmation.
  const pick = (): Promise<string | null> => {
    libraryStore.dismissRelocation()
    return pickDirectory()
  }

  return (
    <div className={css.page}>
      <nav className={`${ui.tabs} ${css.tabs}`} aria-label={t('settings.title')}>
        <button type="button" aria-current={section === 'assistants' ? 'page' : undefined} onClick={() => setSection('assistants')}>{t('settings.assistants')}</button>
        <button type="button" aria-current={section === 'skills' ? 'page' : undefined} onClick={() => setSection('skills')}>{t('capabilities.skills')}</button>
        <button type="button" aria-current={section === 'tools' ? 'page' : undefined} onClick={() => setSection('tools')}>{t('capabilities.tools')}</button>
        <button type="button" aria-current={section === 'models' ? 'page' : undefined} onClick={() => setSection('models')}>{t('settings.models')}</button>
        <button
          type="button"
          aria-current={section === 'workingDirectory' ? 'page' : undefined}
          onClick={() => { setSection('workingDirectory') }}
        >
          {t('settings.workingDirectory')}
        </button>
        {onMemory === undefined ? null : <button type="button" onClick={onMemory}>{t('nav.memory')}</button>}
      </nav>
      <div className={css.content} hidden={section !== 'assistants'}>
        <HelpersPage t={t} store={assistantStore} state={assistantState} models={models} />
      </div>
      <div className={css.content} hidden={section !== 'skills'}>
        {section === 'skills' ? <SkillsPage t={t} store={assistantStore} state={assistantState} /> : null}
      </div>
      <div className={css.content} hidden={section !== 'tools'}>
        {section === 'tools' ? <ToolsPage t={t} store={assistantStore} state={assistantState} /> : null}
      </div>
      <div className={css.content} hidden={section !== 'models'}>
        {section === 'models' ? <ModelConnectionsPage t={t} store={modelConnections} conversation={conversation}
          selectedProvider={selectedProvider} /> : null}
      </div>
      <div className={css.content} hidden={section !== 'workingDirectory'}>
        {section === 'workingDirectory' ? (
          <WorkingDirectoryPage
            t={t}
            root={libraryState.roots.find(root => root.kind === 'managed')}
            relocation={libraryState.relocation}
            onPick={pick}
            onRelocate={(path) => { void libraryStore.relocateManagedRoot(path) }}
          />
        ) : null}
      </div>
    </div>
  )
}
