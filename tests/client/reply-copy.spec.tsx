// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type AthenaKey, zh, en } from '../../client/locales.ts'
import { renderTurnRow } from '../../client/conversation/turn-row.tsx'
import type { ConversationMessage } from '../../client/state/shared-conversation.ts'

const proto = HTMLDialogElement.prototype
const methods = Object.getOwnPropertyDescriptors(proto)
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
const writeText = vi.fn(async (_text: string) => {})
beforeEach(() => {
  proto.showModal = function () { this.open = true }
  proto.close = function () { this.open = false }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
})
afterEach(() => {
  cleanup()
  writeText.mockReset().mockResolvedValue(undefined)
  for (const key of ['showModal', 'close'] as const) {
    if (methods[key]) Object.defineProperty(proto, key, methods[key])
    else Reflect.deleteProperty(proto, key)
  }
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
  else Reflect.deleteProperty(navigator, 'clipboard')
})

const raw = '前言\n\n**周五发车。**\n补充说明'
const user = { id: '3', role: 'user' as const, requestId: 'ask', turnSeq: 2, text: '只写发车日。' }
const decision = { id: '7', role: 'tool' as const, turnSeq: 2, text: '', decision: { question: '哪一天？', answer: '周五' } }
const reply = { id: '9', role: 'assistant' as const, text: raw, turnSeq: 2 }
const link = { fileId: 'a', fileName: '仓库.docx', versionId: 'old', versionNumber: 1, targetKind: 'message',
  targetId: 'chat:3', purpose: 'conversation-message', submittedRequestId: 'ask', excerpt: '暂未出库。' }

function conversation() {
  const send = vi.fn()
  const setDraft = vi.fn()
  const query = vi.fn().mockResolvedValue({ '3': [link, { ...link, excerpt: '后来加的', submittedRequestId: undefined },
    { ...link, targetId: 'other:3', excerpt: '其他聊天的' }, { ...link, excerpt: '不匹配', submittedRequestId: 'changed' }] })
  const messages = [{ ...user, id: '1', text: '先前的要求', turnSeq: 0 }, user, decision, reply,
    { ...decision, id: '10', decision: { question: '后来的问题', answer: '周六' } },
    { ...user, turnSeq: 11, id: '12', text: '后来的要求', requestId: 'next' }]
  function view(sessionId='chat', rows: readonly ConversationMessage[]=messages, english=false) {
    const props = {
      state: { sessionId, messages: rows, draft: 'untouched' }, t: (key: AthenaKey) => (english ? en : zh)[key],
      messageResources: {}, library: { messageResourcesBatch: query }, conversation: { send }, setDraft,
      actions: new Map(), workState: { messageArtifacts: {} }, finalReplies: new Set(['9']),
      cards: { bindings: new Map(), tasks: new Map(), plans: new Map(), results: new Map() },
      requestIds: new Map([[2,'ask']]), indexedTurns: new Map(), resultsFor: () => [], reactions: {},
    }
    return renderTurnRow(props as unknown as Parameters<typeof renderTurnRow>[0])
  }
  return { view, send, setDraft, query }
}
const button = (name: string) => screen.getByRole('button', { name })
const open = () => fireEvent.click(button('编辑后复制'))
const editor = () => screen.getByRole<HTMLTextAreaElement>('textbox')
const edit = (value: string) => fireEvent.change(editor(), { target: { value } })
const close = () => fireEvent.click(button('关闭'))

it('shows the option context apart from the selected answer without adding it to the copied text', async () => {
  const { view } = conversation()
  const selected = { ...decision,decision:{question:'哪个渠道？',answer:'B',optionDescription:'发到门店内网'} }
  render(view('chat',[user,selected,reply]))
  expect(screen.getByText('发到门店内网')).toBeTruthy()
  open()
  const dialog=within(screen.getByRole('dialog'))
  expect(dialog.getByText('B')).toBeTruthy()
  expect(dialog.getByText('发到门店内网')).toBeTruthy()
  expect(editor().value).toBe(raw)
  fireEvent.click(dialog.getByRole('button',{name:zh['reply.copyAll']}))
  await waitFor(()=>expect(writeText).toHaveBeenCalledExactlyOnceWith(raw))
})

it('retains exact one-click copying and does not prefetch files', async () => {
  const { view, query } = conversation()
  render(view())
  fireEvent.click(button('复制'))
  await screen.findByRole('button', { name: '已复制' })
  expect(writeText).toHaveBeenCalledExactlyOnceWith(raw)
  expect(query).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('edits just the reply, looks up the original submission, and copies only the selected passage', async () => {
  const { view, send, setDraft, query } = conversation()
  render(view())
  open()
  const panel = within(screen.getByRole('dialog'))
  expect(editor().value).toBe(raw)
  expect(document.activeElement).toBe(editor())
  expect(panel.getByText(user.text)).toBeTruthy()
  expect(panel.getByText('哪一天？')).toBeTruthy()
  expect(panel.getByText('周五')).toBeTruthy()
  expect(await panel.findByText('暂未出库。')).toBeTruthy()
  expect(query).toHaveBeenCalledExactlyOnceWith({ sessionId:'chat', messageSeqs:[3], lastRequestId:'ask' })
  expect(panel.getByText(/仓库.docx/)).toBeTruthy()
  expect(panel.getByText(/v1 · 选段/)).toBeTruthy()
  expect(panel.queryByText(/先前|后来|其他聊天|不匹配|周六/)).toBeNull()
  editor().setSelectionRange(raw.indexOf('周'), raw.indexOf('。') + 1)
  fireEvent.select(editor())
  fireEvent.click(button('只留选中内容'))
  expect(editor().value).toBe('周五发车。')
  expect(writeText).not.toHaveBeenCalled()
  fireEvent.click(button('复制到剪贴板'))
  await panel.findByText('已复制')
  expect(writeText).toHaveBeenCalledExactlyOnceWith('周五发车。')
  close()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(button('编辑后复制'))
  expect(send).not.toHaveBeenCalled()
  expect(setDraft).not.toHaveBeenCalled()
  open()
  expect(editor().value).toBe(raw)
})

it('keeps unsaved edits on Escape, allows a deliberate discard, and restores the original reply', async () => {
  const {view}=conversation()
  render(view('chat', [reply]))
  open()
  edit('  ')
  expect(button('复制到剪贴板').hasAttribute('disabled')).toBe(true)
  edit('changed')
  fireEvent.click(button('还原原文'))
  expect(editor().value).toBe(raw)
  edit('手动修改')
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable:true }))
  fireEvent.click(button('继续编辑'))
  expect(editor().value).toBe('手动修改')
  close()
  fireEvent.click(button('放弃修改'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(writeText).not.toHaveBeenCalled()
})

it('falls back to manual copying and preserves new edits after a failed clipboard operation', async () => {
  const { view } = conversation()
  writeText.mockRejectedValueOnce(new Error('blocked')).mockRejectedValueOnce(new Error('blocked'))
  render(view('chat', [reply]))
  fireEvent.click(button('复制'))
  await screen.findByRole('alert')
  expect(editor().selectionEnd).toBe(raw.length)
  edit('line A\nline B  ')
  fireEvent.click(button('复制到剪贴板'))
  await screen.findByRole('alert')
  expect(editor().value).toBe('line A\nline B  ')
  expect(editor().selectionStart).toBe(0)
  expect(editor().selectionEnd).toBe(editor().value.length)
  expect(writeText).toHaveBeenLastCalledWith(editor().value)
  fireEvent.click(button('复制到剪贴板'))
  await within(screen.getByRole('dialog')).findByText('已复制')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('disposes of drafts, file reads and copy receipts when a second chat reuses the same sequence numbers', async () => {
  const { view, query } = conversation()
  const loading = Promise.withResolvers<unknown>()
  const copying = Promise.withResolvers<void>()
  query.mockReturnValueOnce(loading.promise)
  writeText.mockReturnValueOnce(copying.promise)
  const { rerender } = render(view())
  open()
  edit('旧会话草稿')
  fireEvent.click(button('复制到剪贴板'))
  rerender(view('second',[{ ...reply, text:'second' }],true))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(button('Edit before copying'))
  await act(async () => { copying.resolve(); loading.resolve({ '3': [link] }) })
  expect(editor().value).toBe('second')
  expect(screen.queryByText(/Copied|暂未出库|旧会话草稿/)).toBeNull()
  fireEvent.click(button('Close'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})
