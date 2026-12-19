import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { TranslationStore } from '../../service/translation/store.ts'

test('upgrades a v32 database, backs it up, and cannot dispatch again through another connection or a restart', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'athena-claim-'))
  const path=join(dir,'work.sqlite')
  const connections=[]
  t.after(()=>{
    for(const db of connections) if(db.isOpen) db.close()
    rmSync(dir,{recursive:true,force:true})
  })
  const open=async()=>{
    const db=await openWorkDatabase(path)
    connections.push(db)
    return db
  }
  const old=await open()
  old.exec('DROP TABLE tr_agent_batch')
  old.exec('UPDATE schema_meta SET version=32')
  old.prepare('INSERT INTO tr_run(session,request,config) VALUES(?,?,?)').run('s','legacy',
    JSON.stringify({mode:'custom',guide:true,audit:false,compare:false}))
  old.close()
  const db=await open()
  const [backup]=readdirSync(dir).filter(name=>name.includes('.before-v33-') && name.endsWith('.bak'))
  const copy=new DatabaseSync(join(dir,backup),{readOnly:true})
  connections.push(copy)
  assert.equal(copy.prepare('SELECT version FROM schema_meta').get().version,32)
  assert.equal(copy.prepare('SELECT request FROM tr_run').get().request,'legacy')
  assert.equal(db.prepare('SELECT version FROM schema_meta').get().version,33)
  const store=new TranslationStore(db)
  const lab=store.lab
  lab.set('custom',true)
  lab.set('agents',true)
  assert.equal(lab.canDelegate('s','legacy'),false)
  const input={session:'s',owner:'s',task:null,request:'r',text:'分析计划',origin:'chat'}
  lab.capture('s','r',input.text,[])
  store.ledger.receive(input)
  assert.equal(lab.claimDelegation('s','r'),false)
  store.ledger.admit(input)
  const other=await open()
  assert.equal(lab.claimDelegation('s','r'),true)
  assert.equal(new TranslationStore(other).lab.claimDelegation('s','r'),false)
  db.close()
  other.close()
  const reopened=await open()
  const saved=new TranslationStore(reopened).lab
  assert.equal(saved.claimDelegation('s','r'),false)
  assert.equal(reopened.prepare('SELECT count(*) AS n FROM tr_agent_batch').get().n,1)
  reopened.prepare('DELETE FROM tr_run WHERE session=? AND request=?').run('s','r')
  assert.equal(reopened.prepare('SELECT count(*) AS n FROM tr_agent_batch').get().n,0)
  assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(),[])
})
