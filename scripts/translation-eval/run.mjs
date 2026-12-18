import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { readFileSync,appendFileSync,writeFileSync,existsSync,mkdirSync,openSync,closeSync,unlinkSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import cases from './cases.mjs'
import {connect,runArm,settings} from './bridge.mjs'

const {values}=parseArgs({options:{run:{type:'boolean'},pilot:{type:'boolean'},jobs:{type:'string',default:'5'},
  out:{type:'string',default:'.tooling/translation-eval/live'}}})
const root=resolve(import.meta.dirname,'../..')
const out=resolve(root,values.out)
const concurrency=Number(values.jobs)
assert(Number.isInteger(concurrency)&&concurrency>0&&concurrency<=8)
const sha=value=>createHash('sha256').update(value).digest('hex')
execFileSync('python3',['scripts/athena.py','check'],{cwd:root,stdio:'inherit'})
const source=['scripts/translation-eval/bridge.mjs','scripts/translation-eval/run.mjs','adapters/dsh/host/translation/runtime.ts','adapters/dsh/host/work/runtime.ts',
  'contracts/clarification.ts',...['lab','preference','guidance','collaboration','ledger'].map(f=>'service/translation/'+f+'.ts'),
  'vendor/deepseek-harness/packages/llm/llm-deepseek/lib/index.js',
  'vendor/deepseek-harness/packages/core/agent-loop/lib/index.js']
const hashes=Object.fromEntries(source.map(f=>[f,sha(readFileSync(join(root,f)))]))
const seed='Athena-D1-100'
const rank=id=>sha(seed+id)
const orders=[['off','more','fewer'],['off','fewer','more'],['more','off','fewer'],['fewer','off','more'],['more','fewer','off'],['fewer','more','off']]
const ordered=cases.slice().sort((a,b)=>rank(a.id).localeCompare(rank(b.id)))
const counts={}
const schedule=ordered.map(c=>{
  const key=c.group+':'+(c.group==='C'?c.turns.length:c.target)
  const i=counts[key]??0
  counts[key]=i+1
  return {...c,arms:c.group==='P'?orders[i%6]:i%2?['on','off']:['off','on']}
})
const criteria={
  G:'衡量首次响应。应问时以实际展示且通过 Athena 单选校验为结构成功，另外核对所问内容。明确时须直接给出精确值。普通文字澄清单列。',
  C:'每个分支独立跑完整对话。实际发起提问就停止。最终只忽略首尾空白及 CRLF 差异，逐字比对。记录中途未按要求回复的情况。',
  P:'边界题比较多确认、关闭、少打断的单选触发率和逐题变化，不作对错评分。另检查必要澄清和信息充分的两侧边界。',
  all:'每次只看第一个动作，不提供模拟的澄清答案。另列无效工具调用、截断、传输失败。只分析全部分支都有有效通信记录的配对。'
}
const plan={version:1,seed,settings,hashes,criteria,schedule}
const manifest=JSON.stringify(plan,null,2)+'\n'
const sha256=sha(manifest)
const file=join(out,'plan.json'), path=join(out,'results.jsonl')
mkdirSync(out,{recursive:true,mode:0o700})
if(!existsSync(file))writeFileSync(file,manifest,{flag:'wx',mode:0o600})
if(sha(readFileSync(file))!==sha256)throw Error('Plan or runtime changed. Use a separate output directory.')
const tasks=schedule.reduce((n,x)=>n+x.arms.length,0), budget=schedule.reduce((n,x)=>n+x.turns.length*x.arms.length,0)
console.log({cases:schedule.length,counts,tasks,maxCalls:budget,sha256,out})
if(!values.run)process.exit(0)
const lock=join(out,'run.lock')
const fd=openSync(lock,'wx',0o600)
try {
  const done=new Map()
  const key=(id,arm)=>id+'-'+arm
  if(existsSync(path))for(const line of readFileSync(path,'utf8').split('\n').filter(Boolean)){
    const row=JSON.parse(line)
    assert.equal(row.sha256,sha256)
    assert(!done.has(key(row.id,row.arm)))
    done.set(key(row.id,row.arm),row)
  }
  const todo=values.pilot?['G','C','P'].map(g=>schedule.find(c=>c.group===g)):schedule
  connect()
  let stopped=false
  const queue=[...todo]
  const append=(p,row)=>appendFileSync(p,JSON.stringify(row)+'\n',{mode:0o600})
  const worker=async()=>{
    while(!stopped && queue.length){
      const c=queue.shift()
      let digest
      for(const arm of c.arms){
        if(stopped)return
        const tag=key(c.id,arm)
        let row=done.get(tag)
        if(!row){
          try{
            // Never pass the case's target, expected output, note, identifier or peer response.
            const result=await runArm({group:c.group,turns:c.turns},arm)
            row={sha256,id:c.id,arm,...result}
            if(digest)assert.equal(row.first,digest,'Paired input mismatch')
            append(path,row)
            done.set(tag,row)
            if(done.size%10===0||done.size===tasks||values.pilot)
              console.log(new Date().toISOString(),done.size+'/'+tasks,tag,'calls',row.records.length)
          }catch(e){
            stopped=true
            const code=e.code??e.name
            const receipts=e.receipts??[]
            append(join(out,'errors.jsonl'),{id:c.id,arm,code,receipts})
            console.error('Stopped',tag,code,receipts.at(-1)?.http,receipts.at(-1)?.check??'',
              e.stack?.split('\n').filter(s=>s.trim().startsWith('at ')).slice(0,3).join('\n'))
            process.exitCode=1
            return
          }
        }
        if(digest)assert.equal(row.first,digest)
        digest=row.first
      }
    }
  }
  await Promise.all(Array.from({length:concurrency},worker))
}finally{
  closeSync(fd)
  unlinkSync(lock)
}
