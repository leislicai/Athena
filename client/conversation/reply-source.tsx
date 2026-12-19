import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AthenaKey } from '../locales.ts'
import css from './reply-copy.module.css'

export interface ReplySource {
  fileName: string
  versionNumber: number
  passage: boolean
  historical: boolean
  text: string | undefined
  initial: string
}

/** Exact, non-overlapping substrings. Render only the current mark even in a long file. */
function positions(text: string, query: string) {
  const found: number[] = []
  if (query) {
    let start = text.indexOf(query)
    while (start >= 0) {
      found.push(start)
      start = text.indexOf(query, start + query.length)
    }
  }
  return found
}

export function SourceReview({ t, source, back, selection }: {
  t: (key:AthenaKey) => string
  source: ReplySource
  back: () => void
  selection: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const exit = useRef<HTMLButtonElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const hit = useRef<HTMLElement>(null)
  const [query, setQuery] = useState(source.initial)
  const [index, move] = useState(0)
  const text = source.text ?? ''
  const matches = useMemo(() => positions(text, query), [text,query])
  const position = matches[index]
  function find(value: string) {
    move(0)
    setQuery(value)
  }
  function step(direction: number) {
    if (matches.length) move(i => (i + direction + matches.length) % matches.length)
  }
  useLayoutEffect(() => { (input.current ?? exit.current)?.focus() }, [])
  useLayoutEffect(() => {
    const node = viewport.current
    const mark = hit.current
    if (!node) return
    if (!mark) {
      node.scrollTop = 0
      return
    }
    node.scrollTop += mark.getBoundingClientRect().top - node.getBoundingClientRect().top - node.clientHeight/3
    // The source viewport can itself be clipped by the dialog's scrollable
    // body. Bring the hit into view there as well, keeping the input focused.
    mark.scrollIntoView?.({block:'nearest',inline:'nearest',behavior:'instant'})
  }, [query,position])
  return <div className={css.review}>
    <button type="button" ref={exit} onClick={back}>‹ {t('reply.returnContext')}</button>
    {source.historical && <small className={css.origin}>{t('reply.previousSource')}</small>}
    <strong>{source.fileName} <small>v{source.versionNumber} · {t(source.passage ? 'composer.excerpt' : 'composer.whole')}</small></strong>
    {source.text === undefined ? <p role="status">{t('reply.sourceUnavailable')}</p> : <>
      <input ref={input} type="search" autoComplete="off" spellCheck={false}
        aria-label={t('reply.findInSource')} placeholder={t('reply.findInSource')} value={query}
        onChange={event=>find(event.currentTarget.value)}
        onKeyDown={event=>{
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
            event.preventDefault()
            step(event.shiftKey ? -1 : 1)
          }
        }} />
      <div className={css.matchTools}>
        <button type="button" onClick={()=>{ find(selection); input.current?.focus() }}
          disabled={!selection}>{t('reply.findSelection')}</button>
        <span role="status">{query ? (matches.length ? index + 1 : 0) + ' / ' + matches.length : ''}</span>
        {([-1,1] as const).map(direction=>{
          const label=t(direction < 0 ? 'reply.findPrevious' : 'reply.findNext')
          return <button type="button" key={direction} aria-label={label} title={label}
            disabled={matches.length < 2} onClick={()=>step(direction)}>{direction < 0 ? '↑' : '↓'}</button>
        })}
      </div>
      <small>{query && !matches.length ? t('reply.sourceMiss') : t('reply.sourceOnly')}</small>
      <div className={css.sourceBody} ref={viewport} tabIndex={0} role="region" aria-label={source.fileName}>
        {position === undefined ? text : <>{text.slice(0,position)}<mark ref={hit}>{text.slice(position,position+query.length)}</mark>{text.slice(position+query.length)}</>}
      </div>
    </>}
  </div>
}
