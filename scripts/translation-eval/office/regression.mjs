// One reproducible, local-only entry point. Never forward caller options to
// the trial scripts: some support a separate, opt-in paid mode.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join,resolve } from 'node:path'

if(process.argv.length!==2)throw new Error('Offline regression takes no arguments.')
const dir=import.meta.dirname
const cwd=resolve(dir,'../../..')
const exec=(program,args)=>execFileSync(program,args,{cwd,encoding:'utf8',maxBuffer:8*1024*1024,
  stdio:['ignore','pipe','inherit']}).trim()
const node=(script,...args)=>exec(process.execPath,[join(dir,script+'.mjs'),...args])
const json=(script,...args)=>JSON.parse(node(script,...args))
const count=(text,pattern)=>{
  const value=Number(pattern.exec(text)?.[1])
  assert(Number.isSafeInteger(value) && value>0,'Missing result count for '+pattern)
  return value
}

console.error(exec('python3',['scripts/athena.py','check']))
for(const version of ['v7','before-recovery','before-choices','before-chat-only'])
  console.error(exec('python3',['scripts/translation-eval/loop-v7/freeze.py',version]))
const groups={}
const record=(name,sessions)=>{
  assert(Number.isSafeInteger(sessions) && sessions>0)
  groups[name]=sessions
  console.error(name,sessions)
}
for(const group of ['development','holdout']){
  const primary=['--arms','native,v7,current','--group',group]
  for(const [part,args] of [
    ['full',primary],['core',[...primary,'--core']],
    ['compose',['--arms','current,compose','--group',group]],
    ['cited',['--arms','current,cited','--group',group]],
  ])record(group+'/'+part,count(node('run',...args),/verified (\d+) sessions/))
  record(group+'/continuation',json('run',...primary,'--continuation').sessions)
}
for(const script of ['history','choices','retry','metrics'])record(script,json(script).length)
for(const script of ['pairs','sources','chat-only'])record(script,json(script).sessions)
record('styles',count(node('styles'),/Offline (\d+) first requests/))
record('defer',count(node('defer'),/Offline (\d+) continuations/))
record('language',count(node('defer','--language'),/Offline (\d+) continuations/))

// These are display checks and grading tests, not extra conversations.
const {drafts,other,negative,swaps}=json('passages')
const tap=exec(process.execPath,['--test','--test-reporter=tap',join(dir,'score.test.mjs')])
const scoring=count(tap,/^# tests (\d+)$/m)
assert.equal(count(tap,/^# pass (\d+)$/m),scoring)
const sessions=Object.values(groups).reduce((sum,n)=>sum+n,0)
console.log(JSON.stringify({sessions,groups,scoring,passages:{drafts,other,negative,swaps}},null,2))
