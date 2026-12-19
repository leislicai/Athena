import type { AthenaResourceRef } from './types.ts'

type Citation = Omit<AthenaResourceRef, 'fileId' | 'versionId' | 'purpose'>

/** An extraction alone pins a parser version. It does not imply a partial selection. */
export function isPassage(source: Citation): boolean {
  return source.excerpt !== undefined || source.blockIds !== undefined || source.location !== undefined
}

/** Copy just the scope if a new use supplies its own purpose and display labels. */
export function citationFields(source: Citation): Citation {
  const {excerpt,sourceExtractionId,blockIds,location,excerptSha256} = source
  return {
    ...(excerpt === undefined ? {} : {excerpt}),
    ...(sourceExtractionId === undefined ? {} : {sourceExtractionId}),
    ...(blockIds === undefined ? {} : {blockIds:[...blockIds]}),
    ...(location === undefined ? {} : {location}),
    ...(excerptSha256 === undefined ? {} : {excerptSha256}),
  }
}

/** Keep a citation intact while dropping display fields and previous relationship identifiers. */
export function resourceRef(source: AthenaResourceRef): AthenaResourceRef {
  const {fileId,versionId,purpose} = source
  return {fileId, versionId, purpose, ...citationFields(source)}
}
