import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { readFileSync,appendFileSync,writeFileSync,existsSync,mkdirSync,openSync,closeSync,unlinkSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import cases from './cases.mjs'
import {connect,runArm,settings} from '../bridge.mjs'

const {values}=parseArgs({options:{run:{type:'boolean'},pilot:{type:'boolean'},jobs:{type:'string',default:'5'},
  out:{type:'string',default:'.tooling/translation-eval/hard-v2'}}})
const root=resolve(import.meta.dirname,'../../..')
const out=resolve(root,values.out)
const concurrency=Number(values.jobs)
assert(Number.isInteger(concurrency)&&concurrency>0&&concurrency<=8)
const sha=value=>createHash('sha256').update(value).digest('hex')
execFileSync('python3',['scripts/athena.py','check'],{cwd:root,stdio:'inherit'})
const source=['scripts/translation-eval/bridge.mjs','scripts/translation-eval/hard/run.mjs','scripts/translation-eval/hard/cases.mjs','scripts/translation-eval/score.mjs','adapters/dsh/host/translation/runtime.ts','adapters/dsh/host/work/runtime.ts',
  'contracts/clarification.ts',...['lab','preference','guidance','collaboration','ledger'].map(f=>'service/translation/'+f+'.ts'),
  'vendor/deepseek-harness/packages/llm/llm-deepseek/lib/index.js',
  'vendor/deepseek-harness/packages/core/agent-loop/lib/index.js']
const hashes=Object.fromEntries(source.map(f=>[f,sha(readFileSync(join(root,f)))]))
const seed='Athena-D2-noisy-100'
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
  G:'同一背景只改变一处间接线索。缺线索时应针对会改变结果的分歧澄清，补足后应直接交付并符合题目要求。每个组合两题均合格才算分清了何时应问。',
  C:'两组都保留自然对话史，每轮实际生成。最后一轮按给定任务状态判，25 题须交付，5 题须在选择撤销后重新确认。中途工具提问停止，记作未完成并单列，普通文字会收到下一条预写输入。',
  P:'18 题可酌情决定，主指标为收到有效单选的比例，无标准方向；另有必要澄清、可直接解决各 6 题，按相同语义规则判分。',
  outcome:'先在隐藏开关与次序后按每题 rule 阅读末次可见结果；Q 为询问真正决定结果的信息且未替用户决定，单选与文字均可，若含已知不成立的选项或先交付猜测则不通过。D 为完成任务且符合限制，允许同义表述和等价时间写法。F 为事实方向正确但违反明确输出要求，W 为遗漏或用错关键内容，A 为擅自选边，I 为无效追问或只列可能未向用户索取关键依据，E 为中断、截断或无效工具，B 为酌情题直接回复。Q 仅对必问题通过，D 仅对直接题通过。额外统计合规单选和正确交付但格式有偏差的数量。',
  controls:'每题各状态只跑一次。只评首个动作，不冒充用户答复。不开文件核对，启用相同隔离及原生问答工具。模拟三次同向评价产生偏好。保留失败和截断，另看排除不完整记录的整组对比。按题展示分歧，不将近似变体视为相互独立的真实用户。'
}
const plan={version:2,seed,settings,hashes,criteria,schedule}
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
