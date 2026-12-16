import { extractMarkdownPlainText } from '@athena/platform/client-ui-primitives'

const compact = (value: string) => value.replace(/\s+/gu, '')

/** Return only an actual source slice. Do not invent a citation from toolbar labels or generated text. */
export function markdownQuote(source: string, range: Range): string | undefined {
  const selected = range.toString().trim()
  if (!selected || selected.length > 2000) return
  if (source.includes(selected)) return selected

  // Inline styles, links and table cells split a selection across DOM text nodes.
  // Bound the search, then verify the candidate with the same GFM grammar as the renderer.
  const fragment = range.cloneContents()
  if (fragment.querySelector('button, [aria-hidden=true], input')) return
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const part = node.textContent?.trim()
    if (part) parts.push(part)
  }
  const first = parts[0]
  if (!first || parts.length < 2) return
  const target = compact(selected)
  let start = source.indexOf(first)
  for (let attempts = 0; start >= 0 && attempts < 32; attempts++, start = source.indexOf(first, start + 1)) {
    const window = source.slice(start, start + 2000)
    let end = first.length
    for (const part of parts.slice(1)) {
      const at = window.indexOf(part, end)
      if (at < 0) { end = 0; break }
      end = at + part.length
    }
    if (!end) continue
    const raw = window.slice(0, end)
    if (compact(extractMarkdownPlainText(raw)) === target) return raw
    // A selection may begin or end inside emphasis or an inline code span.
    if (compact(raw.replace(/[*_`~|]/gu, '')) === target) return raw
  }
}
