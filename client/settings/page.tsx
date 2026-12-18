/** Preferences, assistant capabilities and local connections share a single workspace. */

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { AthenaKey } from '../locales.ts'
import type { LibraryState, LibraryStore } from '../state/library.ts'
import type { SharedConversation } from '../state/shared-conversation.ts'
import type { AssistantState, AssistantStore } from '../state/assistants.ts'
import type { ModelConnectionsStore } from '../state/model-connections.ts'
import type { LabStore } from '../state/lab.ts'
import { LabPage } from './lab-page.tsx'
import { ModelConnectionsPage } from './model-connections-page.tsx'
import { SkillsPage } from './skills-page.tsx'
import { ToolsPage } from './tools-page.tsx'
import { HelpersPage } from './helpers-page.tsx'
import { WorkingDirectoryPage } from './working-directory-page.tsx'
import css from './settings-page.module.css'

type Section = 'assistants' | 'skills' | 'tools' | 'models' | 'workingDirectory' | 'memory' | 'lab'
const sections = [
  ['assistants','settings.assistants','M8 18h8M5 15v-4a7 7 0 1 1 14 0v4M5 10H3v6h3m13-6h2v6h-3M10 21h4'],
  ['skills','capabilities.skills','M12 6C8 3 5 3 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-3-1-6-1-10 2v14'],
  ['tools','capabilities.tools','M14 6a5 5 0 0 0-1 6L4 20a2 2 0 0 1-2-3l9-8M14 6l3 3 4-4a6 6 0 0 1-6 9l-2-2'],
  ['memory','nav.memory','M5 4h14v17l-7-4-7 4zM9 8h6M9 12h4'],
  ['lab','lab.title','M9 3h6M10 3v6l-6 10a1.4 1.4 0 0 0 1.2 2h13.6a1.4 1.4 0 0 0 1.2-2L14 9V3M8 13c3-2 5 2 8 0'],
  ['models','settings.models','M9 15l6-6M7 12l-2 2a4 4 0 0 0 6 6l3-3M17 12l2-2a4 4 0 0 0-6-6l-3 3'],
  ['workingDirectory','settings.workingDirectory','M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18'],
] as const

interface Props {
  readonly lab?: LabStore | undefined
  readonly memoryPage?: ReactNode
  readonly onMemory?: () => void
  readonly t: (key: AthenaKey) => string
  readonly conversation: SharedConversation
  readonly modelConnections: ModelConnectionsStore
  readonly request?: number
  readonly initialSection?: Section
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
  t, conversation, modelConnections, lab, initialSection, selectedProvider, request, assistantStore, assistantState,
  libraryStore, libraryState, pickDirectory, onMemory, memoryPage,
}: Props) {
  const [section, setSection] = useState<Section>(initialSection ?? 'assistants')
  const modelState = useSyncExternalStore(modelConnections.subscribe, modelConnections.getSnapshot)
  const models = modelState.catalog
  useEffect(() => { if (initialSection !== undefined) setSection(initialSection) }, [initialSection, selectedProvider, request])

  useEffect(() => {
    if (section === 'memory') onMemory?.()
    if (section === 'skills') void assistantStore.loadSkills()
    if (section === 'tools') { void assistantStore.loadTools(); void assistantStore.loadToolSources() }
  }, [section, assistantState.sessionId, assistantStore, onMemory])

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
    <div className={css.frame}>
    <div className={css.page}>
      <nav className={css.tabs} aria-label={t('settings.title')}>
        {sections.map(([id,key,path]) => (id==='memory' && !memoryPage && !onMemory) || (id==='lab' && !lab) ? null :
          <div key={id}>
            {(id==='assistants'||id==='memory'||id==='models') && <small>{t(id==='assistants'?'prefs.abilities':id==='memory'?'prefs.personal':'prefs.local')}</small>}
            <button type="button" aria-current={section===id?'page':undefined}
              onClick={()=>id==='memory'&&!memoryPage?onMemory?.():setSection(id)}>
              <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>
              {t(key)}
            </button>
          </div>)}
      </nav>
      {section==='lab' && lab && <div className={css.content}><LabPage t={t} store={lab}/></div>}
      {section==='memory'&&<div className={css.content}>{memoryPage}</div>}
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
            loading={libraryState.loading && !libraryState.roots.length}
            root={libraryState.roots.find(root => root.kind === 'managed')}
            relocation={libraryState.relocation}
            onPick={pick}
            onRelocate={(path) => { void libraryStore.relocateManagedRoot(path) }}
          />
        ) : null}
      </div>
    </div>
    </div>
  )
}
