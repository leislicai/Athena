import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import type { ReactElement } from 'react'
import type { AthenaExecutionContextBaseline, AthenaMemoryRow } from '@athena/contracts'
import { zh } from '../../client/locales.ts'
import { ContextPanel, type ContextPanelProps } from '../../client/task-drawer/context-panel.tsx'
import { WorkContextPanel } from '../../client/task-drawer/work-context-panel.tsx'

// The Web host supplies the renderer used by the Athena client plugin.
const { renderToStaticMarkup } = createRequire(new URL('../../web/package.json', import.meta.url))('react-dom/server') as {
  renderToStaticMarkup(element: ReactElement): string
}

function props(): ContextPanelProps {
  const memory: AthenaMemoryRow = {
    memoryId: 'memory-a', category: 'preference', content: '先给结论，再说明原因', state: 'active',
    saveOrigin: 'explicit', sourceSessionId: 'session-a', createdAt: '2026-11-17T00:00:00Z',
    updatedAt: '2026-11-17T00:00:00Z', revision: 1,
  }
  const baseline: AthenaExecutionContextBaseline = {
    executionId: 'execution-a', taskId: 'task-a', snapshotId: 'baseline-a', createdAt: '2026-11-17T00:00:00Z',
    taskDetailRevision: 1, fileSelectionRevision: 1, memorySelectionRevision: 1, files: [], memories: [memory],
    effectiveText: 'work', effective: { objective: '整理会议纪要', requirements: [] }, requirements: [], planSteps: [],
  }
  return {
    t: key => zh[key], preview: null, baseline, latestRequest: null, requests: [], selectedSnapshotId: null,
    selection: { taskId: 'task-a', detailRevision: 1, selectionRevision: 1, mode: 'automatic',
      memoryIds: [], excludedMemoryIds: [], effective: [memory], available: [memory] },
    loading: false, busy: false, error: false, assistants: [], assistantSelection: null,
    executionAssistants: {}, executionHistory: [], assistantProfiles: [], assistantBusy: false, assistantError: null,
    onSetMemorySelection: () => {}, onSelectSnapshot: () => {}, onOpenFile: () => {}, onOpenTask: () => {}, onRetry: () => {},
    onSetAssistantSelection: () => {}, onLoadExecutionAssistant: () => {}, onRetryAssistantSelection: () => {},
  }
}

describe('Work detail materials and preferences', () => {
  it('groups preferences, history and continuation settings into closed disclosures', () => {
    const html = renderToStaticMarkup(<WorkContextPanel {...props()} />)
    expect(html).toContain('这次用到的记忆')
    expect(html).toContain('查看处理记录')
    expect(html).toContain('继续工作时的助手与记忆')
    expect(html).not.toMatch(/<details[^>]*\sopen(?:\s|=|>)/u)
    expect(html).not.toContain('基线')
    expect(html).not.toContain('Host')
    expect(html).not.toContain('当前工作事实与下次选择')
    expect(html).toContain('先给结论，再说明原因')
  })

  it('shows continuation controls during the first work without a recorded run', () => {
    const html = renderToStaticMarkup(<WorkContextPanel {...props()} baseline={null} />)
    expect(html).toContain('选择助手')
    expect(html).toContain('由 Athena 选择相关记忆')
    expect(html).not.toContain('查看处理记录')
    expect(html).not.toContain('这次用到的记忆')
  })

  it('keeps the conversation request view available through the existing context panel', () => {
    const html = renderToStaticMarkup(<ContextPanel {...props()} mode="request" />)
    expect(html).toContain('本次采用内容')
    expect(html).not.toContain('继续工作时的助手与记忆')
  })
})
