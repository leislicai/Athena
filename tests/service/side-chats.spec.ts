import { chatExcerpts, containsChatText, searchChatHistory } from '../../service/work/chat-search.ts'
import { expect, it } from 'vitest'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

const chatText = (text: string) => [{ type: 'user/message', seq: 1,
  data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } }] as unknown as Parameters<typeof containsChatText>[0]

it('keeps authorized history matches across corrupt and absent sessions, then rechecks visibility', async () => {
  const ids = ['main', 'retired', 'offline', 'missing', 'visible']
  const read: string[] = []
  const result = await searchChatHistory({ query: 'cafe\u0301  试点', withCoverage: true }, new AbortController().signal,
    () => ids.slice(), async id => {
      read.push(id)
      if (id === 'offline') throw new Error('private file path')
      if (id === 'missing') return
      if (id === 'visible') ids.splice(ids.indexOf('retired'), 1)
      return chatText('今天 CAFÉ\n试点')
    })
  expect(read).toEqual(['main', 'retired', 'offline', 'missing', 'visible'])
  expect(result).toEqual({ ids: ['main', 'visible'], partial: true, truncated: false })
})

it('keeps the original array contract, caps transcript matches at sixty and skips empty or oversized queries', async () => {
  const list = () => Array.from({ length: 62 }, (_, n) => 's' + n)
  const signal = new AbortController().signal
  let count = 0
  const read = async () => { count++; return chatText('100%_done') }
  for (const query of ['    ', 'a'.repeat(257)]) expect(await searchChatHistory({ query }, signal, list, read)).toEqual([])
  expect(count).toBe(0)
  expect(await searchChatHistory({ query: '%_' }, signal, list, read)).toEqual(list().slice(0, 60))
  expect(count).toBe(60)
  expect(await searchChatHistory({ query: '%_', withCoverage: true }, signal, list, read))
    .toEqual({ ids: list().slice(0, 60), partial: false, truncated: true })
  expect(count).toBe(120)
})

it('propagates a cancellation during the final read instead of returning a partial hit', async () => {
  const controller = new AbortController()
  const run = searchChatHistory({ query: '项目', withCoverage: true }, controller.signal, () => ['main'], async () => {
    controller.abort()
    return chatText('项目')
  })
  await expect(run).rejects.toMatchObject({ name: 'AbortError' })
})

it('keeps side chat history and work indexes separate while surfacing receipts in its own main chat', async () => {
  const db = await openWorkDatabase(':memory:')
  try {
    const store = new WorkStore(db)
    store.addSideSession('main', 'a', 'session-a')
    store.addSideSession('main', 'b', 'session-b')
    expect(store.sideSession('other', 'a')).toBeUndefined()
    expect(store.conversation('main').sideChats).toHaveLength(0)
    expect(store.conversationIds('main')).toEqual(['main'])
    store.nameSideChat('session-a', '  青岚   排版  ')
    store.nameSideChat('session-a', '第二条消息不会改名')
    store.nameSideChat('session-b', '海棠')
    const task = store.createTask({ title: '排版', objective: '清单', sessionId: 'session-a', complex: false })
    store.upsertBinding({ sessionId: 'session-a', requestId: 'r', taskId: task.task_id, origin: 'human', userSeq: 9 })
    expect(store.conversationIds('other')).toEqual(['other'])
    expect(store.conversationIds('main').sort()).toEqual(['main', 'session-a', 'session-b'])
    const main = store.conversation('main')
    expect(main.bindings).toEqual([])
    expect(main.tasks).toEqual([])
    expect(main.sideChats?.find(item => item.id === 'a')).toMatchObject({ title: '青岚 排版', tasks: [{ title: '排版' }] })
    expect(store.conversation('other').sideChats).toEqual([])
    expect(store.conversation('session-b').tasks).toEqual([])
    expect(store.conversation('session-a').bindings[0]?.requestId).toBe('r')
    expect(store.mainFor('session-b')).toBe('main')
  } finally { db.close() }
})

it('scopes the original prompt sequence to its own chat even if another chat continues the same work', async () => {
  const db = await openWorkDatabase(':memory:')
  try {
    const store = new WorkStore(db)
    store.addSideSession('root', 'a', 'first')
    store.addSideSession('root', 'b', 'second')
    const task = store.createTask({ sessionId:'first', originUserSeq:2, title:'排版', objective:'清单', complex:false })
    store.upsertBinding({ sessionId:'second', requestId:'second-turn', taskId:task.task_id, origin:'human', userSeq:21 })
    expect(store.conversation('first').tasks[0]?.originUserSeq).toBe(2)
    const second = store.conversation('second')
    expect(second.bindings[0]?.userSeq).toBe(21)
    expect(second.tasks[0]?.taskId).toBe(task.task_id)
    expect(second.tasks[0]?.originUserSeq).toBeUndefined()
    expect(store.summary(task).originUserSeq).toBe(2)
  } finally { db.close() }
})

it('keeps DeepSeek thinking out of chat matches and adjacent excerpts', () => {
  const events = [
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '问候' }] } },
    { type: 'assistant/message', seq: 2, data: {
      message: { source: { kind: 'model', provider: 'deepseek-official' }, content: [
        { type: 'reasoning', text: '独立思考样例' }, { type: 'text', text: '你好' },
      ] },
      stream: [{ type: 'reasoning-chunks', texts: ['思考增量'] }],
    } },
  ] as unknown as Parameters<typeof containsChatText>[0]
  expect(containsChatText(events, '思考')).toBe(false)
  expect(chatExcerpts(events, '思考')).toEqual([])
  expect(chatExcerpts(events, '问候').map(line => line.body)).toEqual(['问候', '你好'])
})

it('finds literal text across Chinese blocks and excludes private context, tools and drafts', () => {
  const events = [
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '请补上排版日期。' }] } },
    { type: 'user/message', data: { source: { kind: 'plugin:athena-context' }, content: [{ type: 'text', text: '私有上下文' }] } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '交付文' }, { type: 'text', text: '件 V2' }, { type: 'thinking', text: '推理' }] } } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '调用中' }, { type: 'tool-call', arguments: '工具参数' }] } } },
    { type: 'tool/result', data: { message: { content: [{ type: 'text', text: '工具结果' }] } } },
  ] as unknown as Parameters<typeof containsChatText>[0]
  expect(chatExcerpts(events, '排版日期').map(line => [line.role, line.body])).toMatchInlineSnapshot(`
    [
      [
        "user",
        "请补上排版日期。",
      ],
      [
        "assistant",
        "交付文件 V2",
      ],
    ]
  `)
  expect(containsChatText(events, '排版日期')).toBe(true)
  expect(containsChatText(events, '文件  v2')).toBe(true)
  for (const term of ['私有上下文', '推理', '调用中', '工具参数', '工具结果', '']) {
    expect(containsChatText(events, term)).toBe(false)
    expect(chatExcerpts(events, term)).toEqual([])
  }
})

it('scopes shared work to one personal tree, keeping discussion and message numbers local', async () => {
  const db = await openWorkDatabase(':memory:')
  try {
    const store = new WorkStore(db)
    store.addSideSession('root', 'a', 'first')
    store.addSideSession('root', 'b', 'second')
    store.addSideSession('foreign', 'c', 'unrelated')
    const visit = store.createTask({ sessionId: 'first', title: '整理莲湖拜访待办', objective: '回访', complex: true, awaitingStart: true })
    const other = store.createTask({ sessionId: 'unrelated', title: visit.title, objective: '外部项目', complex: false })
    for (const session of ['root', 'first', 'second']) expect(store.personalTasks(session).map(t => t.task_id)).toEqual([visit.task_id])
    store.beginDiscussion('second', 'discussion')
    store.discussTask('second', 'discussion', other)
    expect(store.discussionTasks('second')).toEqual([])
    store.discussTask('second', 'discussion', visit)
    expect(store.discussionTasks('second')).toEqual([visit.task_id])
    expect(store.discussionTasks('root')).toEqual([])
    expect(() => store.startExecution({ taskId: visit.task_id, sessionId: 'unrelated' })).toThrow()
    const draft = store.createPlan(visit.task_id, '核对', [{ title: '先回访' }], 12, undefined, 'second')
    const next = store.revisePlan(draft.plan_id, draft.version, '核对名单', [{ title: '再回访' }])
    expect(store.planSession(next.plan_id)).toBe('second')
    expect(store.conversation('first').plans).toEqual([])
    expect(store.conversation('second').plans).toHaveLength(2)
    expect(store.task(visit.task_id)?.session_id).toBe('first')
  } finally { db.close() }
})

it('removes only the side chat from discovery while preserving its independently recorded work and outcome', async () => {
  const db = await openWorkDatabase(':memory:')
  try {
    const store = new WorkStore(db)
    store.addSideSession('root', 'a', 'first')
    store.nameSideChat('first', '莲湖')
    const task = store.createTask({ sessionId: 'first', title: '拜访', objective: '回访', complex: false })
    const execution = store.startExecution({ taskId: task.task_id, sessionId: 'first' })
    const change = (action: 'rename' | 'archive' | 'restore' | 'delete', title?: string) =>
      store.changeSideChat('root', { action, id: 'a', ...(title === undefined ? {} : { title }) })
    expect(() => store.changeSideChat('root', { action: 'delete', id: 'root' })).toThrow()
    expect(() => store.changeSideChat('other', { action: 'delete', id: 'a' })).toThrow()
    expect(() => change('delete')).toThrow()
    expect(() => change('rename', '  ')).toThrow()
    expect(() => change('rename', 'a'.repeat(81))).toThrow()
    change('rename', ' 莲湖  回访 ')
    change('archive')
    expect(store.conversation('root').sideChats?.[0]).toMatchObject({ title: '莲湖 回访', archived: true })
    expect(store.conversationIds('root')).toContain('first')
    change('restore')
    expect(store.conversation('root').sideChats?.[0]?.archived).toBeFalsy()
    store.finalizeResult(execution.execution_id, { messageSeq: 12, report: { status: 'done', summary: '名单已完成' } })
    change('delete')
    expect(store.conversationIds('root')).toEqual(['root'])
    expect(store.conversation('root').sideChats).toEqual([])
    expect(store.personalTasks('root')[0]?.task_id).toBe(task.task_id)
    expect(store.detail(task).results[0]?.report.summary).toBe('名单已完成')
    expect(() => store.deliverySession(task)).toThrow()
    expect(store.task(task.task_id)?.status).toBe('cancelled')
    expect(store.today().groups.needsYou).toEqual([])
    expect(store.today().unreadResultSeq).toBe(0)
    expect(store.personalTasks('first')).toEqual([])
    expect(() => change('restore')).toThrow()
  } finally { db.close() }
})
