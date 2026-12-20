import { appendFileSync, readFileSync, existsSync, mkdirSync, openSync, closeSync, unlinkSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { connect, repo } from '../loop-v7/connection.mjs'
import { groups } from './cases.mjs'
import { loadHost, inspect, run, nextOffline, budget, hash } from './loop.mjs'
import { offline } from './offline.mjs'
import { stressCases, citedOutcome } from './cited.mjs'

const {values:flags} = parseArgs({options:{
  run:{type:'boolean'}, pilot:{type:'boolean'}, retry:{type:'boolean'},core:{type:'boolean'},
  continuation:{type:'boolean'},
  group:{type:'string',default:'development'}, arms:{type:'string',default:'native,v7'},
}})
const arms = flags.arms.split(',')
assert(arms.every(a=>['native','v7','current','compose','cited'].includes(a)) && new Set(arms).size===arms.length)
assert(!arms.includes('compose') || (!flags.core && !flags.continuation && arms.join(',')==='current,compose'))
assert(!arms.includes('cited') || (!flags.core && !flags.continuation && arms.join(',')==='current,cited'))
assert(Object.hasOwn(groups,flags.group) && (!flags.retry || flags.run))
assert(!flags.pilot || flags.run,'Pilot is a paid-run limit. Use no flag for the offline suite.')
assert(!flags.continuation || (!flags.run && !flags.core),'Continuation probes are offline only and require the full profile')
const study = groups[flags.group]
const hosts = Object.fromEntries(await Promise.all(arms.map(async a=>[a,await loadHost(a,!flags.core)])))
const trials = study.flatMap(item=>arms.map(arm=>({item,arm})))
const order = x=>hash(['office-1',x.item.id,x.arm])
trials.sort((a,b)=>order(a).localeCompare(order(b)))

if(!flags.run) {
  const wire = await offline(inspect,nextOffline)
  const requests = new Map()
  const counts = {}
  let sessions = 0
  try {
    for(const x of trials) {
      const {arm,item} = x
      if(flags.continuation) {
        if(!item.reply) continue
        for(const sim of ['tool','chat','reuse']) {
          const result = await run({...x,sim,scopeProbe:true},hosts[arm],wire.adapter)
          assert.deepEqual(result.ends,sim==='tool'?['completed']:['completed','completed'])
          assert.equal(result.via,sim==='tool'?'tool':'chat')
          assert.equal(result.http.length,2)
          const [first,last] = result.http
          assert.equal(first.complete,1)
          assert(last.answered)
          assert.equal(last.complete,sim==='chat'?0:sim==='tool' && arm!=='current'?2:1)
          const key = arm+item.family
          if(requests.has(key)) assert.equal(requests.get(key),first.request,'First request differs by future reply or action')
          requests.set(key,first.request)
          const type=arm+'/'+sim
          counts[type]??={sessions:0,originalsOnSecondRequest:last.complete}
          counts[type].sessions++
          sessions++
        }
        continue
      }
      const sim = item.id.endsWith('A') ? 'tool' : 'chat'
      const result = await run({...x,sim},hosts[arm],wire.adapter)
      assert.deepEqual(result.ends, sim==='chat' && item.reply ? ['completed','completed'] : ['completed'])
      assert.equal(result.http.length,item.reply?2:1)
      if(item.reply) {
        assert.equal(result.via,sim)
        assert(result.http[1].answered)
        const key = arm+item.family
        const input = result.http[0].request
        if(requests.has(key)) assert.equal(requests.get(key),input,'Initial wire inputs differ by future reply')
        requests.set(key,input)
      }
      if (arm==='cited' && result.via!=='chat') {
        const parsed=citedOutcome(result,item)
        assert.equal(parsed.status,'found')
        assert.equal(parsed.draft,'模拟成稿')
        assert.deepEqual(parsed.matches,item.reply?[['source'],['answer']]:[['source']])
      } else assert.equal(result.steps.at(-1).text,'模拟成稿')
    }
    if(flags.continuation) console.log(JSON.stringify({sessions,initialInputGroups:requests.size,counts},null,2))
    else console.log('Offline transport verified',trials.length,'sessions,',requests.size,'identical first-request pairs')
  } finally { wire.close() }
} else {
  if(arms.includes('current') && hosts.current.version===(await loadHost('v7',!flags.core)).version)
    throw Error('No change from v7 to evaluate')
  const directory = join(repo,'.tooling/translation-eval/office')
  mkdirSync(directory,{recursive:true,mode:0o700})
  const protocol = hash(['loop.mjs','run.mjs','compose.mjs','cited.mjs','../loop-v7/connection.mjs']
    .map(f=>readFileSync(join(import.meta.dirname,f),'utf8')))
  const signature = hash([protocol,study,arms.map(a=>[a,hosts[a].version])]).slice(0,12)
  const file = join(directory,[flags.group,...arms,signature].join('-'))
  const primary = file+'.jsonl'
  const output = flags.retry ? file+'-retry.jsonl' : primary
  const lock = openSync(file+'.lock','wx',0o600)
  const read = file=>existsSync(file) ? readFileSync(file,'utf8').split('\n').filter(Boolean).map(s=>JSON.parse(s)) : []
  try {
    const done = read(output)
    const failed = flags.retry ? read(primary).filter(r=>r.timeout || r.http.some(h=>h.status!==200)) : []
    for(const row of [...done,...failed]) {
      assert.equal(row.version,hosts[row.arm].version)
      assert.equal(row.input,hash(study.find(c=>c.id===row.id)))
    }
    const match = (row,x)=>row.id===x.item.id && row.arm===x.arm
    const stress = flags.pilot && !flags.retry && flags.group==='development' && arms.includes('cited')
    const queue = trials.filter(x=>!stress || (x.arm==='cited' && stressCases.includes(x.item.id)))
      .filter(x=>!flags.retry || failed.some(row=>match(row,x)))
      .filter(x=>!done.some(row=>match(row,x))).slice(0,flags.pilot?3:trials.length)
    console.log(output,queue.length,'pending')
    if(queue.length) {
      const live = connect({maxRequests:queue.length*budget,inspect})
      try {
        const worker = async ()=>{
          while(queue.length) {
            const x = queue.shift()
            const row = await run(x,hosts[x.arm],live.adapter)
            if(!row.http.length) { queue.length=0; throw Error('No request passed inspection') }
            appendFileSync(output,JSON.stringify({...row,protocol})+'\n',{mode:0o600})
            console.log(row.id,row.arm,row.http.map(h=>h.status??h.failure),row.ends,row.rejected,row.ms)
          }
        }
        const jobs = await Promise.allSettled(Array.from({length:flags.retry?1:2},worker))
        for(const job of jobs) if(job.status==='rejected') throw job.reason
      } finally { live.close() }
    }
  } finally {
    closeSync(lock)
    unlinkSync(file+'.lock')
  }
}
