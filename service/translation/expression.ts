import type { DeliveryState, Guidance } from '../../contracts/translation.ts'

const aims = { progress: '通报实际进展', pilot: '申请试点，按具体部门场景写试用方法', budget: '争取预算', decision: '请听众做决定' }

/** Instructions for an ordinary reply, never a user message, tool command, or authorization. */
export function describeGuidance(decision: Guidance): string {
  if (decision.action === 'pass') return ''
  if (decision.action === 'clarify_action') return '先写已核实的部分，不执行投递，不编造数字。只需问一句“' + decision.question + '”'
  if (decision.action === 'ask') return [
    '如果已有用户要求或所选材料能回答这个问题，直接给出样稿。否则本轮在聊天里只问下面这一句，等用户回复。',
    decision.question, '用户可自由回答或先看一版。不调用提问工具，不启动工作，不执行投递。',
  ].join('\n')
  const s = decision.state
  return [
    '直接给可使用的汇报开场或样稿，不再追问。', s.purpose ? aims[s.purpose] : '暂按简短进展写，说明这个假设可以调整。',
    decision.basis === 'agenda' ? '注明参考了会议议程。' : '',
    s.minutes ? '控制在' + s.minutes + '分钟。' : '', s.noBudget ? '不申请预算。' : '',
    '按已有材料区分演示、计划和事实。写给某人看不等于获准发送。',
  ].filter(Boolean).join('')
}

export function deliveryReply(state: DeliveryState, duplicate = false): string {
  if (state !== 'delivered') return '暂时无法确认主聊是否收到本次汇总。请先核对原记录，避免重复发送。'
  return duplicate ? '本次汇总已送达主聊，未重复发送。' : '汇总已送达主聊。'
}

/** Text for the authoritative receipt on a directed side-chat request. */
export function summaryLabels() {
  return {
    confirmed: deliveryReply('delivered'),
    unknown: deliveryReply('unknown'),
    omitted: '这次没有向主聊发送汇总。',
  }
}
