import type { AthenaAssistantCategory } from '../../contracts/types.ts'

// Only explicit task signals in the current human prompt. Ambiguous, negative or
// unrelated requests stay with the general assistant. No documents or history.
const intents: readonly [AthenaAssistantCategory, RegExp][] = [
  ['customer-visit', /(?:整理|总结|生成|写|梳理|汇总|提炼|复盘).{0,20}(?:拜访|走访|访谈|客户交流)|(?:拜访|走访|访谈)(?:纪要|记录|总结)|(?:visit|interview) (?:notes|summary)/iu],
  ['requirements-analysis', /(?:拆解|提炼|分析|梳理|整理|归纳|汇总|写).{0,16}需求|需求(?:分析|文档|清单|规格说明)|\b(?:prd|requirements analysis)\b/iu],
  ['prototype-design', /(?:设计|绘制|画|做|制作|生成|输出|搭建|优化).{0,16}(?:原型|交互稿|线框图)|(?:页面|交互|产品|界面)原型|\b(?:wireframe|prototype)\b/iu],
  ['code-development', /(?:修复|排查|调试|解决).{0,14}(?:bug|编译错误|代码报错|程序崩溃)|(?:写|生成|实现|重构|审查|修改|优化|调试|补充).{0,14}(?:代码|脚本|函数|单元测试)|\b(?:fix (?:a |the )?bug|refactor|write (?:a |the )?(?:script|code|function|unit tests?))\b/iu],
]

export function routeCategory(prompt: string): AthenaAssistantCategory {
  const text = prompt.trim().slice(0, 300)
  if (/不要|无需|不用|别做|什么是|是什么意思|do not|don't|what is/iu.test(text)) return 'general'
  const matches = intents.filter(([, pattern]) => pattern.test(text))
  return matches.length === 1 ? matches[0]![0] : 'general'
}
