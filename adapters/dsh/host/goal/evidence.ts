// Optional tool fields. Business validation and fallback live in service/goal/analysis.
const text = { type: 'string', required: true } as const
const strings = { type: 'array', items: { type: 'string' } } as const

export const goalEvidence = {
  concerns: {
    type: 'array', description: 'Evidence-backed unresolved risks and dependencies only, most urgent first.',
    items: { type: 'object', additionalProperties: false, properties: {
      title: text, detail: text, state: { ...text, enum: ['risk', 'dependency', 'overdue'] },
    } },
  },
  view: {
    type: 'object', additionalProperties: false,
    description: 'At most one evidence view. Omit if unsupported. Supply only fields for the selected kind.',
    properties: {
      kind: { ...text, enum: ['checklist', 'stages', 'comparison', 'trend'] },
      items: { type: 'array', description: 'Checklist conditions with known status.', items: {
        type: 'object', additionalProperties: false, properties: {
          label: text, state: { ...text, enum: ['met', 'missing', 'unknown'] },
        },
      } },
      stages: { ...strings, description: 'Two to eight distinct ordered stages.' },
      current: { type: 'string', description: 'Exact label of the current stage.' },
      columns: { ...strings, description: 'One to five common dimensions, excluding the object name.' },
      rows: { type: 'array', description: 'At least two objects with one cell per column.', items: {
        type: 'object', additionalProperties: false, properties: { name: text, cells: { ...strings, required: true } },
      } },
      metric: { type: 'string', description: 'Single measured indicator.' },
      unit: { type: 'string', description: 'Common measurement unit.' },
      points: { type: 'array', description: 'At least two measurements on different dates.', items: {
        type: 'object', additionalProperties: false, properties: {
          date: { ...text, description: 'YYYY-MM-DD' }, value: { type: 'number', required: true },
        },
      } },
    },
  },
} as const
