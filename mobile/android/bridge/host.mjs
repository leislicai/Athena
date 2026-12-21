/**
 * Local contract test only. One synthetic task, one file and one in-memory WorkStore.
 * No DSH profile, credentials, paths, network addresses or user input from the desktop.
 */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { fixtureLibrary } from './fixture-library.mjs'
import { pathToFileURL } from 'node:url'
import { openWorkDatabase } from '../../../service/work/schema.ts'
import { WorkStore } from '../../../service/work/store.ts'
import { openWorkSections } from '../../../client/state/work/open-sections.ts'

export const PORT = 18792
const header = 'athena-android-lab-v1'
const sessionId = 'isolated-android-sample'
const title = '回访安排核对'
const change = '请加一列负责人'
const fields = ['spaceId','taskId','executionId','versionId','detailRevision','accepted','operationId','note']
const fail = (code) => { throw Object.assign(new Error('Test host rejected request'), { code }) }

export async function createLab() {
  const db = await openWorkDatabase(':memory:')
  const store = new WorkStore(db)
  const spaceId = randomUUID()
  const taskId = store.createTask({ title, sessionId, complex:false, objective:'核对回访时间与执行人。' }).task_id
  const files=await fixtureLibrary(db,store)
  const {library,versions}=files
  const receipts = new Map()
  let sequence = 0
  function submit(number) {
    const {fileId,versionId}=versions[number-1]
    const {execution_id:executionId}=store.startExecution({taskId,sessionId})
    const artifactId=store.registerArtifact({taskId,executionId,fileId,versionId,kind:'deliverable',description:title})
    const report={status:'done',summary:'回访安排已就绪',artifactIds:[artifactId],artifactVersions:[{artifactId,versionId}]}
    store.report(executionId,report)
    store.finalizeResult(executionId,{messageSeq:++sequence,report})
  }
  store.atomic(()=>submit(1))

  function current(){
    const summary=store.listSummaries([store.task(taskId)])[0]
    const file=summary.deliveryFiles?.[0]
    const execution=store.latestExecution(taskId)
    if(!file||!versions.some(v=>v.versionId===file.versionId&&v.fileId===file.fileId))fail(500)
    return {protocol:header,spaceId,taskId,title:summary.title,status:summary.status,
      detailRevision:summary.detailRevision,executionId:execution.execution_id,
      pendingCount:openWorkSections(store.today().groups).pending.length,
      fileId:file.fileId,versionId:file.versionId,versionNumber:file.versionNumber,
      name:file.name}
  }
  async function snapshot(meta=current()){
    const body=await library.readAllText(meta.fileId,meta.versionId)
    return {...meta,body}
  }
  function validate(c) {
    if(!c||typeof c!=='object'||Object.keys(c).length!==fields.length||
      !fields.every(k=>Object.hasOwn(c,k))||typeof c.accepted!=='boolean'||
      typeof c.operationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(c.operationId)||
      c.note!==(c.accepted?'':change))fail(400)
    if(c.spaceId!==spaceId||c.taskId!==taskId)fail(403)
    const prior=receipts.get(c.operationId)
    if(prior){
      if(fields.some(k=>prior.input[k]!==c[k]))fail(409)
      return prior.snapshot
    }
    const latest=current()
    if(latest.status!=='awaiting_confirm'||c.executionId!==latest.executionId||
       c.detailRevision!==latest.detailRevision||c.versionId!==latest.versionId)fail(409)
    if(!c.accepted&&latest.versionNumber!==1)fail(409)
  }
  async function decide(c){
    const prior=validate(c)
    if(prior)return snapshot(prior)
    await store.verifyResultFiles(taskId,c.executionId,library)
    if(!c.accepted)await library.verifyDeliveryFile(versions[1].fileId,versions[1].versionId)
    // Recheck after any awaited file validation. Only the first competing decision can commit.
    const result=store.atomic(()=>{
      const replay=validate(c)
      if(replay)return replay
      if(c.accepted)store.approveResult(taskId,c.executionId)
      else {store.requestChanges(taskId,c.executionId,c.note);submit(2)}
      return current()
    })
    receipts.set(c.operationId,{input:{...c},snapshot:result})
    return snapshot(result)
  }
  const server=createServer(async (req,res)=>{
    const reply=(status,data)=>{
      res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store',
        'x-content-type-options':'nosniff','connection':'close'})
      res.end(JSON.stringify(data))
    }
    try {
      if(req.headers.origin||req.headers['x-athena-lab']!==header||
         req.headers.host!=='127.0.0.1:'+server.address().port)fail(403)
      if(req.method==='GET'&&req.url==='/v1/sample')return reply(200,await snapshot())
      if(req.method!=='POST'||req.url!=='/v1/decisions')fail(404)
      if(req.headers['content-type']!=='application/json')fail(415)
      let size=0
      const chunks=[]
      for await(const chunk of req){size+=chunk.length;if(size>2048)fail(413);chunks.push(chunk)}
      let command
      try {command=JSON.parse(Buffer.concat(chunks).toString())}catch{fail(400)}
      return reply(200,await decide(command))
    }catch(error){
      const status=Number.isInteger(error.code)?error.code:500
      reply(status,{error:status===409?'STALE_DELIVERY':'REJECTED'})
    }
  })
  server.requestTimeout=5000
  return {snapshot,decide,server,async listen(port=PORT){
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)})
    return server.address().port
  },async close(){
    if(server.listening)await new Promise(resolve=>server.close(resolve))
    db.close()
    await files.close()
  }}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const lab=await createLab()
  try{await lab.listen()}catch(error){await lab.close();throw error}
  // Synthetic counters only. Credentials, request bodies, user paths and file data are never logged.
  lab.server.on('request',(request,response)=>{
    response.on('finish',()=>{
      if(response.statusCode!==200)return
      lab.snapshot().then(s=>console.log(JSON.stringify({method:request.method,version:s.versionNumber,
        status:s.status,revision:s.detailRevision,pending:s.pendingCount}))).catch(()=>{})
    })
  })
  console.log('Athena Android 隔离联调服务已启动 · 127.0.0.1:'+PORT+' · 仅合成工作，关闭后重置')
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>lab.close())
}
