import { isUtf8 } from 'node:buffer'

const LF = 10
const CR = 13

/** The caller verifies the whole blob. LF is a single byte in UTF-8 and cannot split a code point. */
export function textPage(bytes: Uint8Array, offset: number, limit: number) {
  if (!isUtf8(bytes)) throw new TypeError('athena-library: source file is not valid UTF-8')
  let start = 0
  for (let skipped = 1; skipped < offset; skipped++) {
    const end = bytes.indexOf(LF, start)
    if (end === -1) return { text: '', lines: 0, eof: true }
    start = end + 1
  }

  // A final LF creates another (empty) line. Only reaching the end without one means EOF.
  let lines = 1
  let end = bytes.indexOf(LF, start)
  while (end !== -1 && lines < limit) {
    end = bytes.indexOf(LF, end + 1)
    lines++
  }
  const eof = end === -1
  if (eof) end = bytes.length
  else if (bytes[end - 1] === CR) end--

  // Only a BOM at the very start of the file is a signature. Preserve U+FEFF on later lines.
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: start > 0 })
  const text = decoder.decode(bytes.subarray(start, end)).replace(/\r\n/g, '\n')
  return { text, lines, eof }
}
