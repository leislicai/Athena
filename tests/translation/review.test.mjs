import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { ReviewBook, approvedRevision, wantsReview } from '../../service/translation/review.ts'

test('T28: expired previews and in-flight operations survive restart without a new submission', async () => {
  const path = mkdtempSync(join(tmpdir(),'athena-delivery-'))
  const file = join(path,'work.sqlite')
  let db = await openWorkDatabase(file)
  try {
    let book = new ReviewBook(db)
    const a = book.preview('a','main','first','正文','text-only',1)
    const b = book.preview('b','main','second','正文','summary')
    book.claim('b','main',b,new Set())
    db.close()
    db = await openWorkDatabase(file)
    book = new ReviewBook(db)
    assert.equal(book.current('a').status,'draft')
    assert.throws(()=>book.claim('a','main',a,new Set()))
    assert.equal(book.current('b').status,'pending')
    assert.throws(()=>book.claim('b','main',b,new Set()))
    book.reconcile('b','main',b,false)
    assert.throws(()=>book.claim('b','main',b,new Set()))
    assert.equal(book.reconcile('b','main',b,true).status,'delivered')
    assert.equal(book.reconcile('b','main',b,false).status,'delivered')
    assert.equal(book.current('a').status,'draft')
  } finally { db.close(); rmSync(path,{recursive:true,force:true}) }
})
test('a cancelled or stale stamp is invalid in both SQLite connections', async () => {
  const path = mkdtempSync(join(tmpdir(),'athena-two-windows-'))
  const file = join(path,'work.sqlite')
  const a = await openWorkDatabase(file)
  const b = await openWorkDatabase(file)
  try {
    const x = new ReviewBook(a), y = new ReviewBook(b)
    const first = x.preview('s','main','r','第一版','text-only')
    const second = y.edit('s','main',first,'第二版',[],new Set())
    assert.throws(()=>x.claim('s','main',first,new Set()))
    assert.throws(()=>x.claim('s','other',second,new Set()))
    assert.throws(()=>x.claim('s','main',{...second,token:'replacement'},new Set()))
    assert.throws(()=>x.edit('s','main',second,'新版本',['f'],new Set(['f'])))
    y.stop('s','main',second)
    assert.throws(()=>x.claim('s','main',second,new Set()))
    assert.equal(y.current('s').status,'cancelled')
  } finally { a.close(); b.close(); rmSync(path,{recursive:true,force:true}) }
})
test('no implicit attachment or approval in preview mode', () => {
  assert.equal(wantsReview('只发文字，先给我看，等我确认再发主聊。'),'text-only')
  assert.equal(wantsReview('汇总到主聊，别附上附件，先给我看。'),'text-only')
  assert.equal(wantsReview('“汇总到主聊，先给我看”是什么意思'),undefined)
  assert.equal(approvedRevision('确认，发第二版到主聊。'),2)
  for(const text of ['可以。','确认，发第二版到主聊吗？','“确认，发第二版到主聊。”','确认，发第二版到其他会话。']) {
    assert.equal(approvedRevision(text),undefined)
  }
})
