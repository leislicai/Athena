import { test } from 'vitest'
import assert from 'node:assert/strict'
import { assignments } from '../../service/delegation/assignments.ts'

test('accepts only bounded, distinct parts of this request and exact selected excerpts', () => {
  const user = '甲段和乙段'
  const a = {role:'facts',focus:'甲段'} as const
  const b = {role:'facts',focus:'乙段',excerpt:'已选文字'} as const
  const material = ['无关开头，已选文字，附录']
  for (const tasks of [[],[a],[a,a],[a,{...a,focus:'段'} , b, {role:'risks'}],
    [a,{role:'__proto__'}],[a,{role:'review',focus:''}],[a,{role:'risks',focus:'改写'}],
    [a,{...b,excerpt:'不可见'}],[a,{...b,excerpt:'已选附录'}]]) {
    assert.equal(assignments(tasks as Parameters<typeof assignments>[0],user,material),undefined)
  }
  assert.equal(assignments([a,b],user,[]),undefined)
  const valid = assignments([a,b,{role:'actions'}],user,material)
  assert.ok(valid)
  assert.equal(valid.length,3)
  assert.doesNotMatch(valid[0]!.prompt,/乙段|已选文字/)
  assert.match(valid[1]!.prompt,/已选文字/)
  assert.doesNotMatch(valid[1]!.prompt,/甲段|无关开头|附录/)
  assert.match(valid[2]!.prompt,/甲段和乙段/)
  const limit = '文'.repeat(6000)
  const pair = [{role:'facts'},{role:'actions'}] as const
  assert.equal(assignments(pair,limit,[])?.length,2)
  assert.equal(assignments(pair,limit+'字',[]),undefined)
  assert.equal(assignments([a,{role:'draft',excerpt:'1'}],user+limit,['1']),undefined)
})
