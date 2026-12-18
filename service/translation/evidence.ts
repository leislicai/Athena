import type { DeliveryState } from '../../contracts/translation.ts'

export type Receipt = Readonly<{ requestId: string; side: string; destinationId: string; versionIds: readonly string[] }>

/** A tool call or a partial flush is not proof of delivery. */
export function verifyDelivery(expected: Receipt, observed: Receipt | undefined, flushed: boolean): DeliveryState {
  return flushed && observed && expected.requestId === observed.requestId && expected.side === observed.side
    && expected.destinationId === observed.destinationId && expected.versionIds.length === observed.versionIds.length
    && expected.versionIds.every((id, index) => observed.versionIds[index] === id) ? 'delivered' : 'unknown'
}
