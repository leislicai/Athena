import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react'
import type { ConversationState, ConversationStore } from '../state/shared-conversation.ts'
import { ReplyContent, type ReplyContentProps } from './reply-content.tsx'
import { ThinkingPanel } from './thinking-panel.tsx'

interface Props {
  readonly t: ReplyContentProps['t']
  readonly conversation: ConversationStore
  /** Already filtered by topic, companion pane or quick work. */
  readonly state: Pick<ConversationState, 'sessionId' | 'activeTurnSeq' | 'streaming' | 'deepSeekThinking'>
  readonly scroll: RefObject<HTMLDivElement | null>
  readonly stick: RefObject<boolean>
  readonly className: string | undefined
  readonly labelClass: string | undefined
}

/** Only the current reply subscribes to text changes. Never take a new attempt from an old view. */
export function StreamingReply({ t, conversation, state, scroll, stick, className, labelClass }: Props) {
  const attemptId = state.streaming.at(-1)?.attemptId ?? state.deepSeekThinking?.attemptId
  const read = () => {
    const current = conversation.getSnapshot()
    const id = current.streaming.at(-1)?.attemptId ?? current.deepSeekThinking?.attemptId
    if (current.sessionId !== state.sessionId || current.activeTurnSeq !== state.activeTurnSeq
      || id === undefined || id !== attemptId) return
    return current
  }
  const current = useSyncExternalStore(conversation.subscribe, read, read)
  const text = current?.streaming.at(-1)?.text
  const output = current?.deepSeekThinking
  const active = text === undefined
  useLayoutEffect(() => {
    const node = scroll.current
    if ((text !== undefined || output) && node && stick.current) node.scrollTop = node.scrollHeight
  }, [text, output, scroll, stick])
  if (!current) return null
  return <article className={className} data-streaming={active ? undefined : 'true'} aria-busy="true">
    <span className={labelClass}>{t('role.assistant')}{!active && ' · ' + t('messages.streaming')}</span>
    {output && output.attemptId === attemptId &&
      <ThinkingPanel key={JSON.stringify([state.sessionId, state.activeTurnSeq, attemptId, active])}
        t={t} output={output} active={active} turnSeq={state.activeTurnSeq} />}
    {text !== undefined && <ReplyContent t={t} text={text} streaming />}
  </article>
}
