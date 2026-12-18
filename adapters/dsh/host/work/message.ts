/** Plugin-owned model-visible message sources for Athena work context. */

import { createUserMessage, type MessageSourceMap, type UserMessage } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'plugin:athena-work': {
      readonly kind: 'plugin:athena-work'
      readonly form: 'snapshot' | 'directive'
      readonly requestId?: string | undefined
      readonly taskId?: string | undefined
      readonly executionId?: string | undefined
      readonly planId?: string | undefined
      readonly planVersion?: number | undefined
      readonly summaryReceipt?: { readonly confirmed: string; readonly unknown: string; readonly omitted: string }
      /** Legacy transcripts only. New turns never publish a pre-execution decision. */
      readonly labPlan?: { readonly action:'direct'|'assume'|'ask'; readonly detail?:string }
      readonly labReader?: 'applied' | 'skipped' | 'timeout' | 'failed' | 'invalid' | 'oversized'
      readonly labReview?: { readonly outcome: string; readonly detail?: string }
      readonly reviewDraft?: true
      readonly deliveryRepair?: true
      readonly draftResult?: { readonly messageSeq: number; readonly issue?: string
        readonly submission?: { readonly callId: string; readonly text: string } }
      readonly clarification?: { readonly question: string; readonly options: readonly string[] }
      readonly sections: readonly { readonly name: string; readonly text: string }[]
    }
  }
}

/** Source shared by snapshots and execution directives. */
export type AthenaWorkSource = Extract<MessageSourceMap[keyof MessageSourceMap], { kind: 'plugin:athena-work' }>

/**
 * Build one plugin-owned context message.
 * @param source - business identity carried with the message.
 * @param text - model-facing snapshot or directive text.
 * @returns the frozen user-role message with the plugin source.
 */
export function workMessage(source: Omit<AthenaWorkSource, 'kind' | 'sections'> & { sections: readonly { name: string; text: string }[] }, text: string): UserMessage {
  const { form, requestId, taskId, executionId, planId, planVersion, sections } = source
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: {
      kind: 'plugin:athena-work',
      form,
      ...(requestId === undefined ? {} : { requestId }),
      ...(taskId === undefined ? {} : { taskId }),
      ...(executionId === undefined ? {} : { executionId }),
      ...(planId === undefined ? {} : { planId }),
      ...(planVersion === undefined ? {} : { planVersion }),
      ...(source.summaryReceipt ? { summaryReceipt: source.summaryReceipt } : {}),
      ...(source.labReader ? {labReader:source.labReader} : {}),
      ...(source.labReview ? {labReview:source.labReview} : {}),
      ...(source.reviewDraft ? { reviewDraft: true } : {}),
      ...(source.deliveryRepair ? { deliveryRepair: true } : {}),
      ...(source.draftResult ? { draftResult: source.draftResult } : {}),
      ...(source.clarification ? { clarification: source.clarification } : {}),
      sections,
    },
  })
}

/**
 * Whether a message came from Athena work.
 * @param source - message source to test.
 * @returns true for Athena snapshots and directives.
 */
export function isWorkSource(source: { kind?: string } | undefined): source is AthenaWorkSource {
  return source?.kind === 'plugin:athena-work'
}
