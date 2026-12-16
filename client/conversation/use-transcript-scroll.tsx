import { useLayoutEffect, useRef, useState } from 'react'
import { type ConversationPageProps } from './page-types.tsx'

type Inputs = Pick<ConversationPageProps, 'state' | 'positions' | 'topicId'>

/** use transcript scroll. */
export function useTranscriptScroll({ state, positions, topicId }: Inputs) {
  const scroll = useRef<HTMLDivElement | null>(null)
  const stick = useRef(true)
  const [above, setAbove] = useState(false)
  useLayoutEffect(() => {
    const node = scroll.current
    if (node === null) return
    if (state.phase !== 'subscribed') return
    const offset = positions.get(topicId)
    if (offset !== undefined) {
      node.scrollTop = offset
      stick.current = false
      setAbove(true)
    }
    return () => {
      if (stick.current) positions.delete(topicId)
      else positions.set(topicId, node.scrollTop)
    }
  }, [positions, topicId, state.phase])
  return { scroll, stick, above, setAbove }
}
