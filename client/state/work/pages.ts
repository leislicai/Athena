import type { AthenaTaskQueryRequest, AthenaTaskQueryValue, AthenaTaskSummary } from '@athena/contracts'

type Page = { rows: readonly AthenaTaskSummary[]; cursor: string | undefined }

/** Keep an expanded list intact until every replacement page is valid. A retry starts at the last committed position. */
export async function readTaskPages(
  request: AthenaTaskQueryRequest,
  read: (request: AthenaTaskQueryRequest) => Promise<AthenaTaskQueryValue | null>,
  previous: Page,
  positions: ReadonlySet<string>,
  append: boolean,
  current: () => boolean,
) {
  const rows = new Map((append ? previous.rows : []).map(row => [row.taskId, row]))
  const visited = new Set(append ? positions : [])
  let cursor = append ? previous.cursor : undefined
  do {
    const before = rows.size
    if (cursor !== undefined) visited.add(cursor)
    const result = await read({ ...request, ...(cursor === undefined ? {} : { cursor }) })
    if (!current() || !result) return null
    for (const row of result.items) {
      if (request.scope === 'goal' && row.goalId !== request.goalId) return null
      rows.set(row.taskId, row)
    }
    cursor = result.nextCursor
    if (cursor !== undefined && (!cursor || visited.has(cursor) || rows.size === before)) return null
  } while (!append && cursor !== undefined && rows.size < previous.rows.length)
  return { rows: [...rows.values()], cursor, visited }
}
