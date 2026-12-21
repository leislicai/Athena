/** Search only while the native dialog is open. Workspace history and conversation text fail independently. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconSearchOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaTaskSummary, AthenaWorkFile } from '@athena/contracts'
import { chatSearchText } from '../../contracts/visibility.ts'
import { statusLabelKey } from '../state/work-status.ts'
import { labelMatches, workMatches } from '../work-list/filters.ts'
import type { SidebarProps } from './sidebar.tsx'
import modal from '../theme/modal.module.css'
import css from './shell.module.css'

type Props = Pick<SidebarProps, 't' | 'topics' | 'messages' | 'searchSessions' | 'searchWork' | 'mainSessionId'
  | 'pinned' | 'recent' | 'onConversation' | 'onTopic' | 'selectedTopic' | 'onInspectTask' | 'onOpenTask'
  | 'onWorkList' | 'onReadFile'> & { onDismiss: () => void }
type Hit = { key: string; label: string; type: string; detail?: string } & ({ open: () => void } | { file: AthenaWorkFile })
type Source<T> = (text: string, signal: AbortSignal) => Promise<T>

function useSource<T>(text: string, read: Source<T> | undefined) {
  const [result, setResult] = useState<{ text: string; data?: T; failed?: boolean }>()
  useEffect(() => {
    setResult(undefined)
    if (!text || !read) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      try {
        const data = await read(text, signal)
        if (!signal.aborted) setResult({ text, data })
      } catch {
        if (!signal.aborted) setResult({ text, failed: true })
      }
    }, 180)
    return () => { clearTimeout(timer); controller.abort() }
  }, [text, read])
  const current = result?.text === text ? result : undefined
  return { data: current?.data, loading: !!text && !!read && !current, failed: current?.failed }
}

/** Scan newest visible user and assistant text first. Bound the number and length of rendered excerpts. */
function messageHits(messages: Props['messages'], needle: string) {
  const hits: { id: string; label: string }[] = []
  if (!needle) return hits
  for (let i = messages.length - 1; i >= 0 && hits.length < 60; i--) {
    const message = messages[i]!
    if (message.intermediate || (message.role !== 'user' && message.role !== 'assistant')) continue
    const text = chatSearchText(message.text)
    const index = text.toLowerCase().indexOf(needle)
    if (index < 0) continue
    const start = Math.max(0, index - 28)
    const end = index + needle.length + 100
    const label = (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
    hits.push({ id: message.id, label })
  }
  return hits
}

function workHits(props: Props, needle: string, matches: readonly AthenaTaskSummary[]): Hit[] {
  const { t, pinned, recent, onInspectTask, onOpenTask, onReadFile } = props
  const found = new Map<string, AthenaTaskSummary>()
  for (const task of [...pinned, ...recent, ...matches]) {
    if (workMatches(task, needle, task.goalTitle)) found.set(task.taskId, task)
  }
  const attachments = new Map<string, Hit>()
  const tasks: Hit[] = []
  for (const task of found.values()) {
    const type = t('nav.work') + ' · ' + t(statusLabelKey(task.status))
    const goal = task.goalTitle
    tasks.push({ key: 'work:' + task.taskId, type, label: task.title,
      ...(goal && needle && labelMatches(goal, needle) ? { detail: t('nav.goals') + ' · ' + goal } : {}),
      open: () => (onInspectTask ?? onOpenTask)(task.taskId) })
    if (!needle || !onReadFile || (task.status !== 'awaiting_confirm' && task.status !== 'confirmed')) continue
    for (const file of task.deliveryFiles ?? []) {
      if (!labelMatches(file.name, needle)) continue
      const key = 'file:' + file.fileId + '/' + file.versionId
      attachments.set(key, { key, file, label: file.name, detail: task.title,
        type: t(task.status === 'confirmed' ? 'work.fileAccepted' : 'work.fileDraft') + ' · v' + file.versionNumber })
    }
  }
  return [...Array.from(attachments.values()).slice(0, 6), ...tasks]
}

export function WorkspaceSearch(props: Props) {
  const { t, searchSessions, searchWork, topics, mainSessionId, selectedTopic, messages, onConversation, onTopic,
    onReadFile, onDismiss, onWorkList } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [opening, setOpening] = useState<string>()
  const [fileError, setFileError] = useState(false)
  const text = query.trim()
  const needle = text.normalize('NFC').toLowerCase()
  const searchTasks = useCallback(async (search: string) => {
    const page = await searchWork?.({ scope: 'all', limit: 12, filters: { search } })
    return page?.items ?? []
  }, [searchWork])
  const chatNeedle = chatSearchText(needle)
  const sessions = useSource(chatNeedle, searchSessions)
  const work = useSource(text, searchWork && searchTasks)
  const excerpts = useMemo(() => messageHits(messages, chatNeedle), [messages, chatNeedle])
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    input.current?.focus()
    return () => { if (node.open) node.close() }
  }, [])
  useEffect(() => { if (list.current) list.current.scrollTop = 0 }, [needle])

  const coverage = Array.isArray(sessions.data) ? { ids: sessions.data, partial: false, truncated: false } : sessions.data
  const matching = new Set(coverage?.ids)
  const partial = sessions.failed || coverage?.partial
  const chats: Hit[] = []
  if (mainSessionId && matching.has(mainSessionId)) {
    chats.push({ key: 'main', label: t('topics.all'), type: t('nav.conversation'), open: onConversation })
  }
  for (const chat of topics) {
    if (needle && !labelMatches(chat.title, needle) && !(chat.sessionId && matching.has(chat.sessionId))) continue
    chats.push({ key: 'topic:' + chat.id, label: chat.title,
      type: t(chat.archived ? 'topics.archived' : 'topics.recent'), open: () => onTopic(chat.id) })
    if (chats.length >= 60) break
  }
  const tasks = workHits(props, needle, work.data ?? [])
  // Leave room for work even when many chat titles match. Stable keys keep the focused choice intact.
  const choices: Hit[] = [...chats.slice(0, 24), ...tasks.slice(0, 18), ...excerpts.map(({ id, label }) => ({
    key: 'message:' + id, label, type: t('nav.conversation'), open: () => {
      if (selectedTopic === null) onConversation()
      else onTopic(selectedTopic)
      requestAnimationFrame(() => {
        const node = document.getElementById('message-' + id)
        node?.scrollIntoView({ block: 'center' })
        node?.animate([{ background: 'var(--athena-accent-soft)' }, { background: 'transparent' }], 1600)
      })
    },
  })), ...chats.slice(24), ...tasks.slice(18)]
  const results = choices.slice(0, 60)

  function dismiss() {
    dialog.current?.close()
    onDismiss()
  }
  async function select(row: Hit) {
    if (opening) return
    if ('open' in row) { dismiss(); row.open(); return }
    if (!onReadFile) return
    setFileError(false)
    setOpening(row.key)
    try {
      const opened = await onReadFile(row.file.fileId, row.file.versionId, () => {
        if (!dialog.current?.open) return false
        dismiss()
        return true
      })
      if (opened === false) setFileError(true)
    } catch { setFileError(true) } finally { setOpening(undefined) }
  }
  return <dialog className={modal.native + ' ' + css.search} ref={dialog} aria-label={t('topics.search')}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }} onKeyDown={event => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-search-hit]'))
      const index = items.indexOf(event.target as HTMLButtonElement)
      if (!items.length || (index < 0 && event.target !== input.current)) return
      event.preventDefault()
      if (event.key === 'ArrowUp' && index === 0) input.current?.focus()
      else if (event.key === 'ArrowDown') items[Math.min(index + 1, items.length - 1)]?.focus()
      else items[index === -1 ? items.length - 1 : index - 1]?.focus()
    }}>
    <header><IconSearchOutlineRegular size={18} />
      <input ref={input} value={query} maxLength={256} aria-label={t('topics.query')} placeholder={t('topics.query')}
        readOnly={!!opening} onChange={event => { setFileError(false); setQuery(event.currentTarget.value) }}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.repeat && !event.nativeEvent.isComposing && event.keyCode !== 229 && results[0]) {
            event.preventDefault()
            void select(results[0])
          }
        }} />
      <button type="button" onClick={dismiss} aria-label={t('topics.close')}>Esc</button>
    </header>
    <div ref={list}>
      {partial && <p role="status">{t('topics.partialSearch')}</p>}
      {(coverage?.truncated || (text && choices.length > 60)) && <p role="status">{t('topics.limitSearch')}</p>}
      {work.failed && <p role="status">{t('topics.workUnavailable')}</p>}
      {fileError && <p role="alert">{t('work.list.fileError')}</p>}
      {!results.length && !partial && !work.failed &&
        <p role="status">{t(sessions.loading || work.loading ? 'context.loading' : 'topics.empty')}</p>}
      {results.map(row => <button key={row.key} data-search-hit type="button" aria-busy={opening === row.key}
        onClick={() => { void select(row) }}>
        <small>{row.type}</small>
        <span>{row.label}{row.detail && <em>{row.detail}</em>}</span>
      </button>)}
    </div>
    {text && searchWork && <footer>
      <button data-search-hit type="button" onClick={() => { dismiss(); onWorkList('all', text) }}>{t('work.list.searchAll')}</button>
    </footer>}
  </dialog>
}
