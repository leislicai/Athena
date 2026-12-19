import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { LibraryStore } from '../../service/library/store.ts'
import { exportSchedule } from '../../service/library/schedule-export.ts'
import { slideManifest } from '../../service/library/slide-manifest.ts'
import { WorkStore } from '../../service/work/store.ts'
import { fingerprint } from '../../service/translation/collaboration.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { installWorkTools } from '../../adapters/dsh/host/work/tools.ts'
import type { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'

// Build tiny OOXML packages with library slide order different from the file order, using only stdlib.
function deck(root: string, count: number, hidden = false) {
  const path = join(root, 'test' + count + (hidden ? '隐藏页' : '') + '.pptx')
  execFileSync('python3', ['-c', [
    'import sys,zipfile', 'f=zipfile.ZipFile(sys.argv[1],"w")',
    'nums=list(range(1,int(sys.argv[2])+1))', 'nums[:2]=[2,1]',
    'f.writestr("ppt/presentation.xml", \'<presentation xmlns="p" xmlns:r="r"><sldIdLst>\'+"".join(f\'<sldId r:id="s{i}"/>\' for i in nums)+"</sldIdLst></presentation>")',
    'f.writestr("ppt/_rels/presentation.xml.rels","<Relationships>"+"".join(f\'<Relationship Id="s{i}" Target="slides/slide{i}.xml"/>\' for i in nums)+"</Relationships>")',
    'for i in nums:',
    '  show=0 if i==1 and sys.argv[3]=="true" else 1',
    '  f.writestr(f"ppt/slides/slide{i}.xml",f\'<sld xmlns="p" show="{show}"><t>内容{i}</t></sld>\')',
    'f.close()',
  ].join('\n'), path, String(count), String(hidden)])
  return path
}

async function setup(explicitRequirements=true, mode:'smart'|'native'|'custom'='custom', enhanced=true) {
  const root = mkdtempSync(join(tmpdir(), 'athena-audit-'))
  const db = await openWorkDatabase(':memory:')
  onTestFinished(() => { db.close(); rmSync(root, { recursive:true, force:true }) })
  const store = new WorkStore(db)
  const library = new LibraryStore(db, join(root, 'library'), store)
  const task = store.createTask({title:'T',objective:'X',sessionId:'s',complex:false})
  // Existing databases can contain explicit constraints. No input classification is exercised.
  store.translation.lab.set(mode,true)
  if (mode==='custom') store.translation.lab.set('audit',enhanced)
  store.translation.lab.capture('s','r','Ω',[])
  const previous={ revision:1,kind:'draft',active:{pages:{id:'r/pages',key:'pages',requestId:'r',quote:'2'}} } as const
  if(explicitRequirements)store.translation.rememberIntent('s',task.task_id,'r',previous)
  const execution = store.startExecution({taskId:task.task_id,sessionId:'s'})
  const executionId = execution.execution_id
  const binding = store.upsertBinding({requestId:'r',sessionId:'s',userSeq:2,turnSeq:1,taskId:task.task_id,executionId,origin:'human'})
  const runtime = {executionOf:()=>store.execution(executionId),bindingOf:()=>binding,freezeProjectExecution:async()=>{}} as unknown as WorkRuntime
  interface Tool { name: string; execute(args: object, ctx: object): Promise<{ accepted:boolean; nextText:string }> }
  const tools: Tool[] = []
  const ctx = {tools:{register:(tool:Tool)=>tools.push(tool)}} as unknown as Context
  let duringRead: (()=>void) | undefined
  installWorkTools(ctx,store,runtime,library,async()=> { duringRead?.(); return 'python3' })
  const submit = (ids?:string[]) => tools.find(t=>t.name==='athena_work_report')!.execute(
    {status:'done',summary:'已全部达标',outputs:['自称都已完成'],...(ids ? {artifactIds:ids} : {})}, {agent:{session:{id:'s'}},signal:new AbortController().signal})
  const register = async (pages:number,hidden=false) => {
    const file=await library.importFile(deck(root,pages,hidden))
    return store.registerArtifact({taskId:task.task_id,kind:'deliverable',description:'演示',fileId:file.file.fileId,
      versionId:file.version.versionId,executionId})
  }
  const change = () => store.translation.rememberIntent('s',task.task_id,'new',{...previous,revision:2,
    active:{...previous.active,input:{id:'new/input',key:'input',requestId:'new',quote:'v3'}}})
  const finalize = () => store.finalizeResult(executionId, {messageSeq:5,turnSeq:1,report:JSON.parse(store.execution(executionId)!.report_json!)})
  const textFile=async (name:string,text:string,kind:'deliverable'|'process'='deliverable')=>{
    const path=join(root,name)
    writeFileSync(path,text)
    const file=await library.importFile(path)
    return store.registerArtifact({taskId:task.task_id,kind,description:'Δ',fileId:file.file.fileId,
      versionId:file.version.versionId,executionId})
  }
  return { root, library, submit, register, textFile, checked:()=>store.translation.hasRequiredCheck(executionId), change, finalize, approve:()=>store.approveResult(task.task_id,executionId), race:()=>{duringRead=change}, row:()=>store.execution(executionId)! }
}

it('uses formal requirements for file checks and ignores chat excerpts in old snapshots',async()=>{
  const db=await openWorkDatabase(':memory:')
  onTestFinished(()=>db.close())
  const store=new WorkStore(db)
  const task=store.createTask({title:'T',objective:'X',sessionId:'s',complex:false}).task_id
  const {ledger}=store.translation
  const basis=()=>store.deliveryBasis('s',task)
  const initial=basis()
  const chat={session:'s',owner:'s',task,origin:'chat' as const}
  ledger.admit({...chat,request:'a',text:'α'})
  expect(basis()).toBe(initial)
  db.prepare("UPDATE tr_revision SET snapshot=json_set(snapshot,'$.turns',json(?))")
    .run(JSON.stringify([{source:'answer',text:'β',request:'a/k',seq:1}]))
  expect(ledger.state('s',task)).not.toHaveProperty('turns')
  expect(store.translation.currentInstructions('s',task)).toEqual([])
  expect(basis()).toBe(initial)
  // Simulate the exact hash stored by an older client, without asking the new check to create it.
  const execution=store.startExecution({taskId:task,sessionId:'s'})
  const raw=JSON.parse(String(db.prepare('SELECT snapshot FROM tr_revision').get()?.snapshot))
  const old=fingerprint({objective:'X',plan:null,version:null,requirements:[],active:{},collaboration:{...raw,asked:undefined}})
  expect(old).not.toEqual(initial)
  store.translation.requireCheck(execution.execution_id,old)
  store.translation.noteCheck(execution.execution_id,true,'ok',old)
  expect(store.deliveryCheckCurrent(execution)).toBe(true)
  store.updateTask(task,{objective:'Y'})
  expect(store.deliveryCheckCurrent(execution)).toBe(false)
  store.updateTask(task,{objective:'X'})
  const before=ledger.basis('s',task)
  store.addRequirement(task,'γ','user')
  expect(store.deliveryCheckCurrent(execution)).toBe(false)
  expect(basis()).not.toBe(initial)
  expect(ledger.basis('s',task)).not.toBe(before)
  const latest=db.prepare('SELECT snapshot FROM tr_revision ORDER BY revision DESC LIMIT 1').get()
  expect(JSON.parse(String(latest?.snapshot))).not.toHaveProperty('turns')
})

it('reads the ordered slide list, identifies hidden pages and rejects invalid input',async()=>{
  const { root, register, submit }=await setup()
  const manifest=await slideManifest(readFileSync(deck(root,2,true)), 'python3')
  expect(manifest).toMatchObject({pages:2,hidden:[2],second:'内容1'})
  await expect(slideManifest(Buffer.from('bad'), 'python3')).rejects.toThrow()
  await register(2,true)
  expect(await submit()).toMatchObject({accepted:true,nextText:expect.stringContaining('第 2 页被隐藏')})
})

it('T32: never accepts a three-page report, allows one repair and then blocks',async()=>{
  const { register, submit, row }=await setup()
  await register(3)
  expect(await submit()).toMatchObject({accepted:false,nextText:expect.stringContaining('实际 3 页')})
  expect(row().status).toBe('running')
  expect(await submit()).toMatchObject({accepted:false,nextText:expect.stringContaining('已停止自动修正')})
  expect(row().status).toBe('blocked')
  expect(row().report_json).not.toContain('已全部达标')
})

it('rejects omitted deliverables and accepts a corrected version only for review',async()=>{
  const { register, submit, row, finalize, change, approve }=await setup()
  expect((await submit([])).accepted).toBe(false)
  await register(2)
  expect(await submit()).toMatchObject({accepted:true,nextText:expect.stringContaining('已回读 2 页')})
  expect(row().status).toBe('running')
  finalize()
  expect(row().status).toBe('awaiting_confirm')
  change()
  expect(approve).toThrow('要求已变化')
  expect(row().report_json).not.toContain('已全部达标')
})

it('T22: refuses a delayed result when a requirement changes during readback',async()=>{
  const { register, submit, race }=await setup()
  await register(2)
  race()
  expect((await submit()).nextText).toContain('核对期间要求或文件已变化')
})

it('T22: cannot claim input v3 without a matching frozen baseline',async()=>{
  const { register, submit, change }=await setup()
  await register(2)
  change()
  expect((await submit()).accepted).toBe(false)
})

it('skips text replies and process-only reports',async()=>{
  const empty=await setup(false)
  await empty.submit()
  expect(empty.checked()).toBe(false)
  const draft=await setup(false)
  const ref=await draft.textFile('x.txt',' ','process')
  expect(await draft.submit([ref])).toMatchObject({accepted:true})
  expect(draft.checked()).toBe(false)
})

it.each(['native','smart','custom'] as const)('checks deliverables with enhancement off in %s mode',async mode=>{
  const off=await setup(true,mode,false)
  const ref=await off.textFile('x.txt','Φ')
  await off.textFile('ignored.md',' ')
  expect(await off.submit([ref])).toMatchObject({accepted:true,checkText:expect.stringContaining('1 个交付文件')})
  expect(off.checked()).toBe(true)
  expect(off.row().report_json).toContain('自称都已完成')
})

it('reports duplicate files and hidden slides without inventing constraints for new tasks',async()=>{
  const on=await setup(false)
  await on.textFile('x.txt','Φ')
  await on.textFile('y.md','Φ')
  await on.register(3,true)
  const result=await on.submit()
  expect(result).toMatchObject({accepted:true,checkText:expect.stringContaining('交付文件内容相同')})
  expect(result.nextText).toContain('已回读 3 页，第 2 页被隐藏')
})

it('blocks unreadable decks and prevents dropping failed files during a repair',async()=>{
  const broken=await setup(false,'native')
  await broken.textFile('bad.pptx','invalid')
  expect(await broken.submit()).toMatchObject({accepted:false})
  expect(broken.row().status).toBe('blocked')
  const bad=await setup(false,'smart')
  await bad.textFile('z.html',' \n ')
  expect(await bad.submit()).toMatchObject({accepted:false,checkText:expect.stringContaining('没有可交付的内容')})
  expect(bad.row().report_json).toBeNull()
  expect(await bad.submit([])).toMatchObject({accepted:false})
  expect(bad.row().status).toBe('blocked')
})

it('also verifies the saved version of an automatically generated attachment',async()=>{
  const {library}=await setup(false)
  const save=(text:string)=>exportSchedule(library,async()=>{throw new Error('unexpected renderer')},'T','md',text)
  await expect(save(' ')).rejects.toThrow('正文')
  const {fileId,versionId}=await save('Φ')
  expect(await library.readAllText(fileId,versionId)).toBe('Φ')
})
