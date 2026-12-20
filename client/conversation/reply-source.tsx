import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { canFindPassages, relatedPassages, type PassageMatch } from '../state/conversation/related-passages.ts'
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
  selection?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const exit = useRef<HTMLButtonElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const hit = useRef<HTMLElement>(null)
  const [query, setQuery] = useState(source.initial)
  const [index, move] = useState(0)
  const [passages, showPassages] = useState<PassageMatch[]>()
  const text = source.text ?? ''
  const matches = useMemo(() => positions(text, query), [text,query])
  const count = passages?.length ?? matches.length
  const exact = matches[index]
  const marks: PassageMatch = passages?.[index] ?? (exact===undefined ? [] : [[exact,exact+query.length]])
  const position = marks[0]?.[0]
  const offer = !matches.length && !passages && canFindPassages(text,query)
  function find(value: string) {
    move(0)
    showPassages(undefined)
    setQuery(value)
  }
  function step(direction: number) {
    if (count) move(i => (i + direction + count) % count)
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
        {selection!==undefined && <button type="button" onClick={()=>{ find(selection); input.current?.focus() }}
          disabled={!selection}>{t('reply.findSelection')}</button>}
        <span role="status">{passages && t('reply.sharedWords')+' '}{query ? (count ? index + 1 : 0) + ' / ' + count : ''}</span>
        {([-1,1] as const).map(direction=>{
          const label=t(direction < 0 ? 'reply.findPrevious' : 'reply.findNext')
          return <button type="button" key={direction} aria-label={label} title={label}
            disabled={count < 2} onClick={()=>step(direction)}>{direction < 0 ? '↑' : '↓'}</button>
        })}
      </div>
      {offer ? <small>{t('reply.noExact')}{' '}
        <button className={css.findWords} type="button" onClick={()=>{
          move(0)
          showPassages(relatedPassages(text,query))
          input.current?.focus()
        }}>{t('reply.findWords')}</button>
      </small> : <small>{passages ? t(count ? 'reply.checkWords' : 'reply.noWords') :
        t(query && !matches.length ? 'reply.sourceMiss' : 'reply.sourceOnly')}</small>}
      <div className={css.sourceBody} ref={viewport} tabIndex={0} role="region" aria-label={source.fileName}
        data-words={!!passages}>
        {marks.map(([start,end],i)=><Fragment key={start}>
          {text.slice(i ? marks[i-1]![1] : 0,start)}
          <mark ref={i===0 ? hit : undefined}>{text.slice(start,end)}</mark>
        </Fragment>)}
        {text.slice(marks.at(-1)?.[1] ?? 0)}
      </div>
    </>}
  </div>
}
