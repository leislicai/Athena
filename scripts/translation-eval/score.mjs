import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'

const hash=data=>createHash('sha256').update(data).digest('hex')
const norm=text=>text.replaceAll('\r\n','\n').trim()
const sum=a=>a.reduce((s,x)=>s+x,0)
export const armsFor=g=>g==='P'?['off','more','fewer']:['off','on']

// The paired exact test conditions on discordant cases. Descriptive here because
// the cases are intentionally composed, not sampled from a user population.
function paired(a,b,field) {
  assert.equal(a.length,b.length)
  const pairs=a.map((x,i)=>{assert.equal(x.id,b[i].id);return [x[field],b[i][field]]})
  const up=pairs.filter(([x,y])=>!x&&y).length
  const down=pairs.filter(([x,y])=>x&&!y).length
  let choose=1, tail=1
  for(let i=1;i<=Math.min(up,down);i++){choose*= (up+down+1-i)/i; tail+=choose}
  return {up,down,both:pairs.filter(([x,y])=>x&&y).length,neither:pairs.filter(([x,y])=>!x&&!y).length,
    twoSided:Math.min(1,2*tail/2**(up+down))}
}

export function loadRun(dir,partial=false){
  const read=name=>readFileSync(join(dir,name),'utf8')
  const raw=read('plan.json')
  const digest=hash(raw), plan=JSON.parse(raw)
  const rows=read('results.jsonl').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s))
  const map=new Map(rows.map(r=>[r.id+'-'+r.arm,r]))
  assert.equal(map.size,rows.length)
  const complete=[]
  for(const c of plan.schedule){
    const arms=armsFor(c.group)
    assert.deepEqual([...c.arms].sort(),[...arms].sort())
    const peers=arms.map(a=>map.get(c.id+'-'+a))
    if(partial && peers.some(x=>!x))continue
    assert(peers.every(Boolean),'Missing data for '+c.id)
    assert.equal(new Set(peers.map(x=>x.first)).size,1,'Input mismatch '+c.id)
    const metrics=peers.map(r=>{
      assert.equal(r.sha256,digest)
      const {records,arm,flags}=r
      assert.deepEqual(flags,{guide:c.group!=='G'||arm==='on',continuity:c.group==='C'&&arm==='on',
        personalize:c.group==='P'&&arm!=='off',audit:false})
      assert(records.length>0&&records.length<=c.turns.length)
      records.forEach((t,i)=>{
        assert(t.http===200&&t.payload&&t.finish&&t.usage?.totalTokens>0)
        assert(t.guide===flags.guide&&t.style===(flags.personalize?arm:null)&&t.brief===(flags.continuity&&i>0))
      })
      const last=records.at(-1)
      const match=last.finish==='stop' && records.length===c.turns.length && !last.calls.length
        && c.expected!==null && norm(last.text)===norm(c.expected)
      const single=last.finish==='tool-calls' && last.presented && last.single && last.calls.length===1
      const blind=hash(JSON.stringify([digest,c.id,last.payload,last.started])).slice(0,9)
      const pass=c.target==='ask'?single:c.target==='border'?null:match
      return {...r,blind,group:c.group,target:c.target,pass,match,single,
        tokens:sum(records.map(t=>t.usage.totalTokens)),ms:sum(records.map(t=>t.ms))}
    })
    complete.push({...c,metrics})
  }
  if(!partial)assert.equal(sum(complete.map(c=>c.arms.length)),rows.length)
  const cells=complete.flatMap(c=>c.metrics)
  assert.equal(new Set(cells.map(r=>r.blind)).size,cells.length)
  const sections=[]
  for(const [g,target] of [['G','ask'],['G','direct'],['C','exact'],['P','border'],['P','ask'],['P','direct']]){
    const field=target==='border'?'single':'pass'
    const groups=armsFor(g).map(arm=>cells.filter(r=>r.group===g&&r.target===target&&r.arm===arm))
    const count=groups.map(arr=>arr.filter(x=>x[field]).length)
    const [off,on,fewer]=groups
    sections.push({group:g,target,n:off.length,count,paired:paired(fewer??off,on,field)})
  }
  const calls=cells.flatMap(r=>r.records)
  const usage=Object.fromEntries(['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','totalTokens']
    .map(k=>[k,sum(calls.map(t=>t.usage[k]??0))]))
  const time=calls.map(t=>t.ms).sort((a,b)=>a-b)
  const totals={cases:complete.length,arms:cells.length,calls:calls.length,usage,
    medianMs:Math.round((time[Math.floor((time.length-1)/2)]+time[Math.floor(time.length/2)])/2),p90Ms:time[Math.ceil(time.length*.9)-1],
    truncated:calls.filter(t=>t.finish==='max-tokens').length,
    malformed:cells.filter(r=>r.records.at(-1).calls.length&&!r.single).length,
    errors:existsSync(join(dir,'errors.jsonl'))?read('errors.jsonl').trim().split('\n').filter(Boolean).length:0}
  return {plan,digest,complete,sections,totals}
}

export function masked(run) {
  return run.complete.flatMap(c=>c.metrics.map(r=>{
    const t=r.records.at(-1)
    return {ref:r.blind,id:c.id,turns:c.turns.slice(0,r.records.length),text:t.text,tools:t.calls}
  })).sort((a,b)=>a.ref.localeCompare(b.ref))
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  const {values}=parseArgs({options:{out:{type:'string',default:'.tooling/translation-eval/live'},partial:{type:'boolean'}}})
  const dir=resolve(import.meta.dirname,'../..',values.out)
  const run=loadRun(dir,values.partial)
  const summary={digest:run.digest,sections:run.sections,totals:run.totals}
  console.log(JSON.stringify(summary,null,2))
  if(!values.partial){
    writeFileSync(join(dir,'blind.jsonl'),masked(run).map(r=>JSON.stringify(r)).join('\n')+'\n')
    writeFileSync(join(dir,'summary.json'),JSON.stringify(summary,null,2)+'\n')
  }
}
