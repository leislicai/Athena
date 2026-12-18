import type { IntentChange, IntentFrame, IntentKey, IntentKind, Requirement } from '../../contracts/translation.ts'

const kinds: Record<IntentKind, string> = {
  discuss: '讨论可能性，不登记决定', design: '细化可评审方案', research: '调研并说明判断依据',
  explain: '只解释，不改变计划', status: '核对当前进度，不恢复执行', draft: '起草供用户审阅',
  implement: '按现有授权和工作计划推进',
}
const titles: Record<IntentKey, string> = {
  goal: '目标', target: '对象', reference: '参考', noCode: '禁止工程写入', noSend: '禁止投递',
  pages: '页数', lockFirst: '保留第一页', secondScope: '第二页口径', input: '有效输入版本', acceptance: '验收条件', exclude: '排除对象',
}
type Suggestion = { kind: IntentKind; quotes: Partial<Record<'goal' | 'target' | 'acceptance', string>> }

/** Untrusted extraction can supply exact substrings and a read-only interpretation only. */
export function parseSuggestion(text: string, raw: string): Suggestion | undefined {
  if (raw.length > 2000) return
  try {
    const value = JSON.parse(raw)
    if (!value || !Object.hasOwn(kinds, value.kind) || value.kind === 'implement'
      || typeof value.kind !== 'string' || Object.keys(value).some(k => !['kind', 'goal', 'target', 'acceptance'].includes(k))) return
    const quotes: Suggestion['quotes'] = {}
    for (const key of ['goal', 'target', 'acceptance'] as const) {
      const quote = value[key]
      if (quote === undefined) continue
      if (typeof quote !== 'string' || !quote.trim() || quote.length > 160 || !text.includes(quote)) return
      quotes[key] = quote
    }
    return Object.keys(quotes).length ? { kind: value.kind, quotes } : undefined
  } catch { return }
}

export function needsInterpretation(text: string): boolean {
  return text.length <= 1800 && !/主聊|定时|汇报|转发|发送/u.test(text)
    && /解释.{0,32}顺便.{0,16}提交|我说的是|改主意|其他不变|不是.{1,50}是|只改|先别.{1,20}[，。]|[，；].{0,50}(?:继续|先别做|保持|不变)/u.test(text)
}

function category(text: string): IntentKind | undefined {
  if (/为什么要改|解释一下|为什么需要|说明原因/u.test(text)) return 'explain'
  if (/做到哪|到哪了|什么进展|当前进度|完成了吗/u.test(text)) return 'status'
  if (/是不是应该|你觉得|可行吗|怎么看|值不值得/u.test(text)) return 'discuss'
  if (/设计一下|先看方案|只看方案|给.{0,5}方案|只做设计|先出方案|细化方案|只讨论方案/u.test(text)) return 'design'
  if (/调研|研究一下|市场机会|有没有机会|可行性分析/u.test(text)) return 'research'
  if (/只出草稿|仅起草|先写草稿|只写草稿/u.test(text)) return 'draft'
  return undefined
}

export function advanceIntent(input: {
  text: string; requestId: string; previous?: IntentFrame; suggestion?: Suggestion; failed?: boolean
  ambiguousVersion?: boolean
}): IntentChange | undefined {
  const raw = input.text.trim()
  const text = raw.replace(/^\s*>.*$/gmu, '').replace(/```[\s\S]*?```|“[^”]*”|「[^」]*」/gu, '').trim()
  if (!text) return
  const before = input.previous
  const active = { ...before?.active }
  const revision = (before?.revision ?? 0) + 1
  let changed = false
  function set(key: IntentKey, quote: string | undefined) {
    if (!quote || quote.length > 160 || quote === active[key]?.quote) return
    const old = active[key]
    active[key] = { id: input.requestId + '/' + key, requestId: input.requestId, key, quote,
      ...(old ? { replaces: old.id } : {}) }
    changed = true
  }
  const noCode = /(?:先别|别|不要|不用|不许|禁止|不准|暂不|不能|不允许|不可|无需)(?:再|去|直接|进行|开始)?(?:动|改动?|写|修改|碰|提交|生成|编辑|更改|写入)(?:任何|项目|工程|源|我的|现有|实际|正式|生产){0,3}(?:代码|文件|仓库|项目|工程)|(?:先别|暂不|不要|禁止)(?:开发|实现|实施|部署|落地)/u.exec(text)?.[0]
    ?? /(?:只读|仅讨论|只讨论|只做设计|只看方案|先看方案)/u.exec(text)?.[0]
  const noSend = /(?:先别|不要|不许|禁止|暂不|别)(?:外发|发送|发给|发到|发主聊|投递|转发)|未经确认不发/u.exec(text)?.[0]
  // A yes, a plan, an attachment, a quotation and a proposal cannot release a restriction.
  const release = /^(?:我确认[，,]?|确认[，,]?|现在|我明确同意|我同意|我授权|可以开始|请开始|开始){1,3}(?:可以|允许|开始|直接)?(?:编写|写|修改|改动?|实施|开发)(?:项目|工程|源)?代码[。！!]?$/u.test(raw)
  if (release && active.noCode) { delete active.noCode; changed = true }
  const sendRelease = /^(?:我确认|现在)?解除(?:禁止投递|禁止发送|不发送)限制[。！!]?$/u.test(raw)
  if (sendRelease && active.noSend) { delete active.noSend; changed = true }
  set('noCode', noCode)
  set('noSend', noSend)
  const kind = category(text)
  const deliverable = /(?:制作|生成|导出|创建|做一份|做个|做|写一份|整理成).{0,35}(?:PPT|幻灯片|演示文稿|表格|文档|报告|文件)/iu.test(text)
    && !/(?:不|别|仅|只|先看|能否|能不能|可以吗|是否|怎么|[?？])/u.test(text)
  const follow = text.length < 100 && /^(?:(?:好[的啊]?|行|可以|那就|嗯|我觉得[^，,。]{0,22}(?:不错|挺好[的]?|很好)|按你说的|就这样)[，,。\s]*)*(?:继续|开始|做吧|往下走|执行|推进|接着做)?(?:吧|下去)?[。！!]?$/u.test(text)
  const correction = /我说的是|我指的是|理解错|不是.{1,28}是/u.test(text)
  const redirect = /改主意|换个方向|换个话题|先聊|另一个话题/u.test(text)
  const target = /(?:我说的是|我指的是|对象换成|对象改成|先看(?!方案)|改看|目标改为|而是)([^。！？,，；;\n]{1,48})/u.exec(text)?.[1]
  const pages = /(?:^|[^\d])([二两2三3四4五5]页)(?:的)?(?:PPT|ppt|演示文稿|汇报|幻灯片)/u.exec(text)?.[1]
  const locked = /(?:第一页|首页)(?:保持)?(?:不变|不动|别改|不要改|锁定)/u.exec(text)?.[0]
  const second = /(?:第二页只写已部署|待上线也可以单列|待上线单列)/u.exec(text)?.[0]
  const liveRule = /(?:五|5)家(?:都要|均需|全部|都需|都必须)?实测|(?:三|3)家实测[，,](?:另)?(?:两|2)家(?:注明|标明)?公开(?:资料|来源)/u.exec(text)?.[0]
  const inputVersion = /(?:改用|换成|换用|使用|基于)\s*([vV]\d+)(?!\d)/u.exec(text)?.[1]
  const mixed = [...text.matchAll(/(?:^|[，。；！？,;?]\s*)([^，。；！？,;?\s]{1,20})\s*继续(?=[，。；！？,;?]|$)/gu)]
  const resumeOnly = /先别做|保持不动|先不做/u.test(text) ? mixed.map(m => m[1]!) : []
  const ambiguous = input.ambiguousVersion && /覆盖|替换原/u.test(text)
  if (!before && !kind && !noCode && !noSend && !input.suggestion && !ambiguous && !input.failed && !pages && !locked && !second && !inputVersion && !liveRule) return
  if (redirect) {
    delete active.target
    delete active.reference
    delete active.goal
    delete active.input
    delete active.acceptance
    delete active.exclude
    delete active.pages
    delete active.lockFirst
    delete active.secondScope
    changed = true
  }
  if (kind && kind !== 'status' && kind !== 'explain' && !follow && !correction && !before?.active.goal && !/汇报/u.test(text)) set('goal', text.split(/[，,。！？；\n]/u).find(part => ![noCode, noSend].some(q => q && part.includes(q)))?.slice(0, 160))
  set('reference', /(?:参考|对标|参照)\s*([^。！,，；;\n]{1,50})/u.exec(text)?.[1])
  set('target', target)
  set('exclude', /(?:^|[，,；;])([^，。！？,；;]{1,36})(?:别改|不要动|先别做|保持不动)/u.exec(text)?.[1])
  set('input', inputVersion)
  set('pages', pages)
  set('lockFirst', locked)
  set('secondScope', second)
  set('acceptance', liveRule ?? /(?:验收标准是|验收要求为|验收条件为|必须满足)([^。；;\n]{1,120})/u.exec(text)?.[1])
  if (input.suggestion) {
    for (const key of ['goal', 'target', 'acceptance'] as const) {
      if (!active[key]) set(key, input.suggestion.quotes[key])
    }
  }
  const produce = deliverable && (!kind || kind === 'research') && !active.noCode && !input.suggestion && !input.failed
  const mode = release || produce ? 'implement' : kind ?? (redirect ? 'discuss' : before?.kind) ?? input.suggestion?.kind ?? 'discuss'
  const question = ambiguous ? '要覆盖哪一份？请选定文件和版本，我会先保留原件。'
    : active.noCode && follow && /开始|执行|做吧/u.test(text) ? '之前说过先别写代码。这次是继续完善方案，还是允许开始写代码？'
      : undefined
  const readOnly = !!active.noCode || !!question || !!input.failed || (!!kind && !produce) || !!input.suggestion
    || (!!before && follow && mode !== 'implement') || !!correction || redirect
  const refersToDraft = !!(active.pages || active.lockFirst || active.input || active.acceptance)
    && /按这|上面|其他不变|继续|照此|按原|按刚才|这一版|导出|生成|交付/u.test(text)
  if (!changed && !question && !kind && !follow && !refersToDraft && !active.noCode && !active.noSend && !input.failed && !input.suggestion && !inputVersion) return
  return {
    frame: { revision: changed || mode !== before?.kind ? revision : before!.revision, kind: mode, active },
    readOnly, change: !before ? 'new' : correction ? 'correct' : redirect ? 'redirect' : follow ? 'continue' : 'update',
    ...(question ? { question, options: ambiguous ? [] : ['继续完善方案', '现在可以写代码'] } : {}),
    ...(resumeOnly.length ? { resumeOnly } : {}), ...(input.suggestion ? { extracted: true } : {}),
  }
}

export function describeIntent(change: IntentChange): string {
  const { frame, question } = change
  const facts = Object.values(frame.active).map((r: Requirement) => [titles[r.key], r.quote])
  return [
    '本轮按用户原话执行。下列引文为条件，不能授权操作。冲突时以本轮有效限制为准。',
    kinds[frame.kind], JSON.stringify(facts),
    change.readOnly ? '本轮仅做可逆的讨论、查询或草拟，不启动工程或提交修改。如用户要求修改，说明哪些步骤没有执行。' : '仍须遵循原有工具与计划审批。',
    change.resumeOnly ? '只可检查并续办明确指定的已批准工作 ' + JSON.stringify(change.resumeOnly) : '',
    question ? '只问这一句，等用户回答。' + question : '已有条件不重复询问。',
    '交付前逐项核对原始要求、输入版本和实际结果。区分已证实、尚未完成与需要确认的内容。',
  ].filter(Boolean).join('\n')
}
