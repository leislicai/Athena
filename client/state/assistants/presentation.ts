import type { AthenaAssistantSummary, AthenaAssistantVersion } from '@athena/contracts'
import type { AthenaKey } from '../../locales.ts'

type Entry = AthenaAssistantSummary | AthenaAssistantVersion

/** Keep the internal method available for saved pins and resetting a personal default. */
export function isAthena(entry: Entry): boolean {
  return entry.category === 'general' && ('createdBy' in entry ? entry.createdBy === 'builtin' : entry.origin === 'default')
}

/** Old versions remain immutable, including their original labels. */
export function assistantName(entry: Entry, t: (key: AthenaKey) => string): string {
  return isAthena(entry) ? t('brand.name') : entry.name
}
