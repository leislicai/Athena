import { useEffect, useMemo, useRef, useState } from 'react'
import type { AthenaTaskSummary, AthenaTaskQueryRequest, AthenaTaskStatus } from '@athena/contracts'
import type { WorkPageProps } from './page.tsx'
import { TaskCard, type WorkGoalLinks } from '../today/task-card.tsx'
import ui from '../theme/page.module.css'

type Props = Pick<WorkPageProps, 'read' | 't' | 'onOpen' | 'onSetPinned' | 'onOpenFile'> & {
  links: WorkGoalLinks
  revision: WorkPageProps['groups']
  history: boolean
  status: AthenaTaskStatus | 'any'
  hasFiles: boolean
  search: string
  pinned: boolean
  relation: 'any' | 'linked' | 'independent'
}
type Page = { rows: readonly AthenaTaskSummary[]; cursor: string | undefined; loading: boolean; error: boolean }

/** The parent keys this component by its complete query. A refresh retains already visible pages. */
export function WorkRecords({ read, revision, history, pinned, relation, status, hasFiles, ...actions }: Props) {
  const { search, t } = actions
  const [page, setPage] = useState<Page>({ rows: [], cursor: undefined, loading: true, error: false })
  const load = useRef<() => void>(() => {})
  const snapshot = useRef(page)
  const positions = useRef<ReadonlySet<string>>(new Set())
  const request = useMemo<AthenaTaskQueryRequest>(() => ({
    scope: pinned ? 'pinned' : 'all', limit: 30,
    filters: { history, search, ...(relation !== 'any' ? { relation } : {}),
      ...(status !== 'any' ? { status } : {}), ...(hasFiles ? { hasFiles } : {}) },
  }), [history, search, pinned, relation, status, hasFiles])
  useEffect(() => {
    let retired = false
    let busy = false
    const update = (next: Page) => { snapshot.current = next; setPage(next) }
    async function fetchPage(append: boolean) {
      if (busy || retired) return
      busy = true
      const previous = snapshot.current
      update({ ...previous, loading: true, error: false })
      const rows = new Map((append ? previous.rows : []).map(row => [row.taskId, row]))
      let cursor = append ? previous.cursor : undefined
      try {
        const visited = new Set(append ? positions.current : [])
        do {
          if (cursor !== undefined) visited.add(cursor)
          const result = await read({ ...request, ...(cursor === undefined ? {} : { cursor }) })
          if (retired) return
          for (const row of result.items) rows.set(row.taskId, row)
          cursor = result.nextCursor
          if (cursor !== undefined && (!cursor || visited.has(cursor) || !result.items.length)) throw new Error('Invalid task cursor')
        } while (!append && cursor !== undefined && rows.size < previous.rows.length)
        positions.current = visited
        update({ rows: [...rows.values()], cursor, loading: false, error: false })
        load.current = () => { void fetchPage(true) }
      } catch {
        if (retired) return
        update({ ...previous, loading: false, error: true })
        load.current = () => { void fetchPage(append) }
      } finally { busy = false }
    }
    void fetchPage(false)
    return () => { retired = true }
  }, [read, request, revision])
  return <div aria-busy={page.loading}>
    {page.rows.map(task => <TaskCard key={task.taskId} task={task} {...actions} />)}
    {page.error && <p className={ui.error} role="alert">{t('work.error.load')}
      <button type="button" className={ui.subtle} onClick={() => load.current()}>{t('action.retry')}</button>
    </p>}
    {!page.rows.length && !page.loading && !page.error && <p className={ui.empty}>
      {t(search || pinned || hasFiles || status !== 'any' || relation !== 'any' ? 'work.today.noMatch' : history ? 'work.list.emptyHistory' : 'work.list.empty')}
    </p>}
    {page.loading && <p className={ui.loading} role="status">{t('work.list.loading')}</p>}
    {page.cursor && !page.error && !page.loading &&
      <button type="button" className={ui.more} onClick={() => load.current()}>{t('work.list.more')}</button>}
  </div>
}
