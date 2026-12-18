/** Only a self-reminder can be delivered directly. Conditional or tool-based work must run first. */
export function reminderText(prompt: string): string | undefined {
  const text = prompt.trim().replace(/[。！!]+$/u, '').trim()
  if (!text || text.length > 150 || /[\r\n?？;；]|如果|若是|除非|根据|是否|否则|然后|并且|并提醒|完成后|确认后|不要提醒|取消提醒|不用提醒/u.test(text)) return
  const match = /^(.*?)提醒我(?:一下)?[，,：:\s]*(.+)$/u.exec(text)
  let action: string
  if (match) {
    // Let the scheduler own dates and recurrence. A preceding instruction is not a time prefix.
    const prefix = match[1]!.replace(/(?:在|到|通过)?主聊(?:天)?(?:中|里)?|今天|明天|后天|每天|每日|每个工作日|工作日|每周[一二三四五六日天]|早上|上午|中午|下午|晚上|早晨|凌晨|到点|定时|请|帮我|[\d零一二三四五六七八九十两点时分秒半:：，,\s]/gu, '')
    if (prefix) return
    action = match[2]!.replace(/^进行(?=打卡|签到)/u, '').trim()
  } else if (/^(?:请|记得|该)?(?:上班|下班|考勤)?(?:打卡|签到|喝水|吃药|休息|起身活动|开会)(?:了|提醒)?$/u.test(text)) {
    action = text.replace(/^(?:请|记得|该)/u, '').replace(/(?:提醒|了)$/u, '')
  } else {
    return
  }
  if (!action || /[，,。！]|提醒我|汇总到主聊|转发到|执行结果|检查完|帮我|并(?:将|把|发送|生成|整理)/u.test(action)) return
  // The reminder is displayed as Markdown. Keep its content literal.
  const literal = action.replace(/[\\*`_<>[\]~|]/gu, '\\$&')
  if (/^(?:该|记得|别忘了|请|不要|别|已经|今天|明天)/u.test(action) || action.endsWith('了')) return literal + '。'
  if (/^(?:早上|上午|中午|下午|晚上|[0-9])/u.test(action)) return '提醒你，' + literal + '。'
  return action.length <= 12 ? '该' + literal + '了。' : '提醒你一下，' + literal + '。'
}

/** A batched schedule may be handled locally only when every item is a self-reminder. */
export function reminderBatch(prompts: readonly (string | undefined)[]): string | undefined {
  const lines = new Set<string>()
  for (const prompt of prompts) {
    const line = prompt && reminderText(prompt)
    if (!line) return
    lines.add(line)
  }
  return lines.size ? [...lines].join('\n\n') : undefined
}
