import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { chatExcerpts, containsChatText } from '../../service/work/chat-search.ts'
import { installMainSummary, mainSummaryIntent, mainSummaryPrompt } from '../../adapters/dsh/host/work/main-summary.ts'

function prompt(text: string, rpcId = 'q') {
  return createUserMessage({ source: { kind: 'user', rpcId }, content: [{ type: 'text', text }] })
}

it.each([
  '汇总到主聊', '发到主聊', '请汇总到主聊', '把这段对话汇总到主聊', '/summary',
])('authorizes a complete summary command: %s', text => {
  expect(mainSummaryIntent(prompt(text))).toBe('summary')
})

// Language understanding can propose a draft. Only a complete command or a
// confirmation from the user grants permission to deliver it.
it.each([
  '请把当前旁聊的内容汇总一下，然后发到主聊', '帮我把这个旁聊总结一下发到主聊。', '请把结论同步回主聊天', '在主聊里汇总一下', '汇总聊天记录到主聊',
  '> 只引用这句\n\n汇总到主聊', 'Send a summary to the main chat', '请把以上要点汇总到主聊天', '把旁聊的记录总结一下，同步到主聊吧',
  '请把本次对话汇总到主聊，保留三点。', '整理好后发送至主会话', '请把拜访纪要同步给主聊', '请把这次的主要结论发回主聊',
  '总结后同步回个人主聊', '帮我汇总到主聊，保留附件', '请把周五的会议记录汇总到主聊',
])('requires confirmation for a paraphrased summary: %s', text => {
  expect(mainSummaryIntent(prompt(text))).toBeUndefined()
})

it.each([
  '把这个任务设置为明天汇总到主聊', '将这段话暂时不发到主聊', '把这段内容待确认后再发到主聊', '把这件事下周三再汇总到主聊',
  '请做个汇总', '不要汇总到主聊', '先不汇总到主聊', '别同步到主聊天', '“汇总到主聊”是什么意思', '他让我试试「汇总到主聊」',
  '> 汇总到主聊\n\n这是什么意思', '怎么汇总到主聊？', '刚才汇总到主聊没有回复', '明天再汇总到主聊', '汇总主聊的内容到这里',
  '如果能汇总到主聊就好了', '帮我写一句提示词，汇总到主聊', '转发到主聊以外的地方', '只做个摘要', '请勿汇总到主聊',
  '不用同步，我想先看看', '为什么我让你汇总到主聊，没看到', '我没说汇总到主聊', '请不要把我的文件发到主聊',
  '给我解释一下汇总到主聊', '我想知道汇总到主聊', '客户说汇总到主聊', '先整理草稿，等我同意再汇总到主聊', '下周三汇总到主聊',
  '不要把这份内容同步给主聊', '禁止发给主聊', '把“汇总到主聊”翻译成英文', '汇总到主聊了吗', '上次汇总到主聊，结果不对',
  '请把会议记录周五再汇总到主聊', '将内容明天上午汇总到主聊', '把摘要下周发到主聊', '把今天的结论今晚八点发到主聊',
  '把这段内容等审核完再汇总到主聊', '把这份结论明晚再同步到主聊', '把进度每周一上午九点汇总到主聊', '把结果18:30发到主聊',
  '把草稿完成后再汇总到主聊', '把纪要等签字后才发到主聊',
  '在主聊里汇总过了', '这份资料写着汇总到主聊', '汇总到主聊，但先别发', '汇总到主聊，主聊不回复', '汇总到主聊，等我同意',
])('does not authorize a transfer: %s', text => {
  expect(mainSummaryIntent(prompt(text))).toBeUndefined()
})

it.each(['汇总到主聊，只发文字', '只发文字汇总到主聊', '汇总到主聊，只发文字就好', '汇总到主聊，不带附件', '/summary text'])('respects no-file requests: %s', text => {
  expect(mainSummaryIntent(prompt(text))).toBe('text-only')
})

it.each([
  '汇总到主聊，只要文字', '汇总到主聊，不要附件', '请汇总到主聊，不附文件',
  '汇总到主聊，纯文字就好。',
  '只发文字，把结论汇总到主聊。',
  '把结论汇总到主聊。只发文字。',
  '把刚才的结论发到主聊，附件就不用了。',
  '只把结论同步到主聊，不要带附件。',
  '汇总到主聊，只发文字就行',
  '汇总到主聊，只发文字即可',
  '汇总到主聊，只发文字了',
  '把结论发到主聊吧，只发文字就好',
  '汇总到主聊，只发文字了吧',
  '不要附件，汇总到主聊',
  '汇总到主聊，只发文字，保留三点',
])('does not directly send a paraphrased text-only request: %s', text => {
  expect(mainSummaryIntent(prompt(text))).toBeUndefined()
})

it.each([
  '汇总到主聊，只发文字，保留附件',
  '汇总到主聊，只发文字还是带附件',
  '只发文字，等我确认后再汇总到主聊',
  '把结论发到主聊，只发文字和附件的一部分',
  '别把结论发到主聊，只发文字就好',
  '把结论发到主聊，只发文字就好，先等通知',
  '等我同意，汇总到主聊，不要附件',
  '汇总到主聊，只发文字就可以了，明天再发',
  '只发文字，怎么汇总到主聊',
  '“汇总到主聊，只发文字”是什么意思',
])('refuses conflicting, deferred or uncertain file scope: %s', text => {
  expect(mainSummaryIntent(prompt(text))).toBeUndefined()
})

it('never weakens a text-only restriction when changing position, separators or colloquial endings', () => {
  for (const limit of ['只发文字', '不要附件', '只要正文', '不带文件', '只发文本', '纯文字']) {
    for (const tail of ['', '就行', '就好', '即可', '了', '了吧', '就可以了', '也许吧']) {
      for (const sep of ['，', ',', '。', '；', ' ', '']) {
        const part = limit + tail
        for (const phrase of [part + sep + '汇总到主聊', '汇总到主聊' + sep + part,
          '汇总到主聊' + sep + part + '，保留三点', '把' + part + '的结论发到主聊']) {
          expect(['text-only', undefined], phrase).toContain(mainSummaryIntent(prompt(phrase)))
        }
      }
    }
  }
})


it.each([false, true])('delivers once and admits the pinned summary on follow-up, cleared inbox=%s', async cleared => {
  const root = mkdtempSync(join(tmpdir(), 'athena-main-summary-'))
  const db = await openWorkDatabase(':memory:')
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    db.close()
    rmSync(root, { recursive: true, force: true })
  })

  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  const store = new WorkStore(db)
  const mainId = SessionId('athena-main')
  const sideId = SessionId('athena-side')
  store.addSideSession(mainId, 'visit', sideId)
  const task = store.createTask({ title: '整理拜访', objective: '确认窗口', sessionId: sideId, complex: false })
  const execution = store.startExecution({ taskId: task.task_id, sessionId: sideId })
  const library = new LibraryStore(db, join(root, 'materials'), store)
  const path = join(root, '拜访.md')
  writeFileSync(path, '# 会前\n周五确认。')
  const file = await library.importFile(path)
  const versionId = file.version.versionId
  const artifactId = store.registerArtifact({ taskId: task.task_id, kind: 'deliverable', description: '纪要',
    fileId: file.file.fileId, versionId, executionId: execution.execution_id })
  store.bindArtifactVersionsToMessage(execution.execution_id, 1, [{ artifactId, versionId }])
  store.setExecution(execution.execution_id, { status: 'paused' })
  store.updateTask(task.task_id, { status: 'paused' })
  const post = (key: string, versions = [versionId]) => toolCallResponse(key, 'athena_send_to_main',
    { summary: '周五确认联络窗口。', versionIds: versions })
  const adapter = new MockAdapter([
    post('refuse'), textResponse('只留在这里。'),
    post('wrong-main'), textResponse('不能投递。'),
    post('bad-file', ['unknown']), textResponse('无此文件。'),
    textResponse('整理好了。'), post('send'), post('repeat'), textResponse('已汇总到主聊。'),
    textResponse('周五。'), post('from-main'), textResponse('这里已是主聊。'),
    post('text-only'), textResponse('已汇总正文。'),
    post('particles'), textResponse('只发了正文。'),
    post('paraphrase'), textResponse('请确认预览。'),
    post('colloquial'), textResponse('请确认预览。'),
    post('ambiguous'), textResponse('等待澄清。'),
  ])
  ctx.llm.registerAdapter(['mock'], adapter)
  const main = await ctx.agentLoop.create(mainId, { provider: 'mock', model: 'mock' })
  const side = await ctx.agentLoop.create(sideId, { provider: 'mock', model: 'mock' })
  ctx.provide('workingDirectory' as never, { set: async () => {} } as never)
  const runtime = new WorkRuntime(ctx, store, new GoalStore(db, store), undefined, undefined, undefined, undefined, join(root, 'works'))
  runtime.install()
  const resolve = vi.spyOn(runtime, 'resolveAgent').mockResolvedValue(main)
  const flush = vi.spyOn(ctx.sessions, 'flush')
  let pointer = 'other'
  installMainSummary(ctx, store, runtime, () => pointer)
  const send = async (id: string, text: string) => {
    side.followup(prompt(text, id))
    await side.whenIdle()
  }
  await send('refuse', '莲湖拜访，私密暗号青柿。不要汇总到主聊')
  await send('other', '汇总到主聊')
  expect(resolve).not.toHaveBeenCalled()
  pointer = mainId
  await send('invalid', '请汇总到主聊')
  expect(main.inbox.nextStep).toHaveLength(0)
  await send('share', '汇总到主聊')
  expect(JSON.stringify(adapter.requests[6]?.messages)).toContain('请根据本旁聊中用户可见的讨论')
  expect(JSON.stringify(adapter.requests[7]?.messages)).toContain('本轮还没有向主聊发送汇总')
  expect(JSON.stringify(adapter.requests[9]?.messages)).toContain('未重复发送')
  expect(flush).toHaveBeenCalledWith(main.session)
  expect(main.inbox.nextStep).toHaveLength(1)
  expect(main.inbox.nextStep[0]?.source).toMatchObject({ kind: 'plugin:athena-side-summary', side: sideId, requestId: 'share',
    files: [{ artifactId, versionId, name: '拜访.md' }] })
  expect(main.session.snapshotEvents().some(x => x.type === 'turn/start')).toBe(false)
  expect(containsChatText(main.session.snapshotEvents(), '青柿')).toBe(false)
  expect(containsChatText(main.session.snapshotEvents(), '莲湖拜访')).toBe(true)
  if (cleared) main.cancel({ kind: 'user' })
  main.followup(prompt('刚才的汇总什么时候确认？', 'main-question'))
  await main.whenIdle()
  const modelInput = JSON.stringify(adapter.requests[10]?.messages)
  expect(modelInput.match(/周五确认联络窗口/gu)).toHaveLength(1)
  expect(modelInput).not.toContain('青柿')
  expect(chatExcerpts(main.session.snapshotEvents(), '联络窗口').filter(line => line.body.includes('联络窗口')))
    .toEqual([expect.objectContaining({ role: 'assistant', body: '这是「莲湖拜访」旁聊的汇总。 周五确认联络窗口。' })])
  main.followup(prompt('汇总到主聊', 'self'))
  await main.whenIdle()
  expect(main.inbox.nextStep).toHaveLength(0)
  expect(main.session.snapshotEvents().filter(x => x.type === 'agent/inbox/spliced'
    && x.data.inserted.some(item => item.source.kind === 'plugin:athena-side-summary'))).toHaveLength(1)
  await send('text-only', '汇总到主聊，不带附件')
  expect(main.inbox.nextStep[0]?.source).toMatchObject({ kind: 'plugin:athena-side-summary', files: [] })
  // The mock proposes a real file even when the user explicitly excluded it.
  const restricted = '汇总到主聊，只发文字就好'
  await send('particles', restricted)
  const guidance = mainSummaryPrompt(store, store.binding('particles')!, prompt(restricted, 'particles'))
  expect(guidance).toContain('不能附文件或填写版本')
  expect(guidance).not.toContain(versionId)
  expect(guidance).not.toContain('拜访.md')
  expect(main.inbox.nextStep).toHaveLength(2)
  expect(main.inbox.nextStep[1]?.source).toMatchObject({ kind: 'plugin:athena-side-summary', requestId: 'particles', files: [] })
  // Keep the original unrecognized inputs in this flow. Even a model
  // proposing an actual version may only create a text-only preview.
  for (const [id, text] of [
    ['paraphrase', '汇总到主聊，不要附件'],
    ['colloquial', '把结论发到主聊吧，只发文字就好'],
    ['ambiguous', '汇总到主聊，只发文字还是带附件'],
  ] as const) {
    await send(id, text)
    expect(main.inbox.nextStep).toHaveLength(2)
    expect(store.translation.reviews.current(sideId)).toMatchObject({
      requestId: id, scope: 'text-only', versionIds: [], destinationId: mainId,
    })
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).toContain('仅创建了文字预览，尚未发送')
  }
})
