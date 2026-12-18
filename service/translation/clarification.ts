import type { Guidance, ReportInput, ReportState } from '../../contracts/translation.ts'
import { purposeOf, reportFacts } from './requirements.ts'

const questions = {
  purpose: {
    question: '这次汇报结束后，你希望听众了解进展，还是做出一个决定？',
    options: ['只讲进度', '申请扩大试点', '争取预算', '先给一版'],
  },
  pilot_department: {
    question: '你想让哪个部门先试用？有具体场景的话，我可以用它来写开场。',
    options: ['还没定，先给一版'],
  },
} as const

/** Only handle a narrow, optional conversation about a report. No delivery paths here. */
export function decideClarification(input: ReportInput): Guidance {
  const text = input.text.replace(/^\s*>.*$/gmu, '').trim()
  if (input.ambiguousRecipient) return { action: 'clarify_action', topic: 'recipient', question: '有同名的收件人，你指的是哪一位？' }
  if (input.missingTimingEvidence) return { action: 'clarify_action', topic: 'evidence', question: '现有材料只有演示记录，无法证明节省了多少时间。要把这部分改成申请补测吗？' }
  if (!text || text.length > 600 || /主聊|主会话|定时|每天|提醒我|(?:发送|发给|发到|转发|投递)|[“”「」`]|示例|提示词|翻译|不要做|不用做|别做|取消|先不(?!要?问)|先聊|换个话题|解释一下/u.test(text)) return { action: 'pass' }
  const interview = /(?:问我|向我提问|采访我|访谈).{0,20}(?:写一版|出一版|写汇报|信息充足)/u.test(text)
  const fresh = interview || /^(?:我)?(?:想要|需要|要)(?:一份|一个|个|份).{0,28}汇报/u.test(text)
    || /^(?:(?:请你?|给我|帮我|麻烦你?|想|我想|需要|我要|先|直接|再|重新|明天|今天|给.{1,8}领导|为我|来)){0,6}(?:做|写|弄|起草|整理|准备|出|拟|生成|改写|搞|来).{0,42}汇报/u.test(text)
  const needsTiming = [text, ...(input.requirements ?? [])].some(t =>
    /(?:核实|展示|实测|量化|计算|说明|汇报).{0,18}(?:节省|节约|缩短).{0,8}(?:时间|时长|分钟)/u.test(t)
    && !/不用|无需|别写|不再|取消/u.test(t))
  if (fresh && needsTiming && input.materials?.some(m =>
    /(?:没有|缺少|尚无|未提供|缺乏)(?:实际|有效)?(?:计时|测时|耗时)(?:数据|记录|结果)/u.test(m))) {
    return { action:'clarify_action', topic:'evidence', question:'现有材料缺少计时依据，无法证明节省了多少时间。要把这部分改成申请补测吗？' }
  }
  const prev = input.previous
  const skip = /别问|不(?:要|用)?问|直接(?:帮我)?(?:做|写|出|给)|先.{0,9}(?:一版|初稿|小样|样稿|草稿|提纲)|你决定|你来定|按你|没想好|还没定|不(?:知道|清楚|确定)|随你/u.test(text)
  const purpose = purposeOf(text)
  const facts = reportFacts(text, fresh ? {} : prev)
  const relevant = !/[?？]|^(?:看一下|帮我查|换个|查一下|为什么|怎么)/u.test(text)
    && (purpose || skip || (prev?.pending === 'pilot_department' && facts.departmentKnown)
      || /汇报给|试用场景|讲进[度展]|控制在.{1,4}分钟/u.test(text))
  if (!fresh && !(prev?.pending && relevant)) return { action: 'pass' }
  // Infer the meeting purpose from a selected agenda only, never from arbitrary document instructions.
  const fromTask = input.requirements?.map(purposeOf).findLast(Boolean)
  const agenda = input.materials?.some(t => t.split(/[。！？\n]/u).some(line =>
    /(?:议程|会议主题|会议目的).{0,36}(?:进展通报|进度汇报|进展汇报)/u.test(line) && !/取消|不是|不再|原定|改为/u.test(line)))
  const known = purpose ?? (fresh ? undefined : prev?.purpose) ?? fromTask ?? (agenda ? 'progress' : undefined)
  const basis = purpose || (!fresh && prev?.purpose) ? 'user' : fromTask ? 'task' : agenda ? 'agenda' : 'assumption'
  const state: ReportState = { ...facts, ...(known ? { purpose: known } : {}), ...(skip ? { skip: true } : {}) }
  if (!skip && !known && fresh) return { action: 'ask', state: { ...state, pending: 'purpose' }, topic: 'purpose', ...questions.purpose }
  if (!skip && known === 'pilot' && !facts.departmentKnown && (fresh || prev?.pending === 'purpose')) {
    return { action: 'ask', state: { ...state, pending: 'pilot_department' }, topic: 'pilot_department', ...questions.pilot_department }
  }
  return { action: 'draft', basis, state }
}
