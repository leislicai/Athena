import { createContext, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type MutableRefObject, type ReactNode, type RefObject } from 'react'
import type { DeepSeekThinking } from '../state/shared-conversation.ts'
import type { AthenaKey } from '../locales.ts'
import css from './thinking-panel.module.css'

interface Props {
  readonly t: (key: AthenaKey) => string
  readonly output: DeepSeekThinking
  readonly active?: boolean
  readonly turnSeq?: number | undefined
}

const Panels = createContext<{
  expanded: ReadonlySet<string>
  toggle: (id: string) => void
  syncScroll: () => void
} | null>(null)

/** Keep explicit reopens across the live-to-settled row replacement, in this pane only. */
export function ThinkingScope({ children, scroll, stick, setAbove }: {
  children: ReactNode
  scroll: RefObject<HTMLDivElement | null>
  stick: MutableRefObject<boolean>
  setAbove: (above: boolean) => void
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const syncScroll = useCallback(() => {
    const node = scroll.current
    if (!node) return
    stick.current = node.scrollHeight - node.clientHeight - node.scrollTop < 48
    setAbove(!stick.current)
  }, [scroll, stick, setAbove])
  const value = useMemo(() => ({
    expanded, syncScroll,
    toggle: (id: string) => setExpanded(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    }),
  }), [expanded, syncScroll])
  return <Panels.Provider value={value}>{children}</Panels.Provider>
}

/** Plain provider output, kept out of Markdown, artifact handling and reply actions. */
export const ThinkingPanel = memo(function ThinkingPanel({ t, output, active = false, turnSeq }: Props) {
  const id = useId()
  const panels = useContext(Panels)
  const key = !active && turnSeq !== undefined && output.startedAt !== undefined
    ? turnSeq + '/' + output.startedAt : undefined
  const [localOpen, setLocalOpen] = useState(active)
  const open = panels && key ? panels.expanded.has(key) : localOpen
  const syncScroll = panels?.syncScroll
  const wasOpen = useRef(false)
  const body = useRef<HTMLDivElement>(null)
  const previousBottom = useRef(0)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [active])
  useLayoutEffect(() => {
    const node = body.current
    if (!active || !node) {
      previousBottom.current = 0
      return
    }
    // A new chunk can render before the browser delivers a pending scroll
    // event. Compare the actual reading position with the previous bottom.
    const atEnd = node.scrollTop >= previousBottom.current - 4
    const height = node.scrollHeight
    previousBottom.current = height - node.clientHeight
    if (atEnd) node.scrollTop = height
  }, [output, open, active])
  useLayoutEffect(() => {
    if (active) return
    // An expanded history row can push the answer below the fold. Tell the
    // transcript before its ResizeObserver tries to follow the last line.
    if (open) body.current?.parentElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    if (open || wasOpen.current) syncScroll?.()
    wasOpen.current = open
  }, [active, open, syncScroll])

  const end = active ? now : output.endedAt
  const seconds = end !== undefined && output.startedAt !== undefined
    ? Math.floor((end - output.startedAt) / 1000) : 0
  const label = t(active ? 'messages.thinking' : 'messages.thinkingOutput')
  return <section className={css.panel} data-thinking-panel={active ? 'live' : 'complete'}>
    <button type="button" className={css.toggle} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => {
        if (panels && key) panels.toggle(key)
        else setLocalOpen(!open)
      }}>
      {active && <span className={css.pulse} aria-hidden="true" />}
      {label}
      {seconds > 0 && <span className={css.elapsed}>· {t('messages.elapsed').replace('{n}', String(seconds))}</span>}
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
    {open && <div ref={body} id={id} className={css.body} tabIndex={0} role="region"
      aria-label={t('messages.thinkingOutput')}>{output.read()}</div>}
  </section>
})
