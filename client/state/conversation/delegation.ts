import { delegationTool, readAgentBatch } from '../../../contracts/delegation.ts'
import type { ConversationMessage } from './contracts.ts'

type Call = {turn:number; step:number; callId:string; name:string}
type Result = {
  turn:number
  step:number
  message:{toolCallId:string; isError?:boolean}
  meta?:unknown
  error?:{code:string}
}

/** Keep a single stable row per call. Never parse the model's arguments or reply for evidence. */
export class DelegationRows {
  private turn?: number
  private readonly calls = new Map<string, {index:number; settled:boolean}>()
  constructor(private readonly rows: ConversationMessage[]) {}

  start(turn:number) {
    this.finish(false)
    this.turn = turn
  }

  call(seq:number, turnSeq:number, {turn,step,callId,name}:Call) {
    if (turn !== this.turn || name !== delegationTool || !callId) return
    const key = step + '/' + callId
    if (this.calls.has(key)) return
    this.calls.set(key, {index:this.rows.length, settled:false})
    this.rows.push({id:String(seq), turnSeq, role:'tool', text:'', toolCallId:callId, delegation:'pending'})
  }

  result({turn,step,message,meta,error}:Result) {
    if (turn !== this.turn) return false
    const call = this.calls.get(step + '/' + message.toolCallId)
    if (!call) return false
    if (!call.settled) {
      call.settled = true
      const {delegation:_, ...row} = this.rows[call.index]!
      const batch = message.isError === false && !error ? readAgentBatch(meta) : undefined
      this.rows[call.index] = error?.code === 'UNKNOWN_TOOL' ? row : {...row, delegation:batch ?? 'unconfirmed'}
    }
    return true
  }

  finish(aborted:boolean) {
    for (const {index} of this.calls.values()) {
      const row = this.rows[index]!
      if (row.delegation === 'pending' || row.delegation === 'unconfirmed') {
        this.rows[index] = {...row, delegation:aborted ? 'cancelled' : 'unconfirmed'}
      }
    }
    this.calls.clear()
  }
}
