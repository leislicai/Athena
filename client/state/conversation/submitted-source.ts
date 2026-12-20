import type { AthenaDocumentLocation, AthenaResourceLinkValue } from '@athena/contracts'
import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'
import { documentMarker, librarySectionTitle } from '../../../contracts/resource-reference.ts'
import type { ConversationMessage } from './contracts.ts'

type Attached = {
  fileId: string; versionId: string; fileName: string; versionNumber: number; purpose: string
  excerpt?: string; sourceExtractionId?: string; blockIds?: readonly string[]
  locations?: readonly AthenaDocumentLocation[]
}
type Material = { refs: readonly Attached[]; sectionLengths?: readonly number[] }

export function submittedLink(session: string, row: ConversationMessage, link: AthenaResourceLinkValue) {
  return row.role === 'user' && !!row.requestId && link.submittedRequestId === row.requestId &&
    link.targetKind === 'message' && link.targetId === session + ':' + row.id && link.purpose === 'conversation-message'
}

function sectionOf(source: Material, text: string, link: AthenaResourceLinkValue) {
  const { refs, sectionLengths } = source
  if (!Array.isArray(refs) || !refs.length) return
  // A title can occur verbatim inside any source. Older multi-file messages
  // lack offsets, so splitting those by headings could expose another file.
  if (sectionLengths === undefined ? refs.length !== 1 :
    !Array.isArray(sectionLengths) || sectionLengths.length !== refs.length) return
  let cursor = 0
  let found: { ref: Attached; body: string } | undefined
  for (const [index, ref] of refs.entries()) {
    if (!ref || typeof ref.fileName !== 'string' || !Number.isSafeInteger(ref.versionNumber) || typeof ref.purpose !== 'string') return
    const title = (index ? '\n\n' : '') + '### ' + librarySectionTitle(ref.fileName,ref.versionNumber,ref.purpose) + '\n'
    if (!text.startsWith(title,cursor)) return
    cursor += title.length
    const size = sectionLengths === undefined ? text.length - cursor : sectionLengths[index]!
    if (!Number.isSafeInteger(size) || size < 0 || cursor + size > text.length) return
    if (ref.fileId === link.fileId && ref.versionId === link.versionId) {
      if (found || ref.purpose !== link.purpose || ref.versionNumber !== link.versionNumber) return
      found = { ref, body: text.slice(cursor,cursor + size) }
    }
    cursor += size
  }
  return cursor === text.length ? found : undefined
}

// Storage, transport and citations need not serialize keys in the same order.
function locationKey(value: AthenaDocumentLocation) {
  return JSON.stringify(value, (_key, part: unknown) => {
    if (!part || typeof part !== 'object' || Array.isArray(part)) return part
    return Object.fromEntries(Object.entries(part).sort(([a],[b])=>a<b?-1:a>b?1:0))
  })
}

// Only strip the exact location records generated for these ordered blocks.
// A previous build could attach a wider range than the user selected.
function readable(ref: Attached, body: string, link: AthenaResourceLinkValue) {
  if (ref.excerpt !== undefined || link.excerpt !== undefined || link.excerptSha256 !== undefined) return
  if ((link.location || link.blockIds) && !link.sourceExtractionId) return
  if (link.sourceExtractionId !== undefined && link.sourceExtractionId !== ref.sourceExtractionId) return
  const { blockIds: ids, locations } = ref
  if (ref.sourceExtractionId === undefined)
    return ids || locations || link.blockIds || link.location ? undefined : body
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
    !Array.isArray(locations) || locations.length !== ids.length) return
  const requested = new Set(link.blockIds)
  if (link.blockIds && !requested.size && !link.location) return
  if (requested.size && (ids.length !== requested.size || ids.some(id=>!requested.has(id)))) return
  if (link.location) {
    const expected = locationKey(link.location)
    if ((requested.size ? [locations[0]] : locations).some(loc=>!loc || locationKey(loc)!==expected)) return
  }
  const parts:string[] = []
  let cursor = 0
  for (const [index, id] of ids.entries()) {
    if (typeof id !== 'string' || !id || !locations[index]) return
    const marker = documentMarker(id,locations[index]!) + (index < ids.length-1 ? '\n\n' : '')
    const end = body.indexOf(marker,cursor)
    if (end < 0) return
    parts.push(body.slice(cursor,end))
    cursor = end + marker.length
  }
  return cursor === body.length ? parts.join('\n\n') : undefined
}

/** Read only after the user opens an individual, host-verified submission. No file-system fallback. */
export function submittedSourceOf(session: string, entries: readonly SessionEventLikeEntry[]) {
  return (row: ConversationMessage, link: AthenaResourceLinkValue): string | undefined => {
    if (!session || !submittedLink(session,row,link) || row.turnSeq === undefined) return
    let inTurn = false
    let material: { source: Material; text: string } | undefined
    for (const entry of entries) {
      if (entry.type !== 'event') continue
      const event = entry.event
      if (event.type === 'turn/start') {
        inTurn = event.seq === row.turnSeq
        material = undefined
      }
      if (!inTurn) continue
      if (event.type === 'turn/end') return
      if (event.type !== 'user/message') continue
      const { source, content } = event.data
      if (source.kind === 'user') {
        if (String(event.seq) !== row.id || !('rpcId' in source) || source.rpcId !== row.requestId || !material) return
        const section = sectionOf(material.source, material.text, link)
        return section && readable(section.ref,section.body,link)
      }
      const meta:unknown = source
      if (!meta || typeof meta !== 'object' || !('kind' in meta) || meta.kind !== 'plugin:athena-library') continue
      if (material || !('form' in meta) || meta.form !== 'message-references' ||
        !('requestId' in meta) || meta.requestId !== row.requestId || !('refs' in meta) ||
        content.length !== 1 || content[0]?.type !== 'text') return
      material = { source: meta as Material, text: content[0].text }
    }
  }
}
