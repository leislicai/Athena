import type { AthenaGoalAnalysisInput, AthenaGoalAnalysisView, AthenaGoalConcern } from '../../contracts/types.ts'

export const goalEvidenceInstructions = [
  'summary 第一句先写核心判断，不重复目标标题。没有依据时保留文字分析，不要填充示例数据。',
  '可选 concerns 只记录有资料依据、影响目标的风险或外部依赖，detail 写清影响及已知的相关人与时间。仅在有明确过期证据时用 overdue。',
  '可选 view 只提交一种有依据的结构。独立条件用 checklist，顺序和当前阶段明确用 stages，同维度的多个对象用 comparison，同一指标同一单位的时间序列用 trend。不要估算进度或编造数值。',
]

const label = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= 160
function labels(list: unknown, min: number, max: number): list is string[] {
  return Array.isArray(list) && list.length >= min && list.length <= max &&
    list.every(label) && new Set(list.map(s => s.trim())).size === list.length
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const value = new Date(date)
  return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === date
}

// Treat the optional structure as untrusted on both tool submission and historical reads.
function validView(view?: AthenaGoalAnalysisView): AthenaGoalAnalysisView | undefined {
  switch (view?.kind) {
    case 'checklist':
      if (Array.isArray(view.items) && labels(view.items.map(x => x?.label), 1, 12) &&
        view.items.every(x => ['met', 'missing', 'unknown'].includes(x.state))) return view
      break
    case 'stages':
      if (labels(view.stages, 2, 8) && view.stages.includes(view.current)) return view
      break
    case 'comparison':
      if (labels(view.columns, 1, 5) && Array.isArray(view.rows) && labels(view.rows.map(x => x?.name), 2, 12) &&
        view.rows.every(row => Array.isArray(row.cells) && row.cells.length === view.columns.length && row.cells.every(label))) return view
      break
    case 'trend': {
      if (!label(view.metric) || !label(view.unit) || !Array.isArray(view.points) || view.points.length < 2 || view.points.length > 60) break
      if (!view.points.every(p => label(p?.date) && validDate(p.date) && Number.isFinite(p.value) && Math.abs(p.value) <= Number.MAX_SAFE_INTEGER)) break
      const points = [...view.points].sort((a, b) => a.date.localeCompare(b.date))
      if (new Set(points.map(p => p.date)).size === points.length) return { ...view, points }
    }
  }
  return undefined
}

function validConcern(x: AthenaGoalConcern): boolean {
  return label(x?.title) && typeof x.detail === 'string' && !!x.detail.trim() && x.detail.length <= 500 &&
    ['risk', 'dependency', 'overdue'].includes(x.state)
}

export function normalizeAnalysis<T extends AthenaGoalAnalysisInput>(input: T) {
  const { view, concerns, ...text } = input
  const checked = validView(view)
  const risks = Array.isArray(concerns) ? concerns.filter(validConcern).slice(0, 8) : []
  return { ...text, ...(checked ? { view: checked } : {}), ...(risks.length ? { concerns: risks } : {}) }
}
