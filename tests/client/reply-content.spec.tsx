// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ReplyContent } from '../../client/conversation/reply-content.tsx'
import { StreamingReply } from '../../client/conversation/streaming-reply.tsx'
import { ThinkingPanel, ThinkingScope } from '../../client/conversation/thinking-panel.tsx'
import { requestedParagraphs } from '../../client/state/conversation/paragraphs.ts'
import { useConversationView } from '../../client/state/conversation/use-view.ts'
import type { ConversationState, ConversationStore } from '../../client/state/shared-conversation.ts'
import { zh } from '../../client/locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof zh) => zh[key]

it('updates just the live Markdown, preserves the reader position and rejects an unrelated stream', () => {
  const first: ConversationState = {
    phase: 'subscribed', sessionId: 'main', activeTurnSeq: 21, running: true, sending: false,
    messages: [], activity: null, draft: '', error: null, modelSelection: null, modelError: false,
    streaming: [{ attemptId: 'a', text: '开头' }],
  }
  let latest = first
  const listeners = new Set<() => void>()
  const chat: ConversationStore = {
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    getViewSnapshot: () => first,
    getSnapshot: () => latest,
  }
  const scroll = { current: document.createElement('div') }
  Object.defineProperty(scroll.current, 'scrollHeight', { value: 1200 })
  const stick = { current: true }
  const update = (patch: Partial<ConversationState>) => act(() => {
    latest = { ...first, ...patch }
    for (const listener of listeners) listener()
  })
  let parentRenders = 0
  function Transcript() {
    parentRenders++
    const state = useConversationView(chat)
    return <StreamingReply t={t} conversation={chat} state={state} scroll={scroll} stick={stick}
      className="row" labelClass="role" />
  }
  const view = render(<Transcript />)
  const row = view.getByRole('article')
  expect(scroll.current.scrollTop).toBe(1200)
  stick.current = false
  scroll.current.scrollTop = 128
  update({ streaming: [{ attemptId: 'a', text: '开头 **继续**' }] })
  expect(view.getByText('继续').tagName).toBe('STRONG')
  expect(view.getByRole('article')).toBe(row)
  expect(scroll.current.scrollTop).toBe(128)
  expect(parentRenders).toBe(1)
  update({ activeTurnSeq: 22 })
  expect(view.queryByRole('article')).toBeNull()
  update({ sessionId: 'other' })
  expect(view.queryByRole('article')).toBeNull()
  update({ streaming: [{ attemptId: 'retry', text: '重试' }] })
  expect(view.queryByRole('article')).toBeNull()
  update({ streaming: [] })
  expect(view.queryByRole('article')).toBeNull()
  view.unmount()
  expect(listeners.size).toBe(0)
})

it('opens the native thinking panel, follows live output, folds once on the first answer and allows reopening', () => {
  const thought = (text: string) => ({ attemptId: 'live', read: () => text, startedAt: Date.now() - 2000 })
  const original: ConversationState = {
    phase: 'subscribed', sessionId: 'main', activeTurnSeq: 22, running: true, sending: false,
    messages: [], activity: null, draft: '', error: null, modelSelection: null, modelError: false,
    streaming: [], thinking: true, deepSeekThinking: thought('刚开始'),
  }
  let latest = original
  const listeners = new Set<() => void>()
  const chat: ConversationStore = {
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    getSnapshot: () => latest,
  }
  const update = (patch: Partial<ConversationState>) => act(() => {
    latest = { ...latest, ...patch }
    for (const listener of listeners) listener()
  })
  const view = render(<StreamingReply t={t} conversation={chat} state={original}
    scroll={{ current: null }} stick={{ current: true }} className="row" labelClass="role" />)
  const button = () => view.getByRole('button', { name: /思考/ })
  expect(button().getAttribute('aria-expanded')).toBe('true')
  expect(view.getByText('刚开始')).toBeTruthy()
  expect(view.container.querySelector('[data-streaming=true]')).toBeNull()
  fireEvent.click(button())
  update({ deepSeekThinking: thought('下一步 <img src="x">') })
  expect(button().getAttribute('aria-expanded')).toBe('false')
  expect(view.queryByText(/下一步/)).toBeNull()
  fireEvent.click(button())
  expect(view.getByText(/下一步/)).toBeTruthy()
  expect(view.container.querySelector('img')).toBeNull()
  const panel = view.getByText(/下一步/)
  Object.defineProperties(panel, { scrollHeight: { value: 600 }, clientHeight: { value: 140 } })
  update({ deepSeekThinking: thought('有新内容') })
  expect(panel.scrollTop).toBe(600)
  panel.scrollTop = 100
  fireEvent.scroll(panel)
  update({ deepSeekThinking: thought('完整思考示例') })
  expect(panel.scrollTop).toBe(100)
  update({ thinking: false, streaming: [{ attemptId: 'live', text: '正文' }] })
  expect(view.getByText('正文')).toBeTruthy()
  expect(button().getAttribute('aria-expanded')).toBe('false')
  expect(view.queryByText('完整思考示例')).toBeNull()
  fireEvent.click(button())
  update({ streaming: [{ attemptId: 'live', text: '正文增长' }] })
  expect(view.getByText('完整思考示例')).toBeTruthy()
  expect(view.getByText('正文增长')).toBeTruthy()
  update({ sessionId: 'other' })
  expect(view.queryByRole('article')).toBeNull()
})

it('respects scrolling before the queued scroll event and resumes only back at the live edge', () => {
  let height = 800
  const row = () => <ThinkingPanel active t={t} output={{ read: () => '模拟文字' + height }} />
  const view = render(row())
  const panel = view.getByRole('region')
  Object.defineProperties(panel, { scrollHeight: { get: () => height }, clientHeight: { value: 200 } })
  view.rerender(row())
  expect(panel.scrollTop).toBe(800)
  // Simulate the actual DOM offset changing before Electron dispatches scroll.
  for (const offset of [0, 100, 700]) {
    panel.scrollTop = offset
    height += 200
    view.rerender(row())
    expect(panel.scrollTop).toBe(offset)
  }
  panel.scrollTop = height - panel.clientHeight
  height += 200
  view.rerender(row())
  expect(panel.scrollTop).toBe(height)
  fireEvent.click(view.getByRole('button'))
  fireEvent.click(view.getByRole('button'))
  const reopened = view.getByRole('region')
  Object.defineProperties(reopened, { scrollHeight: { value: height }, clientHeight: { value: 200 } })
  view.rerender(row())
  expect(reopened.scrollTop).toBe(height)
})

it('keeps a manual reopen when the answer settles, without carrying it to a retry or another pane', () => {
  const output = { read: () => '思考样例', startedAt: 123, endedAt: 800 }
  const scroll = { current: document.createElement('div') }
  Object.defineProperties(scroll.current, { scrollHeight: { value: 800 }, clientHeight: { value: 600 } })
  const stick = { current: true }
  const row = (stage: string, session: string, start = 123) => (
    <ThinkingScope key={session} scroll={scroll} stick={stick} setAbove={() => {}}>
      <ThinkingPanel key={stage} t={t} output={{ ...output, startedAt: start }} turnSeq={5} />
    </ThinkingScope>
  )
  const view = render(row('writing', 'main'))
  fireEvent.click(view.getByRole('button', { name: /思考过程/ }))
  expect(stick.current).toBe(false)
  view.rerender(row('settled', 'main'))
  expect(view.getByText('思考样例')).toBeTruthy()
  view.rerender(row('retry', 'main', 777))
  expect(view.queryByText('思考样例')).toBeNull()
  view.rerender(row('settled', 'side'))
  expect(view.queryByText('思考样例')).toBeNull()
})

it('keeps one newline in the paragraph text for both soft and hard breaks', () => {
  const view = render(<ReplyContent t={t} text={'甲\n乙'} streaming />)
  expect(view.container.querySelector('p')?.textContent).toBe('甲\n乙')
  view.rerender(<ReplyContent t={t} text={'甲  \n乙'} />)
  expect(view.container.querySelector('p')?.textContent).toBe('甲\n乙')
})

it('lays out an explicitly requested number of prose paragraphs without rewriting the answer', () => {
  const count = requestedParagraphs('请用中文写一篇约600字的短文，介绍四季的变化，分四段。')
  expect(count).toBe(4)
  expect(requestedParagraphs('写一篇文章，分成 3 个自然段。')).toBe(3)
  expect(requestedParagraphs('请写一段文字，不要分四段。')).toBeUndefined()
  expect(requestedParagraphs('把代码分四段。')).toBeUndefined()
  expect(requestedParagraphs('介绍四季的变化。')).toBeUndefined()
  const parts = ['春','夏','秋','冬'].map(season => (season + '日的清晨，阳光照在河面上。').repeat(10))
  const answer = parts.join('')
  const view = render(<ReplyContent t={t} text={answer} paragraphCount={count} />)
  const paragraphs = () => [...view.container.querySelectorAll('p')].map(p => p.textContent)
  expect(paragraphs()).toEqual(parts)
  fireEvent.click(view.getByRole('button', { name: /查看原文/ }))
  expect(paragraphs()).toEqual([answer])
  fireEvent.click(view.getByRole('button', { name: /分段阅读/ }))
  expect(paragraphs().join('')).toBe(answer)
  for (const props of [
    { text: answer, streaming: true }, { text: answer.slice(0, 42) },
    { text: parts.join('\n') }, { text: parts.join('\n\n') }, { text: '**标题**' + answer },
    { text: '> ' + answer }, { text: '    ' + answer }, { text: 'https://example.com/' + answer },
  ]) {
    view.rerender(<ReplyContent t={t} {...props} paragraphCount={count} />)
    expect(view.queryByRole('button', { name: /查看原文|分段阅读/ })).toBeNull()
  }
})

const chartStart = '\x60\x60\x60athena-chart'
const chartEnd = '\x60\x60\x60'

it('shows a readable comparison table and a chart with labeled values', () => {
  const text = ['**先看结论**', '', '| 地区 | 办件量 |', '| --- | --- |', '| 莲湖 | 12 |', '',
    chartStart, '{"type":"bar","title":"各区办件量","unit":"件","labels":["莲湖","新城"],"values":[12,18]}', chartEnd].join('\n')
  const view = render(<ReplyContent t={t} text={text} />)
  expect(view.getByRole('columnheader', { name: '办件量' })).toBeTruthy()
  expect(view.getByRole('cell', { name: '12' })).toBeTruthy()
  expect(view.getByText('各区办件量')).toBeTruthy()
  expect(view.getByText('18 件')).toBeTruthy()
  expect(view.queryByText(/athena-chart/)).toBeNull()
})

it('waits for a complete streaming chart, then draws the trend and exposes its data', () => {
  const partial = [chartStart, '{"type":"line","title":"本周趋势","labels":["周一","周二"],"values":[12,18]}'].join('\n')
  const view = render(<ReplyContent t={t} text={partial} streaming />)
  expect(view.getByText('正在生成图表…')).toBeTruthy()
  expect(view.queryByText(/"labels"/)).toBeNull()
  view.rerender(<ReplyContent t={t} text={`${partial}\n${chartEnd}`} />)
  expect(view.getByText('本周趋势')).toBeTruthy()
  expect(view.getByText('查看图表数据')).toBeTruthy()
  expect(view.container.querySelector('polyline')?.getAttribute('points')).toContain(',')
})
