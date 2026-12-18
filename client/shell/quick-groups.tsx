import { createContext, useContext, useState, type ReactNode } from 'react'
import css from './quick.module.css'

type Flags = Readonly<Record<string, boolean>>
const GroupState = createContext<{ flags: Flags; set: (key: string, value: boolean) => void } | null>(null)

/** Keep list choices during navigation, and discard them when this panel closes. */
export function QuickGroups({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<Flags>({})
  function set(key: string, value: boolean) {
    setFlags(previous => previous[key] === value ? previous : { ...previous, [key]: value })
  }
  return <GroupState.Provider value={{ flags, set }}>{children}</GroupState.Provider>
}

export function useGroupFlag(key: string) {
  const state = useContext(GroupState)
  return [state?.flags[key] ?? false, (value: boolean) => state?.set(key, value)] as const
}

export function QuickGroup({ name, title, children }: { name: string; title: ReactNode; children: ReactNode }) {
  const [collapsed, setCollapsed] = useGroupFlag('collapsed:' + name)
  return <details className={css.group} open={!collapsed} onToggle={event => {
    if (event.currentTarget.open === collapsed) setCollapsed(!event.currentTarget.open)
  }}>
    <summary>{title}</summary>
    {children}
  </details>
}
