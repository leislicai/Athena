import { expect, it } from 'vitest'
import { conversationGuidance } from '../../service/assistant/communication.ts'
import { BUILTIN_ASSISTANTS } from '../../service/assistant/builtins.ts'

it('keeps discussion separate from writing and from user decisions, for all default roles', () => {
  const chat = conversationGuidance()
  expect(chat).toContain('追问只补新信息')
  expect(chat).toContain('具体表达以用户本次要求为先')
  expect(chat).toContain('正式正文或指定格式时充分展开')
  expect(chat).toContain('用户指定段数时按要求分段，段与段之间空一行')
  expect(chat).toContain('无需为凑字数反复计数')
  expect(chat).toContain('不替用户做决定')
  expect(chat).toContain('自己的上轮回复不能作为事实依据')
  expect(chat).toContain('用户指定的长度、必填项优先')
  expect(chat).toContain('转述他人观点只引用原话')
  expect(chat).not.toContain('计划卡')
  for (const role of BUILTIN_ASSISTANTS) {
    expect(role.instructions).not.toContain('先说明结论、完成事项与下一步')
    expect(role.instructions).toContain('多步骤工作先展示计划并等待确认')
  }
})

it('only adds the cue for the current task, keeping the same conversational voice', () => {
  const chat = conversationGuidance()
  const plan = conversationGuidance('plan_pending')
  const delivery = conversationGuidance('awaiting_confirm')
  expect(plan.startsWith(chat)).toBe(true)
  expect(delivery.startsWith(chat)).toBe(true)
  expect(plan).toContain('计划卡')
  expect(plan).not.toContain('验收')
  expect(delivery).toContain('不要把待验收说成已通过')
  expect(delivery).not.toContain('计划卡')
  expect(conversationGuidance('confirmed')).toContain('不代表长期目标已经实现')
  expect(conversationGuidance('interrupted')).toContain('别声称仍在执行')
  expect(conversationGuidance()).toBe(chat)
})
