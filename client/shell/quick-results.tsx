import { useEffect, useRef, useState } from 'react'
import type { AthenaActivityItem } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { ChatActivity, type QuickActivity } from './chat-activity.tsx'
import css from './quick.module.css'

type Page = { items: readonly AthenaActivityItem[]; cursor: number | undefined; loading: boolean; error: boolean }

/** Page independently of the chronological log, refreshing the visible range after review decisions. */
export function QuickResults({ t, feed, read }: {
  t: (key: AthenaKey) => string
  feed: QuickActivity
  read: NonNullable<QuickActivity['readResults']>
}) {
  const [page, setPage] = useState<Page>({ items: [], cursor: undefined, loading: true, error: false })
  const snapshot = useRef(page)
  const load = useRef<() => void>(() => {})
  const revision = feed.items.findLast(item => item.type === 'task.confirmed' || item.type === 'task.awaiting_confirm'
    || item.type === 'task.changes_requested' || item.type === 'task.cancelled')?.seq

  useEffect(() => {
    let retired = false
    let busy = false
    function update(next: Page) {
      snapshot.current = next
      setPage(next)
    }
    async function fetchResults(append: boolean) {
      if (busy || retired) return
      busy = true
      const previous = snapshot.current
      const items = append ? [...previous.items] : []
      let cursor = append ? previous.cursor : undefined
      update({ ...previous, loading: true, error: false })
      try {
        do {
          const result = await read(cursor)
          if (retired) return
          if (cursor !== undefined && result.nextBeforeSeq !== undefined && result.nextBeforeSeq >= cursor) {
            throw new Error('Invalid result cursor')
          }
          items.unshift(...result.items)
          cursor = result.nextBeforeSeq
        } while (!append && cursor !== undefined && items.length < previous.items.length)
        update({ items, cursor, loading: false, error: false })
        load.current = () => { void fetchResults(true) }
      } catch {
        if (retired) return
        update({ ...previous, loading: false, error: true })
        load.current = () => { void fetchResults(append) }
      } finally { busy = false }
    }
    void fetchResults(false)
    return () => { retired = true }
  }, [read, revision])

  // An expanded results section may still be off screen or inside a collapsed day.
  const [latestRow, setLatestRow] = useState<HTMLElement | null>(null)
  const latest = page.items.at(-1)?.seq
  const { onResultsSeen, unread } = feed
  useEffect(() => {
    if (!latest || !latestRow?.isConnected || !onResultsSeen || !unread || page.loading || page.error) return
    let visible = typeof IntersectionObserver === 'undefined'
    let acknowledged = false
    const acknowledge = () => {
      if (visible && !document.hidden && !acknowledged && latestRow.isConnected) {
        acknowledged = true
        void onResultsSeen(latest)
      }
    }
    const observer = visible ? undefined : new IntersectionObserver(entries => {
      visible = !!entries.at(-1)?.isIntersecting
      acknowledge()
    })
    observer?.observe(latestRow)
    acknowledge()
    document.addEventListener('visibilitychange', acknowledge)
    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', acknowledge)
    }
  }, [latest, latestRow, onResultsSeen, unread, page.loading, page.error])

  return <>
    <ChatActivity t={t} outputs latestResultRef={setLatestRow} feed={{ ...feed, items: page.items, loading: page.loading, error: page.error,
      onRetry: () => load.current() }} />
    {page.cursor !== undefined && !page.error && !page.loading &&
      <button type="button" className={css.activityLink} onClick={() => load.current()}>{t('quick.olderResults')}</button>}
  </>
}
