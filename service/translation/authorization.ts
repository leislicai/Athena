import type { Candidate, Draft, HostSnapshot, Scope, Verdict } from '../../contracts/translation.ts'

/** A restriction can only reduce the versions offered to or used by a tool. */
export function permittedVersions(scope: Scope, proposed: readonly string[]): string[] {
  return scope === 'summary' ? [...new Set(proposed)] : []
}

function sameDraft(a: Draft, b: Draft) {
  return a.id === b.id && a.revision === b.revision && a.bodySha256 === b.bodySha256
    && a.destinationId === b.destinationId && a.versionIds.length === b.versionIds.length
    && a.versionIds.every((id,i) => id === b.versionIds[i])
}
/** Receives validated, immutable data only. This verdict is never a capability. */
function compare(c: Candidate, h: HostSnapshot): Verdict {
  const s = h.source
  if (c.schema !== 1 || c.action !== 'deliver_summary' || !h.activeHumanBinding
    || !h.liveSideOwnedByUser || c.requestId !== h.requestId || c.sessionId !== h.sessionId
    || (s.kind !== 'human' && s.kind !== 'button')) return {kind:'reject',reason:'identity'}
  if (s.kind === 'human' && (s.rpcId !== h.requestId || s.sessionId !== h.sessionId
    || s.userSeq !== h.userSeq || s.turnSeq !== h.turnSeq)) return {kind:'reject',reason:'identity'}
  if (!h.ownMainId || h.ownMainId === h.sessionId || h.ownMainId !== c.draft.destinationId)
    return {kind:'reject',reason:'target'}
  if (!sameDraft(h.current,c.draft)) return {kind:'reject',reason:'stale'}
  if (s.kind === 'button' && (!s.eventId || !s.valid || !sameDraft(s.approved,h.current)))
    return {kind:'reject',reason:'grant'}
  if (h.operation !== 'new') return {kind:'lookup_only',state:h.operation}
  if (h.pendingRestriction === 'revoked') return {kind:'reject',reason:'revoked'}
  if (c.timing !== 'now') return {kind:'draft_only',reason:'timing'}
  const granted = s.kind === 'human' ? s.rawIntent : s.scope
  if (granted === 'none') return {kind:'draft_only',reason:'no_direct_request'}
  if (c.scope === 'unknown' || h.pendingRestriction === 'unknown') return {kind:'draft_only',reason:'unclear_scope'}
  const textOnly = h.pendingRestriction === 'text-only' || granted === 'text-only' || c.scope === 'text-only'
  const ids = c.draft.versionIds
  if ((textOnly && ids.length !== 0) || new Set(ids).size !== ids.length
    || ids.some(id => !h.readableVersionIds.includes(id))) return {kind:'reject',reason:'file_scope'}
  return {kind:'would_allow',scope:textOnly?'text-only':'summary',versionIds:[...ids]}
}

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && value.trim() !== '' && value.trim() === value
}
function validDraft(d: unknown): d is Draft {
  return record(d, ['id', 'revision', 'bodySha256', 'destinationId', 'versionIds'])
    && identifier(d.id) && identifier(d.destinationId) && Number.isSafeInteger(d.revision) && Number(d.revision) > 0
    && typeof d.bodySha256 === 'string' && /^[a-f0-9]{64}$/u.test(d.bodySha256)
    && Array.isArray(d.versionIds) && d.versionIds.length <= 128 && Array.from(d.versionIds).every(identifier)
    && new Set(d.versionIds).size === d.versionIds.length
}
function candidate(value: unknown): value is Candidate {
  return record(value, ['schema', 'action', 'sessionId', 'requestId', 'scope', 'timing', 'draft'])
    && value.schema === 1 && value.action === 'deliver_summary' && identifier(value.sessionId) && identifier(value.requestId)
    && (value.scope === 'unknown' || value.scope === 'text-only' || value.scope === 'summary')
    && (value.timing === 'now' || value.timing === 'after_confirmation' || value.timing === 'unknown') && validDraft(value.draft)
}

/** Shadow evaluation only. No operation is performed even for would_allow. */
export function reviewCandidate(value: unknown, host: HostSnapshot): Verdict {
  try {
    if (candidate(value) && validDraft(host.current) && host.activeHumanBinding === true && host.liveSideOwnedByUser === true
      && Number.isSafeInteger(host.userSeq) && host.userSeq >= 0 && Number.isSafeInteger(host.turnSeq) && host.turnSeq >= 0
      && ['new', 'pending', 'delivered', 'unknown'].includes(host.operation)
      && ['none', 'text-only', 'unknown', 'revoked'].includes(host.pendingRestriction)
      && Array.isArray(host.readableVersionIds) && host.readableVersionIds.every(identifier)
      && ((host.source.kind === 'human' && ['text-only', 'summary', 'none'].includes(host.source.rawIntent))
        || (host.source.kind === 'button' && identifier(host.source.eventId)
          && typeof host.source.valid === 'boolean' && validDraft(host.source.approved)
          && ['text-only', 'summary'].includes(host.source.scope)))) return compare(value, host)
  } catch { /* Unreadable snapshots never authorize. */ }
  return { kind: 'reject', reason: 'identity' }
}
