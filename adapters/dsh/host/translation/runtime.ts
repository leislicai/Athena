import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { EpochHeader } from '@deepseek-ai/dsh-session/types'
import type { BindingRow, WorkStore } from '../../../../service/work/store.ts'
import type { Prepared } from '../../../../service/translation/ledger.ts'
import { guidance, isolation, styleHint } from '../../../../service/translation/guidance.ts'
import type { LabConfig } from '../../../../service/translation/lab.ts'
import { delegationDecision, delegationGuidance } from '../../../../service/delegation/assignments.ts'
import { workMessage } from '../work/message.ts'
import { ClarificationRecovery } from './recovery.ts'
import { canDraft, draftAnswer, unknownAnswer, singleQuestion, submittedResponse, questionKey, type QuestionDecision, type SingleChoice } from '../../../../contracts/clarification.ts'

export function humanText(message: UserMessage): string | undefined {
  if (message.source.kind !== 'user') return undefined
  return message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
}

// Do not merge unrelated facts when a model reuses a generic id. A stable decision id
// plus the same choice set survives rewording and reordering.
function identityOf(question: SingleChoice) {
  const options = [...question.labels].sort().map(label => [label, questionKey(question.descriptions.get(label) ?? '')])
  const text = questionKey(question.question).replace(/[\s?？。]+$/u, '')
  return {
    exact: JSON.stringify(['text', text, options]),
    alias: options.length ? JSON.stringify(['choice', question.id, options]) : undefined,
  }
}

type Turn = {
  resolved:Set<string>
  /** Failed or missing answers survive subsequent, unrelated tool calls. */
  unanswered:Set<string>
  comparisonInput?:string
  recovery?:ClarificationRecovery
  drafts:number; effects:AbortController; resume?:boolean
  chatOnly?:QuestionDecision['chatOnly']
  request:string; config:Pick<LabConfig,'guide'|'compare'>; stale?:boolean
  waiting?:{callId:string; choice:SingleChoice|undefined; multiple:boolean; resolved:boolean}
}

function deferredLimit(turn: Turn, choice: SingleChoice) {
  return turn.config.guide && turn.drafts >= 2 && choice.id.startsWith('draft-') && canDraft(choice.id,choice.labels.size)
}

// Do not offer a host action as a model-authored option. Leave historical
// replay unchanged and require a successful custom response at execution.
function reservedOption(choice:SingleChoice) {
  return [draftAnswer.zh,draftAnswer.en,unknownAnswer.zh,unknownAnswer.en].some(label=>choice.labels.has(label))
}

function continuationNote(turn:Turn) {
  if(turn.chatOnly==='unknown')return '用户没有提供所问事实。只在聊天中简要整理已知内容、仍缺的信息及因此无法确定的结果。材料未注明只能说明无法确认，不能断言尚未发生或不存在。不猜测，不提问，不索取补充，不执行操作。按用户原始请求明确指定的语言回复，未指定时沿用用户原话的语言。界面按钮和本条提示的语言不决定回复语言。'
  if(turn.chatOnly==='draft')return '用户只要聊天草稿。未知处留空，不代选、不再追问、不执行操作。'
  if(turn.unanswered.size)return '刚才的回答只适用于对应问题。此前仍有提问未收到有效回答。如需继续，请单独重试原题并保留原选项，或给出已知部分并说明缺口。'
  return '刚才的问题已有回答。结合工具返回的实际回答完成原任务，遵守原输出格式，不要重复提问。'
}

function repeatOf(turn: Turn, key: ReturnType<typeof identityOf>) {
  // An ID reused by another question cannot suppress the retry of a missing answer.
  if (!(turn.config.guide || turn.config.compare) || turn.unanswered.has(key.exact)) return
  if (turn.resolved.has(key.exact)) return 'exact'
  if (key.alias !== undefined && turn.resolved.has(key.alias)) return 'alias'
}

export class TranslationRuntime {
  private readonly store:WorkStore
  private readonly prepared=new Map<string,Turn & {basis:Prepared}>()
  private readonly active=new Map<string,Turn>()
  private readonly prompts=new Map<string,string>()

  constructor(store:WorkStore){this.store=store}

  stage(session:string,request?:string) {
    const active=this.active.get(session)
    if(active?.waiting?.resolved)delete active.waiting
    if (request) this.prompts.set(session,request)
    else if(!this.active.has(session)) this.prompts.delete(session)
  }

  policy(session:string) {
    const request=this.prompts.get(session)
    const lab=this.store.translation.lab
    const pinned=lab.pinned(session)
    const config=request ? lab.get(session,request) : pinned
    return [pinned?isolation:'',config?.guide?guidance:'',request && !pinned && config?.agents ? delegationGuidance : ''].filter(Boolean).join('\n')
  }

  /** The prompt is staged before tool resolution and cleared on turn end. */
  agentRequest(session:string) {
    const request = this.prompts.get(session)
    return request && this.store.translation.lab.get(session,request).agents ? request : undefined
  }

  prepare(binding:BindingRow,step:PreStepDecision):PreStepDecision {
    if(step.kind!=='enter' || binding.origin!=='human')return step
    const index=step.messages.findLastIndex(m=>m.source.kind==='user')
    const human=step.messages[index]
    const {session_id:session,request_id:request,task_id:task}=binding
    if(!human || human.source.kind!=='user' || !('rpcId' in human.source) || human.source.rpcId!==request)return step
    const owner=this.store.instructionSession(session,task)
    const text=humanText(human)!
    const input={session,owner,task,request,text,origin:'chat' as const}
    const {ledger,lab}=this.store.translation
    const ticket=this.store.atomic(()=>ledger.receive(input))
    if(ticket.status!=='queued')return step
    const config=this.store.atomic(()=>lab.capture(session,request,text,[]))
    const basis=ledger.prepare(input,ticket)
    let comparisonInput:string|undefined
    if(config.isolation===2){
      const selected=step.messages.filter(m=>m.source.kind==='plugin:athena-library' && m.source.requestId===request)
      const sourceText=(m:UserMessage)=>m.content.flatMap(p=>p.type==='text'?[p.text]:[]).join('\n')
      const material=selected.map(sourceText).join('\n')
      const refs=selected.flatMap(m=>m.source.kind==='plugin:athena-library'?m.source.refs:[])
      const methods=step.messages.flatMap(m=>m.source.kind==='plugin:athena-assistant'
        ? [[m.source.assistantId,m.source.assistantVersionId,sourceText(m)]] : [])
      const parts=human.content.flatMap(part=>part.type==='text'?[part.text]:[])
      const input=lab.prepareInput(session,request,parts,material,refs,methods)
      // A merged inbox or non-text payload cannot be represented by this comparison.
      if(parts.length===human.content.length && step.messages.filter(m=>m.source.kind==='user').length===1)
        comparisonInput=input
    }
    const turn={request,config,basis,drafts:0,effects:new AbortController(),resolved:new Set<string>(),unanswered:new Set<string>(),
      ...(comparisonInput && {comparisonInput})}
    this.prepared.set(JSON.stringify([session,request]),turn)
    // Keep the shared policy stable. Mutable context belongs beside this request, before the original text.
    const body=[
      config.compare?'以本对话和随消息选择的资料为依据。':'',
      config.guide && config.style ? styleHint(config.style) : '',
      config.agents && !config.compare ? delegationDecision : '',
    ].filter(Boolean).join('\n')
    if(!body)return step
    const msg=workMessage({form:'snapshot',requestId:request,...(task?{taskId:task}:{}),
      sections:[{name:'本轮协作要求',text:body}]},body)
    const messages=[...step.messages]
    messages.splice(index,0,msg)
    return {...step,messages}
  }

  /** In the ordinary loop the answer remains only in the authenticated tool result. */
  resume(binding:BindingRow,step:PreStepDecision):PreStepDecision {
    const turn=this.active.get(binding.session_id)
    if(step.kind!=='enter' || !turn?.resume || turn.request!==binding.request_id)return step
    delete turn.resume
    const text=continuationNote(turn)
    const note=workMessage({form:'snapshot',requestId:turn.request,
      sections:[{name:'澄清后继续',text}]},text)
    return {...step,messages:[...step.messages,note]}
  }

  /** Consume exact replacement provenance, never a model's account of what was answered. */
  checkpoint(session: string, replaced: readonly number[]) {
    this.active.get(session)?.recovery?.checkpoint(replaced)
  }

  snapshot(session: string, id: string, seq: number) {
    this.active.get(session)?.recovery?.admitted(id, seq)
  }

  restore(binding: BindingRow, step: PreStepDecision): PreStepDecision {
    const turn = this.active.get(binding.session_id)
    if (step.kind !== 'enter' || !turn || (!turn.resolved.size && !turn.chatOnly) || turn.request !== binding.request_id || turn.stale) return step
    const note = turn.recovery?.prepare(turn.request)
    return note ? { ...step, messages: [...step.messages, note] } : step
  }

  admitted(binding:BindingRow,text:string) {
    const {session_id:session,request_id:request,task_id:task}=binding
    const key=JSON.stringify([session,request])
    const turn=this.prepared.get(key)
    this.prepared.delete(key)
    if(binding.origin!=='human' || binding.user_seq===null)return
    const input={session,request,task,owner:this.store.instructionSession(session,task),text,origin:'chat' as const}
    const ledger=this.store.translation.ledger
    const result=this.store.atomic(()=>ledger.admit(input,turn?.basis))
    if(result.status==='duplicate')return
    if(turn){
      turn.stale=result.stale
      turn.recovery=new ClarificationRecovery(binding.user_seq,text)
      this.active.set(session,turn)
    }else this.active.delete(session)
  }

  /** The initial header follows admission and includes the adapter's effective controls. */
  header(session:string,header:EpochHeader) {
    const turn=this.active.get(session)
    if(!turn?.comparisonInput)return
    this.store.translation.lab.seal(session,turn.request,turn.comparisonInput,header.config,header.tools ?? [])
    delete turn.comparisonInput
  }

  /** The signal follows an already queued action even after the turn is released. */
  effectSignal(binding:BindingRow) {
    const turn=this.active.get(binding.session_id)
    return turn?.request===binding.request_id ? turn.effects.signal : undefined
  }

  // The full set of tool calls is known before dispatch. A decision cannot race a parallel write.
  assistant(binding:BindingRow|undefined,content:readonly unknown[]) {
    if(!binding)return
    let turn=this.active.get(binding.session_id)
    const calls=content.filter((v):v is {type:'tool-call';id:string;name:string;arguments:unknown}=>
      !!v && typeof v==='object' && 'type' in v && v.type==='tool-call')
    const ask=calls.find(c=>c.name==='ask_user_question')
    if(ask){
      // A continuation can ask independently of the originating human turn. Its
      // response must fence effects too, without admitting a synthetic user message.
      if(!turn || binding.request_id!==turn.request){
        turn={request:binding.request_id,config:{guide:false,compare:false},drafts:0,
          effects:new AbortController(),resolved:new Set(),unanswered:new Set()}
        this.active.set(binding.session_id,turn)
      }
      const choice=singleQuestion(ask.arguments)
      // Results refer to calls by ID. Even a read cannot share the question's
      // ID in this step, or its contents could be mistaken for a user answer.
      const multiple=calls.some(other=>other!==ask && (other.name===ask.name || other.id===ask.id))
      const identity=choice && identityOf(choice)
      const repeated=!!identity && !!repeatOf(turn,identity)
      // Only actual single questions can require a later answer. An unsupported
      // batch, a suppressed repeat, or a capped draft never reaches the panel.
      if(choice && identity && !multiple && !repeated && !reservedOption(choice) && !deferredLimit(turn,choice))
        turn.unanswered.add(identity.exact)
      turn.waiting={
        callId:ask.id, choice, multiple,
        // A repeated question is rejected by guard, but still fences sibling writes until the next step.
        resolved:repeated,
      }
    }
  }

  result(binding:BindingRow|undefined,data:unknown,seq:number) {
    if(!binding)return
    const session=binding.session_id
    const turn=this.active.get(session)
    const wait=turn?.waiting
    const result=data as {error?:unknown;message?:{toolCallId:string;isError:boolean;content:{type:string;text?:string}[]}}|undefined
    const msg=result?.message
    if(!turn || !wait?.choice || wait.multiple || wait.resolved || binding.request_id!==turn.request ||
       !msg || result?.error || msg.isError!==false || msg.toolCallId!==wait.callId)return
    if(!Array.isArray(msg.content) || reservedOption(wait.choice))return
    const response=submittedResponse(wait.choice,msg.content.filter(c=>c.type==='text').map(c=>c.text).join(''))
    if(!response)return
    const {answer:text,optionDescription,chatOnly}=response.decision
    if(chatOnly){
      // The question remains unresolved. No approval, fact or choice is derived.
      turn.chatOnly=chatOnly
      turn.recovery?.chatOnly(seq,wait.choice.question,text)
      turn.effects.abort()
    }else{
      turn.recovery?.answer(seq,wait.choice.question,text,optionDescription)
      const identity=identityOf(wait.choice)
      turn.unanswered.delete(identity.exact)
      turn.resolved.add(identity.exact)
      if(identity.alias)turn.resolved.add(identity.alias)
      if(canDraft(wait.choice.id,wait.choice.labels.size) && wait.choice.id.startsWith('draft-'))turn.drafts++
    }
    turn.resume=turn.config.guide || turn.effects.signal.aborted
    // Release only at the next model decision. Another tool in this batch did not see the answer.
    wait.resolved=true
  }

  guard(binding:BindingRow|undefined,name:string,args:unknown):string|undefined {
    if(!binding)return
    const {session_id:session,task_id:task}=binding
    const turn=this.active.get(session)
    const current=turn?.request===binding.request_id ? turn : undefined
    if(current?.chatOnly==='unknown')return '用户尚不确定，只在聊天中说明已知内容和缺口。不再提问或执行工具。'
    if(current?.effects.signal.aborted)return '用户只要聊天草稿，不再提问或执行工具。请直接给出已知部分。'
    if(name==='ask_user_question'){
      const choice=singleQuestion(args)
      if(current?.waiting?.multiple)return '请单独提出一个问题，并等待回答。'
      if(!choice)return '每次只问一件事。填写事实请省略 options，单选请给 2 至 4 个互斥选项，界面自带其他输入。'
      if(reservedOption(choice))return '请只列出真实候选，不要把界面自带的操作当成选项。'
      const repeat=current && repeatOf(current,identityOf(choice))
      if(repeat==='exact')return '这个问题已有回答，请根据实际回答继续。'
      if(repeat==='alias')return '该编号和选项已用过，但题面不同。若是另一件事，请换用新编号单独提问，不能套用先前的回答。若只是改写，请沿用原答。'
      if(current && deferredLimit(current,choice))
        return '可推迟的选择已问过两次。请给出能确定的部分，未知处留空。'
      return
    }
    const operation=(args as {action?:unknown})?.action
    if(current?.config.compare || this.store.translation.lab.pinned(session))return '独立对照只允许通过提问确认信息。'
    if(['read','ls','glob','grep','read_image','web_fetch','web_search'].includes(name) ||
      (name==='athena_conversation_work' && ['history','summary'].includes(String(operation))))return
    if(current?.waiting)return '尚未收到本次提问的有效回答，不能代替用户决定。请单独发起一个问题或停止本轮。'
    if(current?.unanswered.size)return '此前仍有提问未收到有效回答，其他问题的回答不能代替。请单独重试原题并保留原选项，或给出已知部分并说明缺口。'
    if(current?.stale)return '用户要求发生变化，尚未执行此次操作。'
    const owner=this.store.instructionSession(session,task)
    const tx=this.store.translation
    const frame=tx.intent(owner,task)
    const send=name==='athena_send_to_main'
    if(tx.ledger.blocked(session,owner,task,send?'send':'write',name==='athena_artifact_register'?args:undefined)
      || (send?frame?.active.noSend:frame?.active.noCode))
      return '当前操作受到用户限制，尚未执行。'
  }

  finish(session:string,completed:boolean) {
    if(!completed)this.active.get(session)?.effects.abort()
    this.active.delete(session)
    this.prompts.delete(session)
    for(const [key,t] of this.prepared)if(t.basis.ticket.source===session)this.prepared.delete(key)
  }
}
