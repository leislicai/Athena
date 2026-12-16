/** One message row of the continuous conversation, plus live attempt rows. */

import type { AthenaKey } from '../locales.ts'
import type { ConversationMessage, StreamingText } from '../state/shared-conversation.ts'
import { ReplyContent } from './reply-content.tsx'
import css from './conversation.module.css'

/** Message list inputs. */
export interface ConversationMessagesProps {
  readonly t: (key: AthenaKey) => string
  readonly messages: readonly ConversationMessage[]
  readonly streaming: readonly StreamingText[]
}

/** Durable transcript rows followed by any in-flight assistant text. */
export function ConversationMessages({ t, messages, streaming }: ConversationMessagesProps) {
  return (
    <div className={css.messages}>
      {messages.map(message => message.role === 'reply-failed' ? (
        <p key={message.id} className={css.error}>{t('messages.replyFailed')}</p>
      ) : (
        <article
          key={message.id}
          className={message.role === 'user' ? css.userMessage : css.assistantMessage}
        >
          <span className={css.role}>{message.role === 'user' ? t('role.user') : t('role.assistant')}</span>
          {message.role === 'assistant' ? <ReplyContent t={t} text={message.text} /> : <p className={css.text}>{message.text}</p>}
        </article>
      ))}
      {streaming.map(attempt => (
        <article key={attempt.attemptId} className={css.assistantMessage}>
          <span className={css.role}>{t('role.assistant')} · {t('messages.streaming')}</span>
          <ReplyContent t={t} text={attempt.text} streaming />
        </article>
      ))}
    </div>
  )
}
