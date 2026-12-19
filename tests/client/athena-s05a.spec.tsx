// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { applyAppearance, saveAppearance, savedAppearance } from '../../client/theme/appearance.ts'
import { Composer } from '../../client/conversation/composer.tsx'
import { WorkReceipt } from '../../client/conversation/work-receipt.tsx'
import { renderTurnRow } from '../../client/conversation/turn-row.tsx'
import { ArtifactCard, type ArtifactCardProps } from '../../client/library/artifact-card.tsx'
import { ChatActivity } from '../../client/shell/chat-activity.tsx'
import { useMessageArtifacts } from '../../client/conversation/use-message-artifacts.ts'

const t = (key: AthenaKey) => zh[key]
afterEach(() => { cleanup(); localStorage.clear(); applyAppearance('light') })

it('loads only durable assistant rows once per session, visible sequence change or artifact invalidation', () => {
  const records={loadMessageArtifacts:vi.fn(async()=>{})}
  function Pane({session,rev=0,added=false}:{session:string|null;rev?:number;added?:boolean}){
    useMessageArtifacts(records,session,[
      {id:'1',role:'user',text:'Start'},
      {id:'2',role:'assistant',text:'draft'},
      {id:'3',role:'tool',text:''},
      {id:'4',role:'assistant',text:'summary',summaryFiles:[]},
      {id:'06',role:'assistant',text:'not a sequence'},
      {id:'7.2',role:'assistant',text:'not a sequence'},
      ...(added?[{id:'8',role:'assistant' as const,text:'done'}]:[]),
    ],rev)
    return null
  }
  const view=render(<Pane session="A"/>)
  view.rerender(<Pane session="A"/>)
  view.rerender(<Pane session="A" added/>)
  view.rerender(<Pane session="B" added/>)
  view.rerender(<Pane session="B" rev={1} added/>)
  view.rerender(<Pane session={null}/>)
  expect(records.loadMessageArtifacts.mock.calls).toEqual([
    [{sessionId:'A',messageSeqs:[2]}],[{sessionId:'A',messageSeqs:[2,8]}],
    [{sessionId:'B',messageSeqs:[2,8]}],[{sessionId:'B',messageSeqs:[2,8]}],
  ])
})

it('uses light on first visit and respects a saved dark choice', () => {
  expect(savedAppearance()).toBe('light')
  saveAppearance('dark')
  expect(savedAppearance()).toBe('dark')
  expect(document.body.hasAttribute('data-ds-dark-theme')).toBe(true)
  saveAppearance('light')
  expect(savedAppearance()).toBe('light')
})

it('closes the tools with Escape and returns focus without submitting the current draft', () => {
  const send = vi.fn()
  const add = vi.fn()
  render(<Composer t={t} conversation={{ send, stop: vi.fn(), setDraft: vi.fn() }}
    state={{ phase: 'subscribed', sessionId: 's', messages: [], activity: null, running: false, sending: false,
      error: null, draft: '列出三项工作', streaming: [], modelSelection: null, modelError: false }}
    focusTick={0} assistants={[]} assistantChoice={null} onAssistantChoice={vi.fn()} onAddResources={add} />)
  const plus = screen.getByRole('button', { name: zh['chat.attach'] })
  fireEvent.click(plus)
  expect(plus.getAttribute('aria-expanded')).toBe('true')
  const attach = screen.getByRole('button', { name: zh['composer.addResources'] })
  fireEvent.keyDown(attach, { key: 'Escape' })
  expect(plus.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(plus)
  fireEvent.click(plus)
  fireEvent.click(attach)
  expect(add).toHaveBeenCalledOnce()
  expect(screen.getByDisplayValue('列出三项工作')).toBeTruthy()
  expect(send).not.toHaveBeenCalled()
})

it('limits the output filter to deliverable events and keeps the execution identity', () => {
  const open = vi.fn()
  const at = '2026-12-13T14:40:00Z'
  const feed = {
    tasks: [], loading: false, error: false, onOpenTask: open, onActivity: vi.fn(), onAllWork: vi.fn(), onRetry: vi.fn(),
    items: [
      { seq: 1, at, type: 'execution.reported', taskId: 'a', executionId: 'old', summary: '等待补充要求' },
      { seq: 2, at, type: 'task.awaiting_confirm', taskId: 'b', executionId: 'new', summary: '清单可供确认' },
    ],
  } as const
  const view = render(<ChatActivity t={t} feed={feed} outputs={false} />)
  expect(screen.getByText('等待补充要求')).toBeTruthy()
  view.rerender(<ChatActivity t={t} feed={feed} outputs />)
  expect(screen.queryByText('等待补充要求')).toBeNull()
  fireEvent.click(screen.getByText('清单可供确认'))
  expect(open).toHaveBeenCalledWith('b', 'new')
})

it('removes the receipt shortcut when leaving the chat', () => {
  const buttons = new Map<string, HTMLButtonElement>()
  const view = render(<WorkReceipt t={t} requestId="r1" executionId="e1" receiptButtons={buttons}
    onOpenFile={vi.fn()} onRead={vi.fn()} />)
  expect(buttons.get('e1')).toBe(screen.getByRole('button', { name: zh['reply.record.show'] }))
  view.unmount()
  expect(buttons.size).toBe(0)
})

it('keeps a multiline message visible when a completed file has a separate activity summary', () => {
  const body = ['BODY-A', 'BODY-B'].join('\n\n')
  const artifact: ArtifactCardProps['artifact'] = { artifactId: 'a', kind: 'deliverable', fileId: 'f', versionId: 'v', versionNumber: 1,
    mimeType: 'text/markdown', sha256: '0'.repeat(64), description: '',
    name: 'test.md', taskId: 'task', executionId: 'exec', createdAt: '2026-12-17T12:00:00Z' }
  const report = { summary: 'ACTIVITY' }
  const detail = { plans: [], results: [{ messageId: '5', executionId: 'exec', accepted: true, report }],
    executions: [{ executionId: 'exec', startedAt: artifact.createdAt, endedAt: artifact.createdAt, report }] }
  const props = {
    t, state: { messages: [{ id: '5', role: 'assistant', turnSeq: 1, text: body }] },
    workState: { messageArtifacts: { 5: [artifact] }, artifactVersionsById: {} },
    cards: { bindings: new Map(), tasks: new Map(), plans: new Map(), results: new Map() },
    details: new Map([['task', detail]]), attachmentOwners: new Map([['task:f:v', '5']]),
    resultsFor: () => [], finalReplies: new Set(['5']), requestIds: new Map([[1, 'req']]), reactions: {},
    work: { confirmResult: vi.fn(), readRequestContext: vi.fn() },
  }
  const view = render(renderTurnRow(props as unknown as Parameters<typeof renderTurnRow>[0]))
  expect(screen.getByText('BODY-A').closest('details')).toBeNull()
  expect(screen.getByText('BODY-B').closest('details')).toBeNull()
  expect(view.container.textContent).not.toContain(report.summary)
  expect(screen.getByRole('button', { name: zh['reply.record.show'] })).toBeTruthy()
})

it('previews table cells from the pinned file and drops stale text when the version changes', async () => {
  const onOpenVersion = vi.fn()
  const props: ArtifactCardProps = {
    artifact: { artifactId: 'a', kind: 'deliverable', fileId: 'f', versionId: 'one', versionNumber: 1,
      name: '清单.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      taskId: 't', executionId: 'e', sha256: 'hash', createdAt: '2026-12-13T14:40:00Z', description: '文档' },
    versions: [], chat: true, moreLabel: '更多', stateLabel: '待确认', processLabel: '过程', deliverableLabel: '成果',
    versionLabel: '版本', openLabel: '打开', versionsLabel: '历史', relatedWorkLabel: '工作', sourceLabel: '来源',
    formatLabel: '格式', otherFormatLabel: '其他', createdLabel: '时间', inputsLabel: '资料',
    onOpenVersion, onLoadVersions: vi.fn(), onOpenWork: vi.fn(), onOpenInputs: vi.fn(),
    preview: async (_file, version) => version === 'one' ? '第一版\n|工作|进展|\n|---|---|\n|试点|待核对|' : '',
  }
  const view = render(<ArtifactCard {...props} />)
  expect(await screen.findByText('待核对')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '打开 清单.docx v1' }))
  expect(onOpenVersion).toHaveBeenCalledWith('f', 'one')
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  expect(screen.getByText('历史')).toBeTruthy()
  view.rerender(<ArtifactCard {...props} artifact={{ ...props.artifact, versionId: 'two', versionNumber: 2 }} />)
  expect(screen.queryByText('待核对')).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: '打开 清单.docx v2' }))
  expect(onOpenVersion).toHaveBeenLastCalledWith('f', 'two')
})
