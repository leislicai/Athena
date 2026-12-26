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
  const submittedSource = vi.fn()
  const setDraft = vi.fn()
  const query = vi.fn().mockResolvedValue({ '3': [link, { ...link, excerpt: '后来加的', submittedRequestId: undefined },
    { ...link, targetId: 'other:3', excerpt: '其他聊天的' }, { ...link, excerpt: '不匹配', submittedRequestId: 'changed' }] })
  const messages = [{ ...user, id: '1', text: '先前的要求', turnSeq: 0 }, user, decision, reply,
    { ...decision, id: '10', decision: { question: '后来的问题', answer: '周六' } },
    { ...user, turnSeq: 11, id: '12', text: '后来的要求', requestId: 'next' }]
  function view(sessionId='chat', rows: readonly ConversationMessage[]=messages, english=false, messageResources: object={}) {
    const props = {
      state: { sessionId, messages: rows, draft: 'untouched', submittedSource }, t: (key: AthenaKey) => (english ? en : zh)[key],
      messageResources, library: { messageResourcesBatch: query }, conversation: { send, getSnapshot: () => ({ draft: 'untouched' }) },
      scroll: { current: null }, setDraft,
      actions: new Map(), workState: { messageArtifacts: {} }, finalReplies: new Set(['9']),
      cards: { bindings: new Map(), tasks: new Map(), plans: new Map(), results: new Map() },
      requestIds: new Map([[2,'ask']]), indexedTurns: new Map(), resultsFor: () => [], reactions: {},
    }
    return renderTurnRow(props as unknown as Parameters<typeof renderTurnRow>[0])
  }
  return { view, send, setDraft, query, submittedSource }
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

const previous = { ...user, id: '2', turnSeq: 1, requestId: 'start', text: '按发车单写一条，别承诺到货。' }
const historical = { ...link, targetId: 'chat:2', submittedRequestId: 'start', excerpt: undefined }
const followUp = [previous, { ...reply,id:'q',turnSeq:1,text:'哪天发车？' }, user, reply]
const seen = { '2': [{ ...historical,submittedRequestId:undefined }] }

it('keeps the previous submission behind a separate local review after a plain follow-up',async()=>{
  const { view, query, send, submittedSource, setDraft } = conversation()
  query.mockResolvedValueOnce({'3':[]}).mockResolvedValueOnce({'2':[historical]})
  submittedSource.mockReturnValue('周五只表示发车日。')
  render(view('chat',followUp,false,seen))
  open()
  const panel=within(screen.getByRole('dialog'))
  const toggle=await panel.findByRole('button',{name:'对照上条消息',expanded:false})
  expect(query).toHaveBeenNthCalledWith(2,{sessionId:'chat',messageSeqs:[2],lastRequestId:'start'})
  expect(submittedSource).not.toHaveBeenCalled()
  expect(panel.queryByRole('button',{name:/查阅上条资料/})).toBeNull()
  expect(panel.queryByText('哪天发车？')).toBeNull()
  expect(panel.queryByRole('button',{name:/查阅本轮资料/})).toBeNull()
  fireEvent.click(toggle)
  expect(panel.getByText(previous.text)).toBeTruthy()
  editor().setSelectionRange(raw.indexOf('周'),raw.indexOf('周')+2)
  fireEvent.select(editor())
  const launch=panel.getByRole('button',{name:'查阅上条资料 · 仓库.docx'})
  fireEvent.click(launch)
  expect(submittedSource).toHaveBeenCalledExactlyOnceWith(previous,historical)
  expect(panel.getByRole('region').querySelector('mark')?.textContent).toBe('周五')
  expect(panel.getByRole('region').parentElement?.textContent).toContain('上条消息的资料 · 仅供对照')
  fireEvent.keyDown(panel.getByRole('searchbox'),{key:'Escape'})
  expect(document.activeElement).toBe(launch)
  edit('周五发车。')
  fireEvent.click(button('复制到剪贴板'))
  await panel.findByText('已复制')
  expect(writeText).toHaveBeenCalledExactlyOnceWith('周五发车。')
  expect(send).not.toHaveBeenCalled()
  expect(setDraft).not.toHaveBeenCalled()
})

it('never goes past another message or substitutes earlier links for unavailable current ones',async()=>{
  for(const [rows,refs,current] of [
    [followUp,seen,{'3':[link]}],
    [followUp,seen,{'3':[{...link,submittedRequestId:undefined}]}],
    [followUp,seen,null],
    [followUp,{'2':[{...historical,targetId:'other:2'}]},{'3':[]}],
    [[previous,{...previous,id:'5',requestId:'middle'},user,reply],seen,{'3':[]}],
    [[previous,user,{ ...user, id:'4',requestId:'another' },reply],seen,{'3':[]}],
  ] as const){
    const { view, query, submittedSource }=conversation()
    query.mockResolvedValue(current)
    const mounted=render(view('chat',rows,false,refs))
    open()
    await act(async()=>{})
    expect(query.mock.calls.map(([req])=>req.lastRequestId)).not.toContain('start')
    expect(within(screen.getByRole('dialog')).queryByText(previous.text)).toBeNull()
    expect(submittedSource).not.toHaveBeenCalled()
    mounted.unmount()
  }
})

it('keeps an expanded thinking panel out of copy, edit and quote', async () => {
  const { view, setDraft } = conversation()
  render(view('chat', [user, { ...reply, deepSeekThinking: { read: () => '独立思考样例' } }]))
  fireEvent.click(button('思考过程'))
  expect(screen.getByText('独立思考样例')).toBeTruthy()
  fireEvent.click(button('复制'))
  await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(raw))
  fireEvent.click(button('引用回复'))
  expect(setDraft).toHaveBeenCalledWith(raw.split('\n').map(line => '> ' + line).join('\n') + '\n\nuntouched')
  open()
  expect(editor().value).toBe(raw)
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

it('finds selected text only in the clicked source, with exact keyboard navigation and an independent clipboard',async()=>{
  const {view,submittedSource,query,send,setDraft}=conversation()
  const {excerpt:_,...whole}=link
  const second={...whole,fileId:'b',versionId:'two',fileName:'another.txt',linkId:'b'}
  query.mockResolvedValue({'3':[whole,second]})
  const source='周五发车。\n周五不送达。\n.*[ [ 1 ] <em>原文</em>\n'+'周三'.repeat(50000)
  submittedSource.mockReturnValue(source)
  render(view())
  open()
  const launch=await screen.findByRole('button',{name:'查阅本轮资料 · 仓库.docx'})
  expect(submittedSource).not.toHaveBeenCalled()
  editor().setSelectionRange(raw.indexOf('周'),raw.indexOf('周')+2)
  fireEvent.select(editor())
  fireEvent.click(launch)
  expect(submittedSource).toHaveBeenCalledExactlyOnceWith(user,whole)
  const search=screen.getByRole<HTMLInputElement>('searchbox')
  const shown=screen.getByRole('region',{name:link.fileName})
  expect(shown.textContent).toBe(source)
  expect(shown.querySelector('em')).toBeNull()
  expect(document.activeElement).toBe(search)
  expect(search.value).toBe('周五')
  expect(shown.querySelector('mark')?.textContent).toBe('周五')
  expect(screen.getByText('1 / 2')).toBeTruthy()
  fireEvent.keyDown(search,{key:'Enter',isComposing:true})
  expect(screen.getByText('1 / 2')).toBeTruthy()
  fireEvent.keyDown(search,{key:'Enter'})
  expect(screen.getByText('2 / 2')).toBeTruthy()
  fireEvent.keyDown(search,{key:'Enter',shiftKey:true})
  expect(screen.getByText('1 / 2')).toBeTruthy()
  fireEvent.click(button('上一处'))
  expect(screen.getByText('2 / 2')).toBeTruthy()
  fireEvent.click(button('下一处'))
  expect(screen.getByText('1 / 2')).toBeTruthy()
  fireEvent.change(search,{target:{value:'.*['}})
  expect(shown.querySelector('mark')?.textContent).toBe('.*[')
  fireEvent.change(search,{target:{value:'周三'}})
  expect(shown.querySelectorAll('mark')).toHaveLength(1)
  expect(screen.getByText('1 / 50000')).toBeTruthy()
  fireEvent.change(search,{target:{value:'不存在'}})
  expect(shown.querySelector('mark')).toBeNull()
  expect(screen.getByText(zh['reply.sourceMiss'])).toBeTruthy()
  expect(editor().value).toBe(raw)
  edit('核实后只写发车。')
  editor().setSelectionRange(5,7)
  fireEvent.select(editor())
  fireEvent.click(button('查找选中文字'))
  expect(search.value).toBe('发车')
  fireEvent.keyDown(search,{key:'Escape'})
  expect(document.activeElement).toBe(launch)
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(query).toHaveBeenCalledTimes(1)
  expect(writeText).not.toHaveBeenCalled()
  fireEvent.click(button('复制到剪贴板'))
  await waitFor(()=>expect(writeText).toHaveBeenCalledExactlyOnceWith('核实后只写发车。'))
  expect(submittedSource).toHaveBeenCalledTimes(1)
  expect(send).not.toHaveBeenCalled()
  expect(setDraft).not.toHaveBeenCalled()
})

it('allows an explicit word search after a literal miss, with honest labels and no side effects',async()=>{
  const {view,submittedSource,query,send,setDraft}=conversation()
  const material='青禾批次二次检测已完成，还没有出库。\n本次二次检测只做了一部分。'
  query.mockResolvedValue({'3':[{...link,excerpt:material}]})
  render(view())
  open()
  const launch=await screen.findByRole('button',{name:'查阅本轮资料 · 仓库.docx'})
  const sentence='进入下一环节，青禾的二次检测完成'
  edit(sentence+'。')
  editor().setSelectionRange(0,sentence.length)
  fireEvent.select(editor())
  fireEvent.click(launch)
  const search=screen.getByRole<HTMLInputElement>('searchbox')
  const shown=screen.getByRole('region',{name:link.fileName})
  const marks=()=>Array.from(shown.querySelectorAll('mark'),m=>m.textContent)
  expect(search.value).toBe(sentence)
  expect(marks()).toEqual([])
  expect(screen.getByText('0 / 0')).toBeTruthy()
  fireEvent.click(button(zh['reply.findWords']))
  expect(document.activeElement).toBe(search)
  expect(screen.getByText(zh['reply.checkWords'])).toBeTruthy()
  expect(screen.getByText('字词 1 / 2')).toBeTruthy()
  expect(marks()).toEqual(['青禾','二次检测','完成'])
  expect(shown.textContent).toBe(material)
  fireEvent.keyDown(search,{key:'Enter',isComposing:true})
  expect(screen.getByText('字词 1 / 2')).toBeTruthy()
  fireEvent.keyDown(search,{key:'Enter'})
  expect(screen.getByText('字词 2 / 2')).toBeTruthy()
  expect(marks()).toEqual(['二次检测'])
  fireEvent.click(button(zh['reply.findPrevious']))
  expect(screen.getByText('字词 1 / 2')).toBeTruthy()
  fireEvent.change(search,{target:{value:'新增售后承诺'}})
  fireEvent.click(button(zh['reply.findWords']))
  expect(screen.getByText(zh['reply.noWords'])).toBeTruthy()
  expect(marks()).toEqual([])
  expect(shown.textContent).toBe(material)
  fireEvent.change(search,{target:{value:'二次检测'}})
  expect(screen.getByText('1 / 2')).toBeTruthy()
  expect(screen.queryByText(zh['reply.checkWords'])).toBeNull()
  expect(screen.queryByText(zh['reply.findWords'])).toBeNull()
  fireEvent.keyDown(search,{key:'Escape'})
  expect(document.activeElement).toBe(launch)
  expect(editor().value).toBe(sentence+'。')
  expect(writeText).not.toHaveBeenCalled()
  expect(submittedSource).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  expect(setDraft).not.toHaveBeenCalled()
  expect(query).toHaveBeenCalledOnce()
})

it('uses a submitted excerpt as its own boundary, never consulting the rest of a document',async()=>{
  const {view,submittedSource}=conversation()
  render(view())
  open()
  const launch=await screen.findByRole('button',{name:'查阅本轮资料 · 仓库.docx'})
  fireEvent.click(launch)
  expect(screen.getByRole('region',{name:link.fileName}).textContent).toBe(link.excerpt)
  expect(submittedSource).not.toHaveBeenCalled()
  fireEvent(screen.getByRole('dialog'),new Event('cancel',{cancelable:true}))
  expect(document.activeElement).toBe(launch)
  expect(screen.getByRole('dialog')).toBeTruthy()
})

it('leaves the draft usable if the source record is missing, and clears the review on a session switch',async()=>{
  const {view,query}=conversation()
  const {excerpt:_,...whole}=link
  query.mockResolvedValue({'3':[whole]})
  const mounted=render(view('chat',[user,reply],true))
  fireEvent.click(button('Edit before copying'))
  fireEvent.click(await screen.findByRole('button',{name:'Review this source · 仓库.docx'}))
  expect(screen.getByText(en['reply.sourceUnavailable'])).toBeTruthy()
  expect(editor().value).toBe(raw)
  expect(screen.queryByRole('searchbox')).toBeNull()
  mounted.rerender(view('other',[user,reply],true))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(writeText).not.toHaveBeenCalled()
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

it('keeps one clipboard write alive across cancel and repeated clicks', async () => {
  const result=Promise.withResolvers<void>()
  writeText.mockReturnValueOnce(result.promise)
  render(conversation().view('chat',[reply]))
  open()
  edit('new')
  const copy=button(zh['reply.copyAll'])
  fireEvent.click(copy)
  fireEvent.click(copy)
  const dialog=screen.getByRole('dialog')
  fireEvent(dialog,new Event('cancel',{cancelable:true}))
  expect(button('关闭')).toHaveProperty('disabled',true)
  expect(editor().readOnly).toBe(true)
  expect(writeText).toHaveBeenCalledExactlyOnceWith('new')
  await act(async()=>{ result.resolve() })
  expect(button('关闭')).toHaveProperty('disabled',false)
  close()
  expect(screen.queryByRole('dialog')).toBeNull()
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
