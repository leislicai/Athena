// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { zh, en, type AthenaKey } from '../../client/locales.ts'
import { MemoryPage } from '../../client/memory/page.tsx'
import { HelpersPage } from '../../client/settings/helpers-page.tsx'
import { SkillsPage } from '../../client/settings/skills-page.tsx'
import { ToolsPage } from '../../client/settings/tools-page.tsx'
import { describeTool, skillGuide } from '../../client/settings/capability-labels.ts'
import { skillGuides, toolGuides } from '../../client/locales/capability-guides.ts'
import { SettingsPage } from '../../client/settings/page.tsx'
import { LibraryStore } from '../../client/state/library.ts'
import { modelConnectionsFixture } from './model-connections-fixture.ts'
import { QuickBar } from '../../client/shell/quick-bar.tsx'
import { QuickFlyout } from '../../client/shell/quick-flyout.tsx'
import { MemoryStore } from '../../client/state/memory.ts'
import { AssistantStore } from '../../client/state/assistants.ts'

afterEach(cleanup)
const t = (key: AthenaKey) => zh[key]
const tool = { name: 'read', source: 'builtin' as const, enabled: true, system: false, description: 'Read a file', inputSchema: '{}', outputSchema: '{}' }
const skill = { skillId: 'office-xlsx', name: 'office-xlsx', description: 'Process spreadsheets', source: 'installed' as const, enabled: true }
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } })

it('keeps both quick headers focused on work, with no memory or settings shortcuts', () => {
  const models = modelConnectionsFixture()
  const close = vi.fn()
  render(<>
    <QuickFlyout t={t} onClose={close}><span>全部动态</span></QuickFlyout>
    <QuickBar t={t} models={models.store.getSnapshot()} onExpand={vi.fn()} onHide={vi.fn()} onModelSettings={vi.fn()} />
  </>)
  expect(screen.getAllByText(t('brand.name'))).toHaveLength(2)
  expect(screen.queryByRole('button', { name: /^(记忆|设置|记忆与偏好)$/ })).toBeNull()
  expect(screen.getByText('全部动态')).toBeTruthy()
  click(t('work.drawer.close'))
  expect(close).toHaveBeenCalledOnce()
  models.store.dispose()
})

it('uses Chinese instructions only for known capabilities in Chinese', () => {
  for (const id of Object.keys(skillGuides)) {
    expect(skillGuide(t, id)?.every(text => /[\u4e00-\u9fff]/u.test(text))).toBe(true)
    expect(skillGuide(key => en[key], id)).toBeUndefined()
  }
  for (const name of Object.keys(toolGuides)) {
    expect(describeTool(t, name, '')).toMatch(/[\u4e00-\u9fff]/u)
    expect(describeTool(key => en[key], name, 'original')).toBe('original')
  }
  expect(describeTool(t, 'external', 'original')).toBe('original')
})

it('searches by original skill ID and copies the original body with a readable title', async () => {
  const content = 'Use formula caches.'
  const store = new AssistantStore({ skillGet: async () => ({ ok: true, value: { skill, content, versions: [] } }) } as never)
  render(<SkillsPage t={t} store={store} state={{ ...store.getSnapshot(), capabilities: { skills: [skill], tools: [] } }} />)
  await screen.findByText('使用方法')
  change(screen.getByRole('searchbox'), 'office-xlsx')
  expect(screen.getByRole('heading', { name: 'Excel 表格处理' })).toBeTruthy()
  click('复制为个人技能')
  expect(screen.getByLabelText(t('capabilities.name'))).toHaveProperty('value', 'Excel 表格处理 副本')
  expect(screen.getByLabelText(t('capabilities.content'))).toHaveProperty('value', content)
  click(t('catalog.cancel'))
  expect(screen.queryByLabelText(t('capabilities.name'))).toBeNull()
  store.dispose()
})

it('searches translated tool descriptions without overwriting personal or connected tools', () => {
  const store = new AssistantStore({} as never)
  const personal = { toolName: tool.name, name: '我的阅读工具', description: '仅查看项目资料' }
  const state = { ...store.getSnapshot(), capabilities: { skills: [], tools: [{ ...tool, personal }] } }
  const view = render(<ToolsPage t={t} store={store} state={state} />)
  change(screen.getByRole('searchbox'), '按范围')
  expect(screen.getByRole('article').textContent).toContain('读取指定文件')
  change(screen.getByRole('searchbox'), '')
  click('个人')
  expect(screen.getByRole('article').textContent).toContain(personal.description)
  view.rerender(<ToolsPage t={t} store={store} state={{ ...state, capabilities: { skills: [], tools: [{ ...tool, source: 'mcp' }] } }} />)
  expect(screen.getByRole('article').textContent).toBe(tool.description)
  store.dispose()
})

function createForm() {
  const store = new AssistantStore({} as never)
  const create = vi.spyOn(store, 'create').mockResolvedValue(false)
  const options = { defaults: [], toolProfiles: [], tools: [tool], skills: [{ ...skill, modelInvocable: true }] }
  render(<HelpersPage t={t} store={store} state={{ ...store.getSnapshot(), options }} models={null} />)
  click('新建助手')
  expect(screen.queryByRole('button', { name: t('catalog.versions') })).toBeNull()
  expect(screen.getByRole('button', { name: '创建个人助手' })).toHaveProperty('disabled', true)
  change(screen.getByLabelText('名称'), '  复盘助手 ')
  change(screen.getByLabelText('工作方法'), '提取关键决策和行动')
  return { store, create }
}

it('creates from two fields with no implicit skills, external tools or model override', () => {
  const { store, create } = createForm()
  click('创建个人助手')
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: '复盘助手', role: '复盘助手', description: '提取关键决策和行动',
    toolNames: [], skillNames: [], toolProfileKey: 'custom' }))
  expect(create.mock.calls[0]?.[0].modelSelection).toBeUndefined()
  store.dispose()
})

it('preserves explicitly selected capabilities across category changes and saves canonical IDs', () => {
  const { store, create } = createForm()
  click(/可用技能/)
  fireEvent.click(screen.getByRole('checkbox', { name: /Excel 表格处理/ }))
  click(/工具权限/)
  fireEvent.click(screen.getByRole('checkbox', { name: /读取指定文件/ }))
  click(t('catalog.basics'))
  fireEvent.click(screen.getByText('更多设置'))
  change(screen.getByLabelText('助手类型'), 'customer-visit')
  click('创建个人助手')
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ category: 'customer-visit', skillNames: ['office-xlsx'], toolNames: ['read'] }))
  store.dispose()
})

it('can cancel a new memory and load the pending proposals tab without saving', async () => {
  const store = new MemoryStore({} as never)
  const select = vi.spyOn(store, 'selectState').mockResolvedValue(undefined)
  const save = vi.spyOn(store, 'save')
  render(<MemoryPage t={t} store={store} onOpenTask={vi.fn()} />)
  click('添加记忆')
  change(screen.getByLabelText('记住一件事'), '先给结论')
  click(t('memory.cancel'))
  expect(screen.queryByLabelText('记住一件事')).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: /待我确认/ }))
  await waitFor(() => expect(select).toHaveBeenCalledWith('pending'))
  expect(save).not.toHaveBeenCalled()
  store.dispose()
})

it('opens memory directly and visits all six settings sections without applying drafts', async () => {
  const models = modelConnectionsFixture()
  await models.store.start()
  const library = new LibraryStore({} as never)
  const assistants = new AssistantStore({} as never)
  for (const method of ['load', 'loadSkills', 'loadTools', 'loadToolSources'] as const) {
    vi.spyOn(assistants, method).mockResolvedValue(undefined)
  }
  vi.spyOn(library, 'start').mockResolvedValue(undefined)
  const onMemory = vi.fn()
  const pickDirectory = vi.fn()
  const view = render(<SettingsPage t={t} initialSection="memory" memoryPage={<h1>测试记忆页</h1>} onMemory={onMemory}
    conversation={models.conversation as never} modelConnections={models.store} libraryStore={library} libraryState={library.getSnapshot()}
    assistantStore={assistants} assistantState={assistants.getSnapshot()} pickDirectory={pickDirectory} />)
  expect(screen.queryByRole('button', { name:t('lab.title') })).toBeNull()
  click('收起设置')
  expect(screen.queryByRole('button', { name: t('settings.models') })).toBeNull()
  click('展开设置')
  expect(onMemory).toHaveBeenCalledOnce()
  expect(screen.getByRole('heading', { name: '测试记忆页' })).toBeTruthy()
  for (const key of ['settings.assistants', 'capabilities.skills', 'capabilities.tools', 'settings.models', 'settings.workingDirectory', 'nav.memory'] as const) {
    click(t(key))
    expect(screen.getByRole('button', { name: t(key), current: 'page' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(key === 'nav.memory' ? '测试记忆页' : t(key))
    if (key === 'capabilities.skills') {
      const query = screen.getByRole('searchbox')
      change(query, 'abc')
      click('收起技能列表')
      expect(screen.queryByRole('searchbox')).toBeNull()
      click('展开技能列表')
      expect(screen.getByRole('searchbox')).toHaveProperty('value', 'abc')
    }
    if (key === 'capabilities.tools') {
      click('工具连接')
      expect(screen.getByRole('dialog')).toBeTruthy()
      click('插件工具')
      expect(screen.getByLabelText('插件包或路径')).toBeTruthy()
      click('完成')
    }
    if (key === 'settings.models') {
      click('编辑连接')
      change(screen.getByLabelText('API 密钥'), 'temporary')
      click(t('connections.cancel'))
      click('编辑连接')
      expect(screen.getByLabelText('API 密钥')).toHaveProperty('value', '')
      click(t('connections.cancel'))
    }
  }
  expect(onMemory).toHaveBeenCalledTimes(2)
  expect(models.setKey).not.toHaveBeenCalled()
  expect(pickDirectory).not.toHaveBeenCalled()
  view.unmount()
  models.store.dispose()
  assistants.dispose()
  library.dispose()
})

it('filters a large provider by model name and ID without changing the actual default', async () => {
  const models = modelConnectionsFixture()
  for (let i = 3; i <= 6; i++) models.catalog.groups[0]!.models.push({ id: 'm' + i, name: '选项' + i })
  await models.store.start()
  const { ModelConnectionsPage } = await import('../../client/settings/model-connections-page.tsx')
  const view = render(<ModelConnectionsPage t={t} store={models.store} conversation={models.conversation as never} />)
  change(screen.getByRole('searchbox'), 'M4')
  expect(screen.getByText('选项4')).toBeTruthy()
  expect(screen.queryByText('选项5')).toBeNull()
  change(screen.getByRole('searchbox'), '选项5')
  expect(screen.getByText('选项5')).toBeTruthy()
  expect(models.conversation.selectModel).not.toHaveBeenCalled()
  view.unmount()
  models.store.dispose()
})

it('restores Athena from a personal everyday default without offering a second built-in identity', async () => {
  const store = new AssistantStore({} as never)
  const assistant = { assistantId: 'mine', origin: 'personal', name: '我的复盘', category: 'general',
    state: 'active', headVersionId: 'v1', headVersion: 1, createdAt: '', updatedAt: '' } as const
  const head = { ...assistant, versionId: 'v1', version: 1, createdBy: 'user' as const, toolProfileVersion: 'v1', skillSnapshots: [],
    description: '整理复盘', role: assistant.name, instructions: '检查待办', methodSteps: [], inputRequirements: [],
    deliverableRequirements: [], toolProfileKey: 'custom', toolNames: [], skillNames: [] }
  const daily = { ...assistant, origin: 'default' as const, name: '通用助手', assistantId: 'base', headVersionId: 'base-v2' }
  const options = { defaults: [{ category: assistant.category, assistantId: 'mine', versionId: 'v1', defaultRevision: 2 }],
    toolProfiles: [], tools: [], skills: [] }
  const state = { ...store.getSnapshot(), options, assistants: [daily, assistant], detail: { assistant, head, versions: [head] } }
  vi.spyOn(store, 'loadDetail').mockResolvedValue(undefined)
  const setDefault = vi.spyOn(store, 'setDefault').mockResolvedValue(true)
  render(<HelpersPage t={t} store={store} state={state} models={null} />)
  expect(screen.queryByText('通用助手')).toBeNull()
  click(t('prefs.mine'))
  click(t('catalog.versions'))
  click(t('assistant.restoreAthena'))
  expect(setDefault).toHaveBeenCalledWith('general', 'base', 'base-v2')
  store.dispose()
})

it('shows a read-only built-in overview and makes editing available on the personal copy', async () => {
  const store = new AssistantStore({} as never)
  const time = '2026-12-17T04:30:00Z'
  const assistant = { assistantId: 'template', origin: 'default' as const, name: '表格助手', category: 'requirements-analysis' as const,
    state: 'active' as const, headVersionId: 'v1', headVersion: 1, createdAt: time, updatedAt: time }
  const head = { ...assistant, versionId: 'v1', version: 1, createdBy: 'builtin' as const, toolProfileVersion: 'v1', skillSnapshots: [],
    description: '核对表格', role: '核对报表的分析师', instructions: '先检查公式', methodSteps: [], inputRequirements: ['原始表格'],
    deliverableRequirements: ['校验说明'], toolProfileKey: 'custom', toolNames: ['read'], skillNames: ['office-xlsx'] }
  const detail = { assistant, head, versions: [head] }
  const options = { defaults: [], toolProfiles: [], tools: [tool], skills: [{ ...skill, modelInvocable: true }] }
  const state = { ...store.getSnapshot(), options, assistants: [
    { ...assistant, category: 'general' as const, assistantId: 'base', name: 'Athena' }, assistant,
  ], detail }
  const copy = { assistant: { ...assistant, origin: 'personal' as const, assistantId: 'personal' },
    head: { ...head, assistantId: 'personal', name: '表格助手副本' }, versions: [] }
  vi.spyOn(store, 'loadDetail').mockResolvedValue(undefined)
  const clone = vi.spyOn(store, 'clone').mockImplementation(async () => {
    vi.spyOn(store, 'getSnapshot').mockReturnValue({ ...state, detail: copy })
    return true
  })
  vi.spyOn(store, 'getSnapshot').mockReturnValue(state)
  const view = render(<HelpersPage t={t} store={store} state={state} models={null} />)
  expect(await screen.findByText('校验说明')).toBeTruthy()
  expect(screen.queryByText('Athena')).toBeNull()
  expect(screen.getByText('Excel 表格处理')).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByRole('checkbox')).toBeNull()
  click('复制为个人助手')
  await waitFor(() => expect(clone).toHaveBeenCalledWith(detail, 'v1'))
  view.rerender(<HelpersPage t={t} store={store} state={{ ...state, assistants: [assistant, copy.assistant], detail: copy }} models={null} />)
  expect(await screen.findByLabelText('名称')).toHaveProperty('value', '表格助手副本')
  click(t('catalog.cancel'))
  expect(screen.queryByRole('textbox')).toBeNull()
  store.dispose()
})
