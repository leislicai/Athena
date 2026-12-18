/** Result checks run on host-observed evidence. There is no automatic user acceptance. */
export type SlideManifest = Readonly<{ pages: number; hidden: number[]; first: string; second: string }>
export type Check = { ok: boolean; summary: string }

export function deckCheck(actual: SlideManifest, requested: {
  pages: number; lockFirst: boolean; original?: SlideManifest; onlyDeployed: boolean; separatePending?: boolean
}): Check {
  const issues: string[] = []
  if (actual.pages !== requested.pages) issues.push('要求 ' + requested.pages + ' 页，实际 ' + actual.pages + ' 页')
  if (actual.hidden.length) issues.push('第 ' + actual.hidden.join('、') + ' 页被隐藏')
  if (requested.lockFirst && (!requested.original || actual.first !== requested.original.first)) {
    issues.push(requested.original ? '第一页的对象或引用内容已改变' : '缺少唯一可核对的原稿，无法判断第一页是否保留')
  }
  if (requested.onlyDeployed && /待上线|未上线|待部署|尚未|拟上线|计划上线|测试通过/u.test(actual.second)) {
    issues.push('第二页仍有待上线或仅测试通过的内容')
  }
  if ((requested.onlyDeployed || requested.separatePending) && !actual.second.trim()) issues.push('第二页没有可读的状态说明')
  if (requested.separatePending && (!/已部署|已上线/u.test(actual.second) || !/待上线|待部署/u.test(actual.second))) {
    issues.push('第二页缺少已部署或待上线的分组标记')
  }
  if (issues.length) return { ok: false, summary: issues.join('。') + '。已保留草稿。' }
  return { ok: true, summary: '已回读 ' + actual.pages + ' 页，均未隐藏。'
    + (requested.lockFirst ? '第一页的对象与直接引用一致，视觉效果待核对。' : '')
    + (requested.onlyDeployed || requested.separatePending ? '分组和部署事实仍需对照验收依据，未确认上线。' : '') }
}

/** Unique sources and organizations, with live coverage taking priority over public documentation. */
export function researchCheck(expected: readonly string[], requiredLive: number, observations: readonly {
  organization: string; sourceId: string; kind: 'live' | 'public'; readable: boolean
}[]) {
  const entities = [...new Set(expected.map(name => name.trim()).filter(Boolean))]
  const live = new Set<string>(), docs = new Set<string>(), sources = new Set<string>()
  for (const row of observations) {
    if (!row.readable || !row.sourceId.trim() || sources.has(row.sourceId.trim()) || !entities.includes(row.organization)) continue
    sources.add(row.sourceId.trim())
    if (row.kind === 'live') live.add(row.organization)
    else if (row.kind === 'public') docs.add(row.organization)
  }
  const missing = entities.filter(name => !live.has(name) && !docs.has(name))
  const publicOnly = entities.filter(name => docs.has(name) && !live.has(name))
  const passed = Number.isInteger(requiredLive) && requiredLive > 0 && !missing.length && live.size >= requiredLive
  const summary = '已实际验证 ' + live.size + ' 家，另有 ' + publicOnly.length + ' 家只有公开资料'
    + (missing.length ? '，缺少' + missing.join('、') + '的证据' : '')
    + (passed ? '，可提交你验收。' : '，尚未满足本次要求。')
  return { tested: live.size, publicOnly, missing, passed, summary }
}
