import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createLab} from './host.mjs'
import {fixtureLibrary} from './fixture-library.mjs'
import {openWorkDatabase} from '../../../service/work/schema.ts'
import {WorkStore} from '../../../service/work/store.ts'

function command(s,accepted=true){
  const {spaceId,taskId,executionId,versionId,detailRevision}=s
  return {spaceId,taskId,executionId,versionId,detailRevision,accepted,operationId:randomUUID(),
    note:accepted?'':'请加一列负责人'}
}
async function start(t){const lab=await createLab();t.after(()=>lab.close());return lab}

test('真实 WorkStore 的 v1、退回 v2 与确认保留同一工作与交付文件',async t=>{
  const lab=await start(t)
  const one=await lab.snapshot()
  assert.equal(one.pendingCount,1);assert.equal(one.versionNumber,1)
  assert.doesNotMatch(one.body,/负责人|林知夏/)
  const c=command(one,false)
  const two=await lab.decide(c)
  assert.equal(two.taskId,one.taskId);assert.equal(two.fileId,one.fileId)
  assert.notEqual(two.versionId,one.versionId);assert.notEqual(two.executionId,one.executionId)
  assert.equal(two.versionNumber,2);assert.match(two.body,/负责人/)
  assert.deepEqual(await lab.decide(c),two)
  await assert.rejects(lab.decide(command(one)),{code:409})
  const done=await lab.decide(command(two))
  assert.equal(done.pendingCount,0);assert.equal(done.status,'confirmed')
  assert.equal(done.versionId,two.versionId)
  assert.deepEqual(await lab.snapshot(),done)
})

test('并发确认及退回只有一个生效，相同操作标识不允许换参数',async t=>{
  const lab=await start(t)
  const state=await lab.snapshot(),c=command(state)
  const alternative=command(state,false)
  const rs=await Promise.allSettled([lab.decide(c),lab.decide(alternative)])
  assert.equal(rs.filter(x=>x.status==='fulfilled').length,1)
  assert.equal(rs.find(x=>x.status==='rejected').reason.code,409)
  const winner=rs[0].status==='fulfilled'?c:alternative
  assert.deepEqual(await lab.decide(winner),await lab.snapshot())
  await assert.rejects(lab.decide({...command(state,!winner.accepted),operationId:winner.operationId}),{code:409})
})

test('拒绝跨空间、跨工作、缺修订、版本替换和任意文字',async t=>{
  const lab=await start(t)
  const state=await lab.snapshot()
  for(const [invalid,code] of [[{spaceId:'other'},403],[{taskId:'x'},403],[{versionId:'wrong'},409],
    [{executionId:'other'},409],[{detailRevision:0},409],[{note:'私有笔记'},400],[{secret:'unexpected'},400],[{operationId:'-'.repeat(36)},400]]){
      await assert.rejects(lab.decide({...command(state),...invalid}),{code})
    }
  assert.deepEqual(await lab.snapshot(),state)
})

test('仅监听回环，限制来源、载荷和路径，完成一次真实 HTTP 往返',async t=>{
  const lab=await start(t)
  const port=await lab.listen(0)
  assert.equal(lab.server.address().address,'127.0.0.1')
  const url='http://127.0.0.1:'+port+'/v1/'
  const headers={'X-Athena-Lab':'athena-android-lab-v1','content-type':'application/json'}
  assert.equal((await fetch(url+'sample')).status,403)
  assert.equal((await fetch(url+'sample',{headers:{...headers,origin:'https://example.test'}})).status,403)
  assert.equal((await fetch(url+'profile',{headers})).status,404)
  const state=await (await fetch(url+'sample',{headers})).json()
  const send=body=>fetch(url+'decisions',{method:'POST',headers,body})
  assert.equal((await send('x'.repeat(2500))).status,413)
  assert.equal((await send('[]')).status,400)
  const result=await (await send(JSON.stringify(command(state)))).json()
  assert.equal(result.status,'confirmed')
  assert.equal(result.pendingCount,0)
  assert.doesNotMatch(JSON.stringify(result),/credential|apiKey|\/Users\/|tool_calls|storage_locator/)
})

test('LibraryStore 打开固定 v1，拒绝损坏的字节记录，不回退到最新文件',async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  const files=await fixtureLibrary(db,new WorkStore(db))
  t.after(()=>files.close())
  const {library,versions:[a,b]}=files
  const detail=await library.fileDetail(a.fileId)
  assert.equal(detail.file.currentVersionId,b.versionId)
  assert.doesNotMatch(await library.readAllText(a.fileId,a.versionId),/负责人/)
  assert.match(await library.readAllText(b.fileId,b.versionId),/负责人/)
  db.prepare('UPDATE library_file_versions SET bytes=bytes+1 WHERE version_id=?').run(a.versionId)
  await assert.rejects(library.readAllText(a.fileId,a.versionId),/integrity check failed/)
  await assert.rejects(library.readVersionBytes(a.fileId,a.versionId,0,1),/integrity check failed/)
  assert.match(await library.readAllText(b.fileId,b.versionId),/负责人/)
})

test('相同请求并发重放不会出现两次新版，重启后需重新读取空间',async t=>{
  const lab=await start(t),other=await start(t)
  const c=command(await lab.snapshot(),false)
  const [a,b]=await Promise.all([lab.decide(c),lab.decide(c)])
  assert.deepEqual(a,b)
  assert.equal(b.versionNumber,2)
  await assert.rejects(other.decide(c),{code:403})
  assert.equal((await other.snapshot()).versionNumber,1)
})
