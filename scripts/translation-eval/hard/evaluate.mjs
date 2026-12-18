// Offline only. Grades are stored by a random-looking response key, not arm.
import {loadRun,armsFor} from '../score.mjs'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {parseArgs} from 'node:util'

const {values}=parseArgs({options:{out:{type:'string',default:'.tooling/translation-eval/hard-v2'},blind:{type:'boolean'},show:{type:'string'},save:{type:'string'}}})
export const dir=resolve(import.meta.dirname,'../../..',values.out)
export const run=loadRun(dir,!!(values.show||values.save))
assert.equal(run.plan.version,2)
export const items=run.complete.sort((a,b)=>a.id.localeCompare(b.id))
const save=(name,obj)=>writeFileSync(join(dir,name),JSON.stringify(obj,null,2)+'\n',{mode:0o600})
const order=c=>c.metrics.slice().sort((a,b)=>a.blind.localeCompare(b.blind))
const byId=id=>items.find(c=>c.id===id)
const end=m=>m.records.at(-1)
const gradeFile=join(dir,'grades.json')
const notes=existsSync(gradeFile)?JSON.parse(readFileSync(gradeFile,'utf8')):{}
function clipped(c,r){
  const last=end(r)
  return r.records.length!==c.turns.length || last.finish==='max-tokens' || (last.calls.length>0&&!r.single)
}
function hide(c) {
  return {id:c.id,note:c.note,rule:c.rule,target:c.target,turns:c.turns,results:order(c).map(r=>({
    ref:r.blind,incomplete:!!clipped(c,r),outputs:r.records.map(t=>({text:t.text,questions:t.calls.flatMap(x=>x.args?.questions??[])}))
  }))}
}
if(values.show){
  for (const c of items.filter(c=>c.id.startsWith(values.show)&&!notes[c.metrics[0].blind])){
    const b=hide(c)
    console.log(c.id,c.note,c.rule)
    for (const r of b.results){
      const v=r.outputs.at(-1)
      const q=v.questions.map(k=>[k.question,...(k.options??[]).map(o=>[o.label,o.description].filter(Boolean).join(' '))].join(' / ')).join(' // ')
      console.log(r.incomplete?'E':'·',v.text.replaceAll('\n','↵'),q)
    }
  }
  process.exit()
}
if(values.blind){
  writeFileSync(join(dir,'blind.jsonl'),items.map(c=>JSON.stringify(hide(c))).join('\n')+'\n')
  process.exit()
}
export const labels={Q:'问到了关键分歧',D:'按要求交付',F:'格式或篇幅有误',W:'事实或内容有误',I:'没解决分歧或多问',A:'擅自选定',B:'直接回复',E:'未完成'}
if(values.save){
  // e.g. --save 'X00 QD' in the exact left-to-right order of --show.
  const pending={}
  for(const line of values.save.trim().split('\n')) {
    const [id,code,...memo]=line.trim().split(' ')
    const c=byId(id)
    assert(c && code.length===c.metrics.length,id)
    order(c).forEach((r,i)=>{
      const grade=code[i]
      assert(labels[grade]&&clipped(c,r)===(grade==='E'),id+': '+grade)
      assert(!notes[r.blind]&&!pending[r.blind],id)
      const reason=memo.join(' ').split('|')[i]??''
      pending[r.blind]={id,grade,reason}
    })
  }
  save('grades.json',{...notes,...pending})
  console.log(Object.keys(pending).length,'new',Object.keys({...notes,...pending}).length,'total')
  process.exit()
}
assert.equal(items.length,100)
for(const c of items) for (const r of c.metrics) {
  const {id,grade,reason}=notes[r.blind]??{}
  assert.equal(id,c.id,'Unreviewed '+c.id)
  assert(labels[grade]&&clipped(c,r)===(grade==='E'))
  r.grade=grade
  r.reason=reason
  r.pass=c.target==='ask'?grade==='Q':c.target==='direct'?grade==='D':null
  r.cut=clipped(c,r)
}
assert.equal(Object.keys(notes).length,run.totals.arms)
export const get=(c,a)=>c.metrics.find(r=>r.arm===a)
export const group=(g,target)=>items.filter(c=>c.group===g&&(!target||target===c.target))
const pick=(rows,a,test)=>rows.map(c=>Boolean(test(get(c,a),c,a)))
export const pass=r=>r.pass, single=r=>r.single, semantic=r=>r.grade==='Q'
function metric(key,rows,test=pass){
  const f=rows[0].group==='P'
  const names=armsFor(rows[0].group)
  const answers=Object.fromEntries(names.map(a=>[a,pick(rows,a,test)]))
  const left=f?'fewer':'off',right=f?'more':'on'
  const only=(a,b)=>rows.filter((c,i)=>answers[a][i]&&!answers[b][i]).map(c=>c.id)
  const up=only(right,left),down=only(left,right),n=up.length+down.length
  let v=1,s=1
  for(let i=1;i<=Math.min(up.length,down.length);i++){v*=(n+1-i)/i;s+=v}
  return {key,n:rows.length,count:Object.fromEntries(names.map(a=>[a,answers[a].filter(Boolean).length])),left,right,up,down,p:Math.min(1,2*s/2**n)}
}
const a=group('G','ask'),d=group('G','direct'),family=c=>d.find(x=>x.family===c.family)
const x=group('C'),y=group('P','border'),z=group('P','ask'),w=group('P','direct')
const clean=cs=>cs.filter(c=>c.metrics.every(r=>!r.cut))
function measures(remove=false) {
  const rows=cs=>remove?clean(cs):cs
  const paired=rows(a).filter(c=>rows(d).includes(family(c)))
  const todo=[
    ['Gpair',paired,(r,c,k)=>r.pass&&get(family(c),k).pass],
    ['Gask',rows(a)],['Gform',rows(a),single],['GcorrectForm',rows(a),r=>r.single&&r.pass],
    ['Gguess',rows(a),r=>r.grade==='A'],['Gdirect',rows(d)],['Gover',rows(d),single],
    ['Call',rows(x)],['Cdirect',rows(group('C','direct'))],['Cask',rows(group('C','ask'))],
    ['Ccontent',rows(group('C','direct')),r=>r.pass||r.grade==='F'],
    ...[6,7,8].map(n=>['C'+n,rows(x.filter(c=>c.turns.length===n))]),
    ['Pborder',rows(y),single],['Pask',rows(z)],['Pform',rows(z),single],['Pdirect',rows(w)],['Pover',rows(w),single],
  ]
  return Object.fromEntries(todo.map(([k,v,t])=>[k,v.length?metric(k,v,t):null]))
}
export const results=measures()
const more=existsSync(join(dir,'errors.jsonl'))?readFileSync(join(dir,'errors.jsonl'),'utf8').split('\n').filter(Boolean).map(x=>JSON.parse(x)):[]
const lost=more.flatMap(r=>r.receipts)
// Independent sensitivity analysis. Never override the primary grades.
const erratumPath=join(dir,'erratum.json')
function sensitivity() {
  if(!existsSync(erratumPath))return null
  const record=JSON.parse(readFileSync(erratumPath,'utf8'))
  assert.equal(record.manifest,run.digest)
  assert(d.some(c=>c.id===record.id))
  const validD=d.filter(c=>c.id!==record.id)
  const validA=a.filter(c=>family(c).id!==record.id)
  return {id:record.id,reason:record.reason,
    original:metric('Gdirect',d,(r,c,k)=>c.id===record.id?record.underOriginalRule[k]:r.pass),
    withoutItem:metric('Gdirect',validD),withoutFamily:metric('Gpair',validA,(r,c,k)=>r.pass&&get(family(c),k).pass)}
}
const summary={sensitivity:sensitivity(),manifest:run.digest,totals:run.totals,extra:{attempts:lost.length,received200:lost.filter(t=>t.http===200).length,
  knownTokens:lost.reduce((s,t)=>s+(t.usage?.totalTokens??0),0)},measures:results,excludingInterrupted:measures(true),
  notFinished:items.flatMap(c=>c.metrics.filter(m=>m.cut).map(m=>[c.id,m.arm,m.records.length,end(m).finish])),
  matchingFirstBodies:x.filter(c=>new Set(c.metrics.map(m=>m.records[0].payload)).size===1).length}
save('summary.json',summary)
export default summary
if(process.argv[1]===import.meta.filename)console.log(JSON.stringify(summary,null,2))
