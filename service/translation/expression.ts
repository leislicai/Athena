import type { DeliveryState } from '../../contracts/translation.ts'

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
