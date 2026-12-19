import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { installWorkTools } from '../../adapters/dsh/host/work/tools.ts'
import { setup } from './translation-loop-fixture.ts'

it.each(['same','new'] as const)('binds files to the actual tool message when a clarification reuses the call ID (%s file)',async file=>{
  const save=(name:string,text:string)=>{
    const task=store.binding('notice')!.task_id!
    const path='02_过程/'+name+'.md'
    writeFileSync(join(root,'works',store.taskWorkspacePath(task)!,path),text)
    return toolCallResponse('common','athena_artifact_register',{relativePath:path,kind:'process',description:text})
  }
  const {ctx,side,sideId,store,runtime,library,send,root,db}=await setup([
    toolCallResponse('start','athena_work_start',{title:'通知',objective:'记录通知安排',complex:false}),
    ()=>save('notice','会议时间待定'),
    toolCallResponse('common','ask_user_question',{questions:[{id:'time',question:'会议时间？'}]}),
    ()=>save(file==='same'?'notice':'meeting','周一九点开会'),
    toolCallResponse('common','athena_artifact_register',{relativePath:'02_过程/missing.md',kind:'process',description:'不存在'}),
    textResponse('已完成'),
  ])
  // Old databases can contain session-wide hints from an earlier version.
  db.prepare('INSERT INTO tool_call_messages(session_id,tool_call_id,message_seq) VALUES(?,?,?)').run(sideId,'common',9999)
  installWorkTools(ctx,store,runtime,library)
  ctx.on('user-questions/request',async()=>({answers:[{id:'time',selected:[],custom:'周一九点'}]}))
  await send('notice','整理一份通知')
  const events=side.session.snapshotEvents()
  const failures=events.flatMap(e=>e.type==='tool/result' && e.data.message.isError ? [e.data.message.content] : [])
  expect(failures).toHaveLength(1)
  expect(JSON.stringify(failures[0])).toContain('missing.md')
  const messages=events.flatMap(e=>e.type==='assistant/message' &&
    e.data.message.content.some(c=>c.type==='tool-call' && c.id==='common') ? [e.seq] : [])
  expect(messages).toHaveLength(4)
  const files=store.messageArtifactRecords(sideId,messages)
  const versions=messages.map(seq=>files.get(seq)?.map(row=>[row.name,row.version_number,row.description])??[])
  expect(versions).toEqual([
    [['notice.md',1,'会议时间待定']],
    [],
    [[file==='same'?'notice.md':'meeting.md',file==='same'?2:1,'周一九点开会']],
    [],
  ])
  expect(store.messageArtifactRecords(sideId,[9999]).size).toBe(0)
  const [row]=files.get(messages[0]!)!
  const receipt={callId:'common',executionId:row!.execution_id,artifactId:row!.artifact_id,versionId:row!.version_id}
  const before=store.lastSeq
  store.recordToolCallMessages(sideId,messages[0]!,[receipt])
  store.recordToolCallMessages(sideId,2001,['common'])
  store.recordToolCallMessages(sideId,2002,[{...receipt,executionId:'other'}])
  store.recordToolCallMessages(sideId,2003,[{...receipt,versionId:'absent'}])
  store.recordToolCallMessages(sideId,2004,[{...receipt,callId:'different'}])
  store.recordToolCallMessages('another-chat',2005,[receipt])
  expect(store.lastSeq).toBe(before)
})

it.each([true,false])('links registrations in one step only when the call IDs are unambiguous, duplicate=%s',async duplicate=>{
  const register=(id:string,name:string)=>{
    const task=store.binding('two')!.task_id!
    const relativePath='02_过程/'+name+'.md'
    writeFileSync(join(root,'works',store.taskWorkspacePath(task)!,relativePath),name)
    return toolCallResponse(id,'athena_artifact_register',{relativePath,kind:'process',description:name})
  }
  const {ctx,side,sideId,store,runtime,library,send,root}=await setup([
    toolCallResponse('start','athena_work_start',{title:'通知',objective:'各写一版',complex:false}),
    ()=>[
      ...register('a','shop').slice(0,-2),
      ...register(duplicate?'a':'b','online').map(chunk=>'index' in chunk?{...chunk,index:1}:chunk),
    ],
    textResponse('已完成'),
  ])
  installWorkTools(ctx,store,runtime,library)
  await send('two','分别起草两份通知')
  const messages=side.session.snapshotEvents().flatMap(e=>e.type==='assistant/message' &&
    e.data.message.content.filter(c=>c.type==='tool-call' && c.name==='athena_artifact_register').length===2?[e.seq]:[])
  expect(messages).toHaveLength(1)
  expect(store.taskArtifactRecords(store.binding('two')!.task_id!).rows).toHaveLength(2)
  const rows=store.messageArtifactRecords(sideId,messages).get(messages[0]!)??[]
  expect(rows.map(row=>row.name).sort()).toEqual(duplicate?[]:['online.md','shop.md'])
})
