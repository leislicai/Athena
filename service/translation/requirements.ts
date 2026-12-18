import type { ReportPurpose, ReportState } from '../../contracts/translation.ts'

/** Only explicit signals count. Requesting approval in a report never grants approval. */
export function purposeOf(text: string): ReportPurpose | undefined {
  const positive = text.split(/[，,。；;！!\n]/u)
    .filter(part => !/不(?:是|要|用|想|必|申请|需要|争取|涉及)|别|无需|取消/u.test(part)).join('，')
  if (/(?:申请|争取|同意|批准|想让|希望|批|扩大|再选).{0,16}(?:试用|试点|试一个部门|再试|部门试)|再试一个部门/u.test(positive)) return 'pilot'
  if (/(?:申请|争取|批[准复]?|追加).{0,5}预算/u.test(positive)) return 'budget'
  if (/(?:希望|需要|想让|请).{0,10}(?:决定|拍板|决策|批准)/u.test(positive)) return 'decision'
  if (/只讲做到哪|不用.{0,2}拍板/u.test(text) || /进[度展](?:通报|汇报)|(?:汇报|了解|同步|通报|只讲|只想看|只说).{0,7}进[度展]|^(?:进度|进展)$/u.test(positive)) return 'progress'
  return undefined
}

function duration(text: string): number | undefined {
  const value = /([一二三四五六七八九十两]{1,3}|\d{1,3})分钟/u.exec(text)?.[1]
  if (!value) return
  const numeric = Number(value)
  if (Number.isInteger(numeric)) return numeric || undefined
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s.replace('两', '二'))
  const [tens, ones] = value.split('十')
  if (ones === undefined) return digit(value) > 0 ? digit(value) : undefined
  return (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0)
}

export function reportFacts(text: string, prior: ReportState = {}): ReportState {
  const minutes = duration(text) ?? prior.minutes
  const noBudget = /不(?:要|申请|涉及|用|需要).{0,3}预算/u.test(text)
    || (prior.noBudget && purposeOf(text) !== 'budget')
  const departmentKnown = prior.departmentKnown || /办公室|(?:财务|行政|人事|运营|采购|销售|信息|技术|市场|研发|法务|业务|人力资源|审计|综合)(?:处|科|部|中心|局|院|室)/u.test(text)
  return { ...(minutes ? { minutes } : {}), ...(noBudget ? { noBudget: true } : {}),
    ...(departmentKnown ? { departmentKnown: true } : {}) }
}
