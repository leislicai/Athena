import type { IntentChange, IntentFrame, WorkInput } from '../../contracts/translation.ts'
import { BLOCK_WRITE, BLOCK_SEND, protection } from './collaboration.ts'

/** Only a new explicit human command can remove a persisted restriction. */
export function advanceIntent(input:WorkInput, before?:IntentFrame): IntentChange | undefined {
  const active={...before?.active}
  const text=input.text.trim()
  const flags=protection(text)
  let changed=false
  for(const [key,mask,lift] of [['noCode',BLOCK_WRITE,['恢复执行','现在可以写代码','解除只读限制']],
      ['noSend',BLOCK_SEND,['解除禁止发送限制','解除禁止投递限制']]] as const) {
    if(flags & mask){
      active[key]={id:input.request+'/'+key,key,requestId:input.request,quote:text.slice(0,180)}
      changed=true
    } else if(active[key] && input.origin==='chat' && lift.some(s=>s===text)) {
      delete active[key]
      changed=true
    }
  }
  if (!changed) return
  return {frame:{revision:(before?.revision??0)+1,kind:before?.kind??'discuss',active,
    ...(before?.conditions ? {conditions:before.conditions} : {})},change:before?'update':'new',readOnly:!!active.noCode}
}

export function describeRequirements(frame:IntentFrame) {
  return JSON.stringify({active:Object.values(frame.active).map(v=>[v.key,v.quote]),conditions:frame.conditions?.map(c=>c.quote)})
}
