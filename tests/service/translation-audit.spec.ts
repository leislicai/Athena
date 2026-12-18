import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { LibraryStore } from '../../service/library/store.ts'
import { slideManifest } from '../../service/library/slide-manifest.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { installWorkTools } from '../../adapters/dsh/host/work/tools.ts'
import type { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { advanceIntent } from '../../service/translation/dialogue.ts'

// Build tiny OOXML packages with library slide order different from the file order, using only stdlib.
function deck(root: string, count: number, hidden = false) {
  const path = join(root, '汇报' + count + (hidden ? '隐藏页' : '') + '.pptx')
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

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'athena-audit-'))
  const db = await openWorkDatabase(':memory:')
  onTestFinished(() => { db.close(); vi.unstubAllEnvs(); rmSync(root, { recursive:true, force:true }) })
  vi.stubEnv('ATHENA_TRANSLATION_AUDIT', '1')
  const store = new WorkStore(db)
  const library = new LibraryStore(db, join(root, 'library'), store)
  const task = store.createTask({title:'演示',objective:'生成两页PPT',sessionId:'s',complex:false})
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
    {status:'done',summary:'已全部达标',...(ids ? {artifactIds:ids} : {})}, {agent:{session:{id:'s'}},signal:new AbortController().signal})
  const register = async (pages:number,hidden=false) => {
    const file=await library.importFile(deck(root,pages,hidden))
    return store.registerArtifact({taskId:task.task_id,kind:'deliverable',description:'演示',fileId:file.file.fileId,
      versionId:file.version.versionId,executionId})
  }
  const change = () => store.translation.rememberIntent('s', task.task_id, 'new', advanceIntent({text:'改用 v3，其他不变。',requestId:'new'})!.frame)
  const finalize = () => store.finalizeResult(executionId, {messageSeq:5,turnSeq:1,report:JSON.parse(store.execution(executionId)!.report_json!)})
  return { root, submit, register, change, finalize, approve:()=>store.approveResult(task.task_id,executionId), race:()=>{duringRead=change}, row:()=>store.execution(executionId)! }
}

it('reads the ordered slide list, identifies hidden pages and rejects invalid input',async()=>{
  const { root, register, submit }=await setup()
  const manifest=await slideManifest(readFileSync(deck(root,2,true)), 'python3')
  expect(manifest).toMatchObject({pages:2,hidden:[2],second:'内容1'})
  await expect(slideManifest(Buffer.from('bad'), 'python3')).rejects.toThrow()
  await register(2,true)
  expect((await submit()).nextText).toContain('第 2 页被隐藏')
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

it('B/C controlled replay: the same bad submission reaches review only with the audit disabled',async()=>{
  const b=await setup()
  await b.register(3)
  vi.stubEnv('ATHENA_TRANSLATION_AUDIT','0')
  expect((await b.submit()).accepted).toBe(true)
  b.finalize()
  expect(b.row().status).toBe('awaiting_confirm')
  expect(b.row().report_json).toContain('已全部达标')
  const c=await setup()
  await c.register(3)
  expect((await c.submit()).accepted).toBe(false)
  expect(c.row().report_json).toBeNull()
})

it('keeps the actual user source and separates a drawer revision from the previous quote', async()=>{
  const db=await openWorkDatabase(':memory:')
  try {
    const store=new WorkStore(db)
    const task=store.createTask({title:'试点',objective:'撰写汇报',sessionId:'session',complex:false})
    store.upsertBinding({sessionId:'session',taskId:task.task_id,requestId:'user1',origin:'human',userSeq:9})
    const first=advanceIntent({text:'生成两页PPT，第一页不变，第二页只写已部署。',requestId:'user1'})!
    store.translation.rememberIntent('session',task.task_id,'user1',first.frame)
    store.addRequirement(task.task_id,'待上线也可以单列，别混在一起。','user')
    const rows=store.detail(task).currentInstructions!
    expect(rows[0]).toEqual({key:'secondScope',quote:'待上线也可以单列',previous:'第二页只写已部署'})
    expect(rows).toContainEqual({key:'lockFirst',quote:'第一页不变',userSeq:9})
    expect(rows).toContainEqual({key:'pages',quote:'两页',userSeq:9})
  } finally {db.close()}
})
