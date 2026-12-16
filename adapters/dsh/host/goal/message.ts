/** Plugin-owned prompt route for one taskless goal suggestion turn. */

import { createUserMessage, type MessageSourceMap, type UserMessage } from '@deepseek-ai/dsh-llm'

/** Goal suggestion source is isolated from Athena work-task bindings. */
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'plugin:athena-goal': {
      readonly kind: 'plugin:athena-goal'
      readonly form: 'suggestion-generation'
      readonly generationId: string
      readonly requestId: string
      readonly goalId: string
      readonly sections: readonly { readonly name: string; readonly text: string }[]
    }
  }
}

/** Source carried by a goal suggestion generation message. */
export type AthenaGoalSource = Extract<MessageSourceMap[keyof MessageSourceMap], { kind: 'plugin:athena-goal' }>

/** Build a taskless goal prompt with a durable generation identity. */
export function goalMessage(source: Omit<AthenaGoalSource, 'kind'>, text: string): UserMessage {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'plugin:athena-goal', ...source } })
}
