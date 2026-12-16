/**
 * Athena's Host-side durable domain.
 *
 * M1 stores exactly one record: the pointer to the single continuous
 * conversation. Later modules add their own tables or move personal work into
 * SQLite; this pointer stays the entry the page reads at startup.
 * @module @deepseek-ai/dsh-athena-app-api/domain
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

/** Durable shape of the continuous-conversation pointer. */
const continuousSession = z.object({
  /** Session the Athena page shows; the only conversation M1 exposes. */
  sessionId: z.string().min(1),
  /** ISO 8601 instant of the last pointer write. */
  updatedAt: z.string().min(1),
})

/** Stored value of the continuous-conversation pointer. */
export type ContinuousSessionRecord = z.infer<typeof continuousSession>

/** Table key of the single pointer record. */
export const CONTINUOUS_SESSION_KEY = 'current'

/** The `athena` domain: one table keyed by the fixed pointer key. */
export const athenaDomainSpec = defineDomain({
  name: 'athena',
  version: 1,
  tables: { continuous_session: domainTable<'current', ContinuousSessionRecord>(continuousSession) },
})
