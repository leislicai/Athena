import * as identity from './locales/identity.ts'
import * as metrics from './locales/metrics.ts'
import * as pair from './locales/first-comparison.ts'
import * as lab from './locales/lab.ts'
import * as preferences from './locales/preferences.ts'
import * as sources from './locales/tool-sources.ts'
import * as assistants from './locales/assistants.ts'
import * as workspace from './locales/workspace.ts'
import * as connections from './locales/connections.ts'
import * as conversation from './locales/conversation.ts'
import * as voice from './locales/voice.ts'
import * as work from './locales/work.ts'
import * as goals from './locales/goals.ts'
import * as library from './locales/library.ts'
import * as activity from './locales/activity.ts'
import * as memory from './locales/memory.ts'
/** `athena` namespace dictionaries: the Athena root page's copy. */

import type {} from '@athena/platform/client-ui-slots'

/** Dictionary namespace owned by this plugin. */
export const NS = 'athena'

/** Simplified Chinese dictionary — the key-set source of truth. */
export const zh = {
  ...identity.zh,
  ...preferences.zh,
  ...sources.zh,
  ...lab.zh,
  ...metrics.zh,
  ...pair.zh,
  ...assistants.zh,
  ...workspace.zh,
  ...connections.zh,
  ...conversation.zh,
  ...voice.zh,
  ...work.zh,
  ...goals.zh,
  ...library.zh,
  ...activity.zh,
  ...memory.zh,
} as const

/** Dictionary key union for this namespace. */
export type AthenaKey = keyof typeof zh

/** Minimal English dictionary matching the key set above. */
export const en: Record<AthenaKey, string> = {
  ...identity.en,
  ...preferences.en,
  ...sources.en,
  ...lab.en,
  ...metrics.en,
  ...pair.en,
  ...assistants.en,
  ...workspace.en,
  ...connections.en,
  ...conversation.en,
  ...voice.en,
  ...work.en,
  ...goals.en,
  ...library.en,
  ...activity.en,
  ...memory.en,
}

/** Short business wording for one observed event kind. */
const KIND_KEYS: Readonly<Record<string, AthenaKey>> = {
  'user-message': 'activity.userMessage',
  'assistant-message': 'activity.assistantMessage',
  'turn-start': 'activity.turnStart',
  'turn-end': 'activity.turnEnd',
}

/**
 * @param kind - backend event kind, treated as an opaque value.
 * @param t - dictionary binding for this namespace.
 * @returns the localized activity sentence.
 */
export function kindLabel(kind: string, t: (key: AthenaKey) => string): string {
  return t(KIND_KEYS[kind] ?? 'activity.unknown')
}

declare module '@athena/platform/client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Athena root-page copy. */
    'athena': AthenaKey
  }
}
