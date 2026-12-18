import { createContext, useContext, useId, useState, type ReactNode } from 'react'
import css from './quick.module.css'

type Flags = Readonly<Record<string, boolean>>
const GroupState = createContext<{ flags: Flags; set: (key: string, value: boolean) => void } | null>(null)

/** Store only disclosure choices. The workspace keeps them while its sidebar is closed. */
export function QuickGroups({ children }: { children: ReactNode }) {
  const parent = useContext(GroupState)
  const [flags, setFlags] = useState<Flags>({})
  if (parent) return children
  function set(key: string, value: boolean) {
    setFlags(previous => previous[key] === value ? previous : { ...previous, [key]: value })
  }
  return <GroupState.Provider value={{ flags, set }}>{children}</GroupState.Provider>
}

export function useGroupFlag(key: string, initial = false) {
  const state = useContext(GroupState)
  return [state?.flags[key] ?? initial, (value: boolean) => state?.set(key, value)] as const
}

/** Mount the body on expansion so a folded section does not fetch data or receive focus. */
export function QuickGroup({ name, title, glyph, count, initial = true, unread, children }: {
  name: string
  title: string
  glyph?: ReactNode
  count?: number
  initial?: boolean
  unread?: string | undefined
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useGroupFlag('open:' + name, initial)
  const Heading = glyph ? 'h2' : 'h3'
  return <section className={css.group}>
    <Heading className={css.listHeading} aria-label={title}>
      <button type="button" aria-expanded={open} aria-controls={id} aria-label={title}
        aria-description={unread ?? count?.toString()} onClick={() => setOpen(!open)}>
        {glyph}
        {title}
        {count !== undefined && <span className={css.count} data-attention={name === 'pending' && count > 0}>{count}</span>}
        {unread && <span className={css.unread} title={unread} />}
        <svg className={css.chevron} width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </button>
    </Heading>
    <div id={id} className={css.groupBody} hidden={!open}>{open && children}</div>
  </section>
}
