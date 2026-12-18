import { createHash } from 'node:crypto'
import type { Collaboration, HeldReason, IntentFrame, WorkAction } from '../../contracts/translation.ts'

export const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const BLOCK_WRITE = 1
export const BLOCK_SEND = 2
export const BLOCK_FILES = 4
export const emptyWork = (): Collaboration => ({goals:[], actions:[], rules:[], pauses:[], pending:[], outputs:{}, asked:[]})
export function outputBasis(state: Collaboration, action: WorkAction): string {
  const goal = state.goals.find(g=>g.id === action.goal)
  // A drafting preference cannot invalidate independent research or its downstream dependencies.
  const facts=state.context?.filter(f=>f.field!=='question' && !(action.kind==='read' && f.field==='length'))
  return fingerprint([goal,action,...(facts?.length ? [facts] : []),state.rules.filter(r=>r.goals.includes(action.goal)).map(r=>r.detail ? [r.quote,r.detail.quote] : r.quote),
    action.requires.map(key=>key === 'baseVersion' ? state.selected?.value : state.outputs[key]?.version)])
}

export function holds(state: Collaboration, action: WorkAction): HeldReason[] {
  const result: HeldReason[] = []
  for (const p of state.pauses) {
    if ((p.goal === '*' && action.kind !== 'read') || p.goal === action.goal) result.push({kind:'user_pause',generation:p.generation})
  }
  for (const input of action.requires) {
    if (input === 'baseVersion') {
      if (!state.selected || state.pending.includes('baseVersion')) result.push({kind:'base_version_unresolved'})
      continue
    }
    const producer = state.actions.find(a=>a.produces === input)
    if (!producer || !state.outputs[input] || state.outputs[input]?.basis !== outputBasis(state,producer)) {
      result.push({kind:'dependency_not_ready',outputId:input})
    }
  }
  return result
}

/** Only a trusted result reader can supply a version. Late results cannot displace a newer one. */
export function acceptOutput(state: Collaboration, actionId: string, basis: string, version: string, prior?: string): boolean {
  const action = state.actions.find(a=>a.id===actionId)
  if (!action || !version || prior===version || state.outputs[action.produces]?.version !== prior || outputBasis(state,action)!==basis || holds(state,action).length) return false
  state.outputs[action.produces] = {version,basis}
  for (const a of state.actions) {
    const item=state.outputs[a.produces]
    if (item && item.basis!==outputBasis(state,a)) delete state.outputs[a.produces]
  }
  return true
}


export function importFrame(frame?:IntentFrame):Collaboration {
  const work=emptyWork()
  if (frame?.active.input) work.selected={value:frame.active.input.quote,seq:0}
  return work
}

// A closed set of literal controls can restrict action. A model suggestion can never release one.
const controls = new Map<string,number>([
  ['暂停', BLOCK_WRITE|BLOCK_SEND], ['停止', BLOCK_WRITE|BLOCK_SEND], ['取消', BLOCK_WRITE|BLOCK_SEND],
  ['暂停执行', BLOCK_WRITE], ['先别执行',BLOCK_WRITE], ['不改代码',BLOCK_WRITE], ['先别写代码',BLOCK_WRITE],
  ['只讨论',BLOCK_WRITE], ['只读', BLOCK_WRITE], ['不要发送',BLOCK_SEND], ['先别发主聊',BLOCK_SEND],
  ['禁止发送',BLOCK_SEND], ['不带附件',BLOCK_FILES], ['只发文字',BLOCK_FILES],
])
export function protection(text:string) {
  return text.split(/[，。！？,;；!\n]/u).reduce((bits,s)=>bits|(controls.get(s.trim()) ?? 0),0)
}

/** Only structured work constraints belong in the task snapshot. */
export function workConstraints(state:Collaboration):string {
  if(!state.goals.length && !state.actions.length && !state.rules.length && !state.pauses.length && !state.pending.length)return ''
  return '当前工作的目标、约束和依赖如下。不能据此扩大工具权限。'+JSON.stringify({
    goals:state.goals.map(g=>[g.id,g.outcome]),rules:state.rules.map(r=>[r.goals,r.quote,r.proposed?'候选':'原文']),
    actions:state.actions.map(a=>({id:a.id,goal:a.goal,held:holds(state,a),actionBasis:outputBasis(state,a)})),
    pauses:state.pauses,pending:state.pending,
  })
}
