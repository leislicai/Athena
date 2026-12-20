import { expect, it } from 'vitest'
import { canFindPassages, relatedPassages } from '../../client/state/conversation/related-passages.ts'

function marks(text:string, query:string) {
  return relatedPassages(text,query).map(match=>match.map(([a,b])=>text.slice(a,b)))
}

it('ranks literal overlap while retaining the unmodified spelling, numbering and code point offsets',()=>{
  const text='🙋 顺序待定。\n🪴 东门的二次检测没有合格。\n🌿 东门的二次检测已经做完。'
  expect(marks(text,'东门二次检测做完了吗')).toEqual([
    ['东门','二次检测','做完'],['东门','二次检测']])
  expect(marks('🪴 Cafe\u0301 des fleurs · Friday 09:00','Café, FRIDAY after 09:00'))
    .toEqual([['Cafe\u0301','Friday','09:00']])
  expect(marks('共有𠮷田先生和田中两位。','𠮷田先生今天休息')).toEqual([['𠮷田先生']])
  expect(marks('<b>按时到场</b> .*[x](1)','.*[按时到场]')).toEqual([['按时到场']])
})

it('never highlights a partial number, time, fraction, date or identifier as an overlap',()=>{
  const unrelated=['25','-5','5%','5.0','5/12','19:05','2026-12-05','A-5','5B','12,500','2.5%','5-13']
  const text='原始价格 '+unrelated.join(' ')+'，请核对。'
  expect(marks(text,'表格的原始价格是 5')).toEqual([['原始价格']])
  expect(marks('偿付金额 15.25%，收据 X2040，截止 19:05','偿付金额 5.25%，收据 X204，截止 09:05'))
    .toEqual([['偿付金额','收据','截止']])
})

it.each([
  ['The report is for the other team.','The budget is for everyone.'],
  ['所有人都可以办理退款。','所有人必须先登记。'],
  ['周一的天气很好。','周一的发车日请改周五。'],
  ['两个楼栋。','楼栋'],
  ['12 13 14 15','12 13 14 16'],
  ['只有调度。','请审批退款。'],
  ['甲乙\n丙丁\n戊己','甲乙丙丁戊己'],
  ['原始价格'.repeat(30001),'今天的原始价格是什么'],
  ['原始价格对应的是哪一天','原始价格'.repeat(81)],
])('abstains for insufficient or unbounded input %#',(source,query)=>{
  expect(relatedPassages(source,query)).toEqual([])
})

it('keeps the top five locations in order on ties and finds the final sentence near the host limit',()=>{
  expect(canFindPassages('原句','123 456')).toBe(false)
  expect(canFindPassages('资料','  ')).toBe(false)
  expect(canFindPassages('资料','abc')).toBe(false)
  expect(canFindPassages('the report is for the client','the for')).toBe(false)
  const lines='登记名单还在核对。'.repeat(12)
  const query='登记名单核对了吗？'
  const results=relatedPassages(lines,query)
  expect(results).toHaveLength(5)
  expect(results.map(r=>r[0]![0])).toEqual([0,9,18,27,36])
  const long='甲'.repeat(119992)+'。登记名单核对。'
  expect(long.length).toBe(120000)
  expect(marks(long,query)).toEqual([['登记名单核对']])
})

it('does not score repeated words or combine neighbours across a line or a distant block',()=>{
  expect(marks('报名'.repeat(200),'报名内容必须登记')).toEqual([])
  expect(marks('截止，最终。日期\n人数','截止日期是星期几')).toEqual([])
  expect(marks('报名'+'。'.repeat(100)+'离场','报名离场时间')).toEqual([])
  expect(marks('报名'+'甲'.repeat(180)+'离场','报名离场时间')).toEqual([])
})
