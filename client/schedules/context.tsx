import { createContext, useContext } from 'react'
import type { AthenaScheduleRequest, AthenaScheduleValue } from '@athena/contracts'
import { en, zh } from '../locales/schedules.ts'
import css from './schedule-page.module.css'

export type ScheduleAPI = (request: AthenaScheduleRequest) => Promise<AthenaScheduleValue>
export const ScheduleContext = createContext<{ api?: ScheduleAPI; id?: string; open(id: string): void; labels: typeof en }>({ open: () => { }, labels: zh })
export function ScheduleCard({ card }: { card: { id: string; title: string; scheduledAt: string; timing: string; destination: string } }) {
  const { open, labels: l } = useContext(ScheduleContext)
  const date = new Date(card.scheduledAt)
  return <section className={css.card}>
    <div className={css.row}>
      <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect x="2" y="5" width="28" height="25" rx="6" stroke="currentColor" opacity=".45" />
        <path d="M2 13h28M10 3v5m12-5v5M9 19h2m4 0h2m4 0h2M9 24h2m4 0h2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="27" cy="26" r="8" fill="#f5b532" /><path d="M27 21v5h-4" stroke="#5f4114" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <div><strong>{card.title}</strong><small>{l.scheduled}</small></div>
    </div>
    <p>{l[card.timing as keyof typeof l]} · {date.toLocaleString()} · {l[card.destination as keyof typeof l]}</p>
    <button type="button" onClick={() => open(card.id)}>{l.open}</button>
  </section>
}
