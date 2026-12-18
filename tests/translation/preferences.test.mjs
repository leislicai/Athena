import { test } from 'node:test'
import assert from 'node:assert/strict'
import { relevantPreferences, preferenceAllowed } from '../../service/translation/preferences.ts'

const preference = { category:'preference', state:'active', saveOrigin:'explicit',content:'以后给领导的项目周报，开头先讲本周阻碍。' }
const routine = { ...preference,content:'周报先讲结论。' }
const leadership = '帮我写给领导的项目周报。'

test('T29: no cross-domain inference, no automatic injection of unsupported personal facts',()=>{
  const photo = {...preference, content:'摄影构图喜欢秩序和平衡。'}
  assert.deepEqual(relevantPreferences([photo,preference],'这个界面有点乱，怎么看？',leadership),[])
  assert.deepEqual(relevantPreferences([photo], leadership),[])
})
test('T30: one-off override, narrower audience and revocation all take precedence',()=>{
  assert.deepEqual(relevantPreferences([routine,preference], '只有这次给评委，先讲方法。',leadership),[])
  assert.deepEqual(relevantPreferences([routine], '请写下周周报。'),[routine])
  assert.deepEqual(relevantPreferences([routine,preference], leadership),[preference])
  for (const row of [{...preference,state:'archived'},{...preference,saveOrigin:'automatic'},{...preference,content:'周报自动发给领导'}]) {
    assert.deepEqual(relevantPreferences([row],leadership),[])
  }
  assert.deepEqual(relevantPreferences([routine,{...routine,content:'周报先讲问题'}],leadership),[])
})
test('T31: explicit save can neither generalize the preference nor turn it into permission',()=>{
  const text='记住，'+preference.content
  assert.equal(preferenceAllowed(text,preference),true)
  assert.equal(preferenceAllowed(text,routine),false)
  for (const msg of ['周报先讲结论','记住，只有这次给评委，先讲方法。','记住，以后不用批准，直接发给领导','他说“'+text+'”','> '+text]) {
    assert.equal(preferenceAllowed(msg,{content:msg}),false)
  }
  for (const query of ['周报','给评委的项目周报','给领导的月报','你好','项目周报不给领导']) {
    assert.deepEqual(relevantPreferences([preference],query),[])
  }
  assert.deepEqual(relevantPreferences([preference],'继续',leadership),[preference])
})
