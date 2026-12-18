import { useContext, useEffect, useState, type ReactNode } from 'react'
import type { AthenaScheduleRequest as Request, AthenaScheduleItem as Item, AthenaScheduleRun } from '@athena/contracts'
import type { AthenaRootProps } from '../shell/root-types.tsx'
import { ReplyContent } from '../conversation/reply-content.tsx'
import { ScheduleContext, type ScheduleAPI } from './context.tsx'
import css from './schedule-page.module.css'

type Props = Pick<AthenaRootProps, 't' | 'library'>
export function SchedulePage({ t, library, fallback }: Props & { fallback: ReactNode }) {
  const { api, id } = useContext(ScheduleContext)
  return api ? <Manager key={id} api={api} t={t} library={library} /> : <>{fallback}</>
}

function Manager({ api, t, library }: Props & { api: ScheduleAPI }) {
  const { labels: l, id } = useContext(ScheduleContext)
  const [items, setItems] = useState<Item[]>()
  const [selected, select] = useState(id ?? '')
  const [tab, setTab] = useState(id ? 'all' : 'active')
  const [query, search] = useState('')
  const [revision, refresh] = useState(0)
  const [history, showHistory] = useState(false)
  const [runs, setRuns] = useState<readonly AthenaScheduleRun[]>()
  const [editing, edit] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = items?.find(row => row.id === selected)
  const label = (key: string) => l[key as keyof typeof l] ?? key
  const frequency = (row: Item) => {
    if (!row.rule) return label(row.timing)
    if (/BYDAY=MO,TU,WE,TH,FR(?:;|$)/u.test(row.rule)) return l.weekdays
    const frequency = /FREQ=(DAILY|WEEKLY|MONTHLY)/u.exec(row.rule)?.[1]
    return frequency && !/INTERVAL=|COUNT=|UNTIL=/u.test(row.rule) ? label(frequency.toLowerCase()) : l.rrule
  }
  const rows = items?.filter(row => (tab === 'all' || row.status === tab) && row.title.toLowerCase().includes(query.trim().toLowerCase()))
  useEffect(() => {
    let mounted = true
    const load = async () => {
      try {
        const value = await api({ action: 'list' })
        if (!mounted) return
        setItems([...value.items].sort((a, b) => a.status === 'active' ? b.status === 'active' ? a.scheduledAt.localeCompare(b.scheduledAt) : -1 : b.status === 'active' ? 1 : b.scheduledAt.localeCompare(a.scheduledAt)))
        if (history && selected && value.items.some(item => item.id === selected)) {
          const result = await api({ action: 'history', id: selected })
          if (mounted) setRuns(result.runs)
        }
      } catch { if (mounted) setError(l.error) }
    }
    void load()
    const timer = window.setInterval(() => { if (!document.hidden && !editing) void load() }, 5000)
    return () => { mounted = false; window.clearInterval(timer) }
  }, [api, revision, history, selected, editing, l])
  function choose(value: string) {
    setConfirmDelete(false); select(value); showHistory(false); setRuns(undefined); edit(value === 'new'); setError('')
  }
  async function submit(r: Request) {
    if (busy) return
    if (r.action === 'delete' && !confirmDelete) { setConfirmDelete(true); return }
    setBusy(true); setError('')
    try {
      const result = await api({ ...r, ...(current ? { id: current.id, ...(current.updatedAt ? { updatedAt: current.updatedAt } : {}) } : {}) })
      const item = result.items[0]
      if (item) {
        setItems(prev => [item, ...(prev ?? []).filter(row => row.id !== item.id)])
        setTab(item.status); search(''); choose(item.id)
        if (r.action === 'run') showHistory(true)
      } else choose('')
      refresh(x => x + 1)
    } catch { setError(l.error) } finally { setBusy(false) }
  }
  return <div className={css.layout} data-detail={Boolean(selected)}>
    <section className={css.list}>
      <header><h1>{l.scheduled}</h1><button className={css.primary} onClick={() => choose('new')}>＋ {l.new}</button></header>
      <div className={css.tabs}>{['active', 'paused', 'ended', 'all'].map(key => <button key={key} aria-pressed={tab === key}
        onClick={() => { setTab(key); choose('') }}>{label(key)}</button>)}</div>
      <input type="search" placeholder={l.search} value={query} onChange={e => search(e.target.value)} />
      {!selected && error && <p role="alert">{error}</p>}
      {!rows ? <p>{l.loading}</p> : !rows.length ? <p>{l.empty}</p> : rows.map(row =>
        <button key={row.id} className={css.item} aria-pressed={row.id === selected} onClick={() => choose(row.id)}>
          <div><strong>{row.title}</strong><small>{frequency(row)} · {row.status === 'active' ? l.next : row.status === 'ended' ? l.last : ''} {new Date(row.scheduledAt).toLocaleString()}</small></div>
          <span data-active={row.status === 'active'}>{label(row.status)}</span>
        </button>)}
    </section>
    <section className={css.detail}>
      {!selected ? <p className={css.empty}>{l.detail}</p> : <>
        <header>
          <div className={css.tabs}>
            <button aria-pressed={!history} onClick={() => showHistory(false)}>{l.rule}</button>
            {current && !editing && <button aria-pressed={history} onClick={() => { setConfirmDelete(false); showHistory(true) }}>{l.history}</button>}
          </div>
          <button aria-label={l.close} onClick={() => choose('')}>×</button>
        </header>
        {error && <p role="alert">{error}</p>}
        {editing ? <Editor key={selected} item={current} busy={busy} submit={submit} cancel={() => choose(current?.id ?? '')} /> :
          !current ? <p>{items ? l.deleted : l.loading}</p> : <>
            <h2>{current.title}</h2>
            {history ? !runs ? <p>{l.loading}</p> : !runs.length ? <p>{l.none}</p> : runs.map((r, i) =>
              <details key={r.id} open={i === 0}><summary>{new Date(r.time).toLocaleString()} · {label(r.status)}</summary>
                <ReplyContent t={t} text={r.body} />
                {r.file && <button className={css.primary} onClick={() => void library.openFile(r.file!.fileId, r.file!.versionId)}>{r.file.name}</button>}
              </details>) : <>
              <p className={css.prompt}>{current.prompt}</p>
              <dl>
                <dt>{l.timing}</dt><dd>{frequency(current)} · {new Date(current.scheduledAt).toLocaleString()} · {label(current.status)}</dd>
                <dt>{l.mode}</dt><dd>{current.mode === 'work' ? l.execute : label(current.mode)}</dd>
                <dt>{l.source}</dt><dd>{label(current.scope)} {current.scope === 'chat' ? current.origin : current.reference}</dd>
                <dt>{l.to}</dt><dd>{current.destination === 'origin' ? current.origin : label(current.destination)}</dd>
                <dt>{l.format}</dt><dd>{label(current.format)}</dd>
              </dl>
              {current.rule && <small>{current.rule}</small>}
              {confirmDelete && <p role="alert">{l.confirm}</p>}
              <footer>
                {confirmDelete && <button disabled={busy} onClick={() => setConfirmDelete(false)}>{l.cancel}</button>}
                {!confirmDelete && current.status !== 'ended' && <>
                  <button className={css.primary} onClick={() => edit(true)}>{l.edit}</button>
                  <button disabled={busy} onClick={() => void submit({ action: current.status === 'active' ? 'pause' : 'resume' })}>{current.status === 'active' ? l.pause : l.resume}</button>
                  <button disabled={busy} onClick={() => void submit({ action: 'run' })}>{l.run}</button>
                </>}
                <button disabled={busy} className={css.danger} onClick={() => void submit({ action: 'delete' })}>{l.remove}</button>
              </footer>
            </>}
          </>}
      </>}
    </section>
  </div>
}

function Editor({ item, busy, submit, cancel }: { item: Item | undefined; busy: boolean; submit(r: Request): void; cancel(): void }) {
  const { labels: l } = useContext(ScheduleContext)
  const [kind, setKind] = useState(item ? 'current' : 'at')
  const [scope, setScope] = useState(item?.scope ?? 'auto')
  const [mode, setMode] = useState(item?.mode ?? 'auto')
  const options = (keys: string[]) => keys.map(k => <option key={k} value={k}>{l[k as keyof typeof l]}</option>)
  const date = item ? new Date(item.scheduledAt) : new Date(Date.now() + 3600000)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  function schedule(values: FormData) {
    if (kind === 'current') return {}
    if (kind === 'daily') return { daily: String(values.get('daily')) }
    if (kind === 'rrule') return { rrule: String(values.get('rrule')).trim() }
    const at = String(values.get('at'))
    if (kind === 'at') return { at: new Date(at).toISOString() }
    const freq = kind === 'weekdays' ? 'WEEKLY;BYDAY=MO,TU,WE,TH,FR' : kind.toUpperCase()
    return { rrule: 'DTSTART;TZID=' + Intl.DateTimeFormat().resolvedOptions().timeZone + ':' + at.replace(/[-:]/gu, '') + '00\nRRULE:FREQ=' + freq }
  }
  return <form onSubmit={e => {
    e.preventDefault()
    const values = new FormData(e.currentTarget)
    const field = (k: string) => String(values.get(k) ?? '').trim()
    submit({
      action: item ? 'update' : 'create', title: field('title'), prompt: field('prompt'),
      ...schedule(values),
      ...(scope === 'auto' ? {} : { scope }), ...(mode === 'auto' ? {} : { mode }), ...(field('reference') ? { reference: field('reference') } : {}),
      destination: field('destination'), ...(field('format') === 'auto' ? {} : { format: field('format') })
    } as Request)
  }}>
    <label>{l.title}<input name="title" required maxLength={120} defaultValue={item?.title} /></label>
    <label>{l.prompt}<textarea name="prompt" required rows={4} defaultValue={item?.prompt} /></label>
    <label>{l.timing}<select value={kind} onChange={e => setKind(e.target.value)}>
      {item && <option value="current">{l.current} · {date.toLocaleString()}</option>}{options(['at', 'daily', 'weekdays', 'weekly', 'monthly', 'rrule'])}</select></label>
    {['at', 'weekdays', 'weekly', 'monthly'].includes(kind) && <input aria-label={l.timing} name="at" type="datetime-local" required defaultValue={local} />}
    {kind === 'daily' && <input aria-label={l.daily} name="daily" type="time" required defaultValue={local.slice(-5)} />}
    {kind === 'rrule' && <textarea aria-label={l.rrule} name="rrule" required defaultValue={item?.rule ?? ('DTSTART;TZID=' + Intl.DateTimeFormat().resolvedOptions().timeZone + ':' + local.replace(/[-:]/gu, '') + '00\nRRULE:FREQ=WEEKLY')} />}
    <details open={Boolean(item?.reference)}><summary>{l.advanced}</summary>
      <label>{l.mode}<select value={mode} onChange={e => setMode(e.target.value)}>{options(['auto', 'reminder', 'report', 'monitor'])}<option value="work">{l.execute}</option></select></label>
      <label>{l.source}<select value={scope} onChange={e => setScope(e.target.value)}>{options(['auto', 'independent', 'work', 'chat', 'goal', 'task', 'file'])}</select></label>
      {['goal', 'task', 'file'].includes(scope) && <label>{l.reference}<input name="reference" required defaultValue={item?.reference} /></label>}
      <label>{l.to}<select name="destination" defaultValue={item?.destination ?? 'main'}>{options(['main', 'origin', 'silent'])}</select></label>
      <label>{l.format}<select name="format" defaultValue={item?.format ?? 'auto'}>{options(['auto', 'text', 'md', 'docx', 'xlsx'])}</select></label>
    </details>
    <footer><button type="button" onClick={cancel}>{l.cancel}</button><button className={css.primary} disabled={busy}>{l.save}</button></footer>
  </form>
}
