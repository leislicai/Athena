import type { AthenaKey } from '../locales.ts'

/** Group one event sequence into its local calendar day. */
export function dayKey(at: string): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Human-readable day heading for the activity stream. */
export function dayLabel(day: string, t: (key: AthenaKey) => string): string {
  const now = new Date()
  const today = dayKey(now.toISOString())
  const previous = new Date(now)
  previous.setDate(previous.getDate() - 1)
  const yesterday = dayKey(previous.toISOString())
  if (day === today) return t('activity.today')
  if (day === yesterday) return t('activity.yesterday')
  return new Date(`${day}T12:00:00`).toLocaleDateString(t('activity.locale'), {
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }), month: 'long', day: 'numeric',
  })
}
