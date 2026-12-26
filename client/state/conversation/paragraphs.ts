/** Only honor an explicit positive request for prose, scoped to the current prompt. */
export function requestedParagraphs(prompt: string): number | undefined {
  if (!/短文|文章|作文|散文|故事|随笔|文稿|游记/u.test(prompt)) return
  const match = /(?:^|[，。！？；,;\s])(?:请|全文|正文|要求)?分(?:成|为)?\s*(10|[2-9两二三四五六七八九十])\s*(?:个)?(?:自然)?段(?=$|[，。！？；,;.!?\s])/u.exec(prompt)
  if (!match) return
  const count = match[1]!
  return Number(count) || '零一二三四五六七八九十'.indexOf(count.replace('两', '二'))
}

/** Reading aid for a single unformatted Chinese prose block. Only insert
 * visual breaks between complete sentences. Keep source text untouched. */
export function readingParagraphs(text: string, count: number): string[] | undefined {
  if (!Number.isInteger(count) || count < 2 || count > 10 || text.length < count * 40
    || !/^[\p{Script=Han}][\p{Script=Han}A-Za-z0-9 ，、。；：！？—…]+[。！？]$/u.test(text)) return
  const ends = [...text.matchAll(/[。！？]+/gu)].map(match => match.index + match[0].length)
  if (ends.length < count) return
  const parts: string[] = []
  let start = 0
  let i = 0
  for (let remaining = count; remaining > 1; remaining--) {
    const target = start + (text.length - start) / remaining
    while (i < ends.length - remaining && Math.abs(ends[i + 1]! - target) < Math.abs(ends[i]! - target)) i++
    const end = ends[i++]!
    parts.push(text.slice(start, end))
    start = end
  }
  parts.push(text.slice(start))
  return parts
}
