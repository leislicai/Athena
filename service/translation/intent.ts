import type { Scope } from '../../contracts/translation.ts'

/** Only classify original human text. Identity and active turn checks belong to the host. */
export function recognizeSummary(text: string): Scope | undefined {
  const input = text.replace(/^\s*>.*$/gmu, '').trim()
  // Match an instruction, not a mention in a quote, pasted example, question, or future condition.
  if (/^(?:please )?(?:send|post|share) (?:a |the |this )?(?:chat )?summary to (?:my |the )?main chat[.!]?$/iu.test(input)) return 'summary'
  if (!input.includes('主') || input.length > 500 || /[?？`]|[\r\n]/u.test(input)) return undefined
  const compact = input.replace(/\s+/gu, '').replace(/[。！!]+$/u, '')
  // Resolve attachment restrictions before any generic preference can consume them.
  // Only a complete clause may narrow scope. Unknown or conflicting scope never
  // authorizes the attachment-capable path, including when embedded in the subject.
  const noFiles = (clause: string) => {
    const core = clause.replace(/(?:就行|就好|即可|就可以)(?:了)?[吧啊哈]?$|了[吧啊哈]?$|[吧啊哈]$/u, '')
    return /^(?:(?:只|仅)(?:要|发|传|保留|发送)?(?:纯文字|文字|正文|文本|摘要)|纯(?:文字|文本))$/u.test(core)
      || /^(?:不要|不用|无需|别|不)(?:带|附上|附带|发|传|附)?(?:附件|文件|成果卡?)$/u.test(core)
      || /^(?:附件|文件|成果卡?)就?(?:不用|不要|不必)(?:带|发|附)?$/u.test(core)
  }
  const clauses = compact.split(/[，,。；;！!]/u)
  const rest = clauses.filter(clause => !noFiles(clause))
  const scope = rest.length === clauses.length ? 'summary' : 'text-only'
  let command = compact
  if (scope === 'text-only') {
    // Keep exactly one command. Only a known formatting preference can coexist.
    if (rest.length === 2 && /^保留[一二三四五六七八九十\d]+点$/u.test(rest[1]!)) rest.pop()
    if (rest.length !== 1) return undefined
    command = rest[0]!.replace(/^只(?=把|将)/u, '')
  }
  const unchecked = scope === 'summary'
    ? command.replace(/[，,](?:保留|带上|附上|附带)(?:附件|文件|成果卡?)$/u, '')
    : command
  if (/附件|文件|成果卡|文字|文本|正文|(?:只|仅)(?:要|发|传|保留|发送|给|附|带|写)|(?:只|仅)摘要|纯摘要/u.test(unchecked)) return undefined
  if (/请勿|不要|别|不用|不必|不许|先不|暂不|禁止|取消|无需|是否|怎么|如何|为什么|如果|假如|除非|等我|确认后|稍后|定时|每天|明天再|再说|吗|示例|翻译|解释|提示词|没收到|失败|不发|不同步|不汇总|不转发|不传|不推送|勿发|勿转|勿传|勿汇总|勿同步|先等|稍等|待确认|同意后|设置为|预约|提醒我/u.test(command)) return undefined
  const direct = command.replace(/^(?:请你?|麻烦你?|帮我|帮忙|给我|现在|立即|直接|再|你){0,5}/u, '')
  // A trailing clause must itself be a summary preference, not a status report or a correction.
  const instruction = direct.replace(/[，,](?:只写|只发|只要|重点|保留|带上|附上|附带|简短|简洁|用|分成|包含|列出)[^，,。；！]{1,60}$/u, '')
  const inMain = /^(?:在|去|向|给)(?:我的|个人)?主(?:聊天?|会话|对话)(?:里|中)?(?:发一份|做个|做一下|发个)?(?:同步|汇报|汇总|总结)(?:一下)?(?:本次|这次|这段|当前|这个)?(?:旁聊|聊天|对话|讨论|工作|进展|内容|记录|的){0,4}(?:吧)?$/u
  if (inMain.test(instruction)) return scope
  const target = /(?:回|到|给|至|去)(?:我的|个人)?主(?:聊天?|对话|会话)(?:里|中)?(?:吧)?$/u.exec(instruction)
  if (!target) return undefined
  const action = instruction.slice(0, target.index)
  const verb = /(?:汇总|总结|归纳|整理|同步|汇报|转发|发送|推送|发|传)(?:一下|好|后|然后|并|再|一份|这段|这个|本次|当前|聊天|旁聊|对话|记录|内容|结果|结论|要点|摘要|总结|汇总|进展|发送|同步|推送|转发|发|，|,){0,12}$/u.exec(action)
  if (!verb) return undefined
  const subject = action.slice(0, verb.index)
  // A time next to the verb can schedule delivery. A date inside the topic ("周五的会议记录") need not.
  if (/(?:后再|后才|完再|之后|以后|的时候|等通知|定期|定时)$/u.test(subject)) return undefined
  const when = subject.replace(/(?:再|才)$/u, '').replace(/(?:准时|自动|的时候)$/u, '')
  if (/(?:明天|后天|今晚|明早|明晚|下周|下个月|月底|周末|(?:周|星期|礼拜)[一二三四五六日天]|早上|上午|中午|下午|傍晚|晚上|稍后|以后|确认|通过|批准|同意|之后|完成后|审核完|等通知)$/u.test(when)) return undefined
  if (/(?:\d{1,2}[:：]\d{2}|[零一二三四五六七八九十两\d]{1,3}(?:点(?:半|[零一二三四五六七八九十\d]{1,3}分)?|号|日))$/u.test(when)) return undefined
  const explicit = /^(?:把|将)[^，,。！？；]{1,80}$/u.test(subject)
    || /^(?:这段|这次|本次|当前|本|这个|这些|以上|上述|刚刚|刚才|这里的|聊天|旁聊|对话|记录|工作|内容|结果|结论|要点|摘要|讨论|的|都|也|一并){0,16}$/u.test(subject)
  return explicit ? scope : undefined
}
