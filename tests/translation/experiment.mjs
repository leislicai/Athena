/** Controlled policy replay. No model or human outcome is inferred from these counts. */
import { decideClarification } from '../../service/translation/clarification.ts'
import assert from 'node:assert/strict'
const start = '帮我做个知识库的汇报，明天给领导讲。'
const samples = [
  ['T41', start, [], []],
  ['T42', start, [], ['会议议程：试点进展通报']],
  ['T43', start, ['我也不清楚，领导让我讲讲。'], []],
  ['T44', start, ['想申请再试一个部门。', '办公室，主要查差旅报销制度。'], []],
  ['T45', start, ['只讲进度，不用拍板，控制在两分钟。'], []],
  ['T46', start + '别问细节，先按你的判断写一版。', [], []],
]
const fixed = ['audience','time','purpose','length']
const rows = []
for (const [id, text, answers, materials] of samples) {
  const actions = []
  const questions = []
  let previous
  for (const turn of [text, ...answers]) {
    const d = decideClarification({ text: turn, previous, materials })
    actions.push(d.action)
    if (d.action !== 'ask') break
    questions.push(d.topic)
    previous = d.state
  }
  rows.push({ id, direct: [], fixed, adaptive: questions, actions })
}
assert.deepEqual(rows.map(row => row.adaptive.length), [1,0,1,2,1,0])
assert.equal(rows.filter(row => row.actions.at(-1) === 'draft').length, 5)
console.log(JSON.stringify({ scope: 'policy_only', metric: 'requested_fields', rows, humanOutcome: null }, null, 2))
