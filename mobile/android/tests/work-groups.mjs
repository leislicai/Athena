// Produce expectations from the actual desktop service and shortcut, not a duplicated status table.
import {readFile} from 'node:fs/promises'
import {openWorkDatabase} from '../../../service/work/schema.ts'
import {WorkStore} from '../../../service/work/store.ts'
import {openWorkSections} from '../../../client/state/work/open-sections.ts'

const types=await readFile(new URL('../../../contracts/types.ts',import.meta.url),'utf8')
const union=types.match(/export type AthenaTaskStatus\s*=\s*((?:'[^']+'\s*(?:\|\s*)?)+)/)?.[1]
if(!union)throw new Error('AthenaTaskStatus not found in the shared contract')
const statuses=Array.from(union.matchAll(/'([^']+)'/g),m=>m[1])
const db=await openWorkDatabase(':memory:')
try{
  const store=new WorkStore(db)
  for(const status of statuses){
    for(const materials of status==='blocked'?[false,true]:[false]){
      const sessionId='wire-check'
      const taskId=store.createTask({title:status,sessionId,objective:'status contract check',complex:false}).task_id
      if(materials){
        const {execution_id}=store.startExecution({taskId,sessionId})
        store.report(execution_id,{status:'blocked',reasonKind:'materials',summary:'文件'})
      }else store.updateTask(taskId,{status})
      const summary=store.listSummaries([store.task(taskId)])[0]
      if(summary.status!==status)throw new Error('Fixture status mismatch: '+status)
      const pending=openWorkSections(store.today().groups).pending.some(row=>row.taskId===taskId)
      process.stdout.write([status,materials,summary.group??'',pending].join('\t')+'\n')
    }
  }
}finally{db.close()}
