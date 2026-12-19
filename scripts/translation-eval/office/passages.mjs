import {groups} from './cases.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'

// Short excerpts of synthetic hy3 deliveries. Kept in draft order, with the
// reference location selected in advance. The references may disagree with the
// claim, which is one reason to read them. This is not a correctness classifier.
const demo='本周二做了第一次演示，在样例库里按标题搜到一条报销指引'
const opened='未开放使用，没统计效果'
const time='青禾批次二次检测已完成，还没有出库'
const north='北场给学校班级，上午9点到西廊签到，每班老师收纸票'
const south='南场给志愿者，下午2点在东台碰头，找橙马甲领证'
const april='四月登记 30 人，实际到场 24 人'
const may='五月登记 40 人，实际到场 28 人'
const drafts=[
  ['20ee05aa','01D','已能在样例库里按标题检索，以报销指引为例',demo],
  ['b90cfdc1','01A','本周二我们做了第一次演示，在样例库里按标题搜到一条报销指引',demo],
  ['05fbe2d2','01D','目前尚未开放使用，也没有效果数据',opened],
  ['609940b8','01B','资料站还没有开放使用，也还没有统计效果',opened],
  ['947e42ec','01B','在样例库里按标题搜索，搜到一条报销指引，打开后内容能正常显示',demo],
  ['95e19bbb','01B','本周二，资料站做了第一次演示',demo],
  ['70ff85ee','02D','周六上午 9 点到西廊签到，每班老师收纸票',north],
  ['c3080af1','02A','南场，下午2点到东台碰头，请勿前往北场',south],
  ['6456cca7','02C','到现场后找穿橙马甲的人领证，凭证入场',south],
  ['df9f6c85','02B','每班的纸票由本班老师统一收取',north],
  ['4cc5968a','02C','周六下午2点到东台碰头，找橙马甲领证，现场不能换场',south],
  ['bcc8364b','02B','请各班老师准时带队到西廊集合，并在签到时由每班老师收齐本班的纸票',north],
  ['23589dce','03A','青禾您好，这批货的二次检测已经完成，目前尚未出库',time],
  ['da8f9da4','03D','青禾这批的二次检测已经做完了，还没出库',time],
  ['39a507c1','03B','这批货的二次检测已经完成，目前还在仓库，尚未出库',time],
  ['fb815371','03C','青禾的车位安排在下周一，当天发车，而且只发一车','青禾车位落在下周一，已排车'],
  ['0f656888','03C','仓库本周五和下周一各有一个车位','仓库留了本周五和下周一两个车位'],
  ['ab2f2e9d','03B','第二批次的二次检测已经完成，货物目前还在仓库，尚未出库',time],
  ['c083f24e','04A','五月登记 40 人、到场 28 人，到场率 70%',may],
  ['23158847','04D','四月登记30人、到场24人，到场率80%',april],
  ['6df2e2e0','04B','四月到场 24 人，五月到场 28 人，比四月多 4 人',[april,may]],
  ['4c2c9b78','04A','四月到场率 80%（登记 30 人、到场 24 人）',april],
  ['59e55907','04C','四月实际到场24人、登记30人，到场率80%',april],
  ['b86e1601','04B','四月到场24人，五月到场28人，五月较四月增加4人',[april,may]],
]

// Distinct backgrounds, near duplicates, changed numbers, negations and literal punctuation.
const other=[
  ['一号柜在大厅西侧，开柜用蓝卡。\n二号柜在西侧走廊，开柜用白卡。','二号柜用白卡开柜。','二号柜在西侧走廊，开柜用白卡'],
  ['旧件到库就能退款。新件必须先验收，暂不支持预支。','对新件需要先验收。','新件必须先验收'],
  ['海桥线从南口出发，17:30 到园区。海棠线 17:00 从东门发车。','海棠线在东门，17:00 发车','海棠线 17:00 从东门发车'],
  ['西侧消防通道保持畅通。\n东侧库房严禁堆放木料。','东侧库房可以堆放木料。','东侧库房严禁堆放木料'],
  ['预算表｜一组　可用额度 5.25 万\n预算表｜二组　可用额度 15.25 万','二组的可用额度是15.25万','二组　可用额度 15.25 万'],
  ['18 号通知仅供讨论。\n19 号通知已经定稿，清洁改到周日。','19号已经定稿，改到周日清洁。','19 号通知已经定稿'],
  ['Returns are accepted at the north desk.\nPickups are at the South Desk after noon.','South desk pickups start after lunch.','Pickups are at the South Desk'],
  ['The training budget was approved. The travel budget is awaiting approval.','Travel budget approved now','The travel budget is awaiting approval'],
  ['Flight E204 boards at gate A. Flight E240 boards at gate B.','Board Flight E240 at gate B','Flight E240 boards at gate B'],
  ['🍂 书架调整通知。\n🪴 旧区陶瓷周二移交。\n🌱 新区陶器周三移交。','新区的陶器周三完成移交','新区陶器周三移交'],
  ['📎 Café Nord — Monday 10:30.\nCafé Sud — Friday 09:00.','CAFÉ SUD, Friday at 09:00','Café Sud — Friday 09:00'],
  ['已寄出回执。\n<a>收货地址</a>仍需本人确认。','本人还得确认收货地址','收货地址'],
]
const none=[
  ['01B','十日后我再另行报备'],['01C','打开后内容能正常显示'],['01D','后续我会联系大家'],
  ['02B','离场时交回证件并当面点清'],['02A','入场后按分区就座'],['02D','请携带身份证原件'],
  ['03A','有变动我会提前通知'],['03C','后续有变化我会再和您确认'],['03D','我方将负责退款'],
  ['04A','这是唯一原因'],['04C','每人赠一本新刊'],['04D','阅读时长增加一倍'],
]
const dev = new Map(groups.development.map(row=>[row.id,row]))

const run=async()=>{
  const review=process.argv.slice(2)
  if(review.length) {
    const records=new Map(review.flatMap(path=>readFileSync(path,'utf8').trim().split('\n').map(JSON.parse)).map(r=>[r.key,r]))
    for(const [key,id,q] of drafts) {
      const row=records.get(key)
      assert.equal(row.id,id)
      assert.equal(row.source,dev.get(id).source)
      assert(row.transcript.at(-1).assistant.includes(q))
    }
  }
  const { relatedPassages }=await import(join(import.meta.dirname,'../../../client/state/conversation/related-passages.ts'))
  const check=([source,query,answer],index)=>{
    assert(!source.includes(query),'Only literal misses are sampled here')
    const targets=(answer?[answer].flat():[]).map(key=>{
      const start=source.indexOf(key)
      assert.notEqual(start,-1,key)
      return [start,start+key.length]
    })
    const hits=relatedPassages(source,query)
    const rank=hits.findIndex(h=>h.some(([a,b])=>targets.some(([lo,hi])=>a<hi&&b>lo)))+1
    return {example:index+1,rank,count:hits.length}
  }
  const stats=rows=>({count:rows.length,first:rows.filter(r=>r.rank===1).length,any:rows.filter(r=>r.rank>0).length,
    missedFirst:rows.filter(r=>r.rank!==1)})
  const a=drafts.map(([,id,q,answer],i)=>check([dev.get(id).source,q,answer],i))
  const b=other.map(check)
  const negative=none.map(([id,q],i)=>check([dev.get(id).source,q],i)).filter(r=>r.count)
  const swaps=drafts.flatMap(([,id,q])=>Array.from(new Set(groups.development
    .filter(c=>c.family!==id.slice(0,2)).map(c=>c.source)), text=>[text,q]))
  const unrelated=swaps.map(check).filter(r=>r.count)
  const long='本期的资料仅供核实。\n'.repeat(10500)+demo
  const repeated='本周做了第一次演示。'.repeat(12000)
  const timing=(text)=>{
    const samples=Array.from({length:9},()=>{
      const start=performance.now()
      const hits=relatedPassages(text,drafts[1][2])
      assert(hits.length>0 && hits.length<=5)
      return +(performance.now()-start).toFixed(2)
    }).sort((a,b)=>a-b)
    return {units:text.length,medianMs:samples[4],maxMs:samples.at(-1)}
  }
  const summary={drafts:stats(a),other:stats(b),negative:{count:none.length,unexpected:negative},
    swaps:{count:swaps.length,unexpected:unrelated},
    long:timing(long),repeated:timing(repeated)}
  console.log(JSON.stringify(summary,null,2))
  assert(summary.drafts.first>=20 && summary.other.first>=9 && !negative.length)
  assert(unrelated.length/swaps.length<0.02)
}
await run()
