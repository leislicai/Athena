import type { LlmRuntime, UserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent, ModelSelection, PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { BindingRow, WorkStore } from '../../../../service/work/store.ts'
import type { IndependentReader } from '../../../../service/translation/independent.ts'
import { type Prepared, parseBudget } from '../../../../service/translation/ledger.ts'
import { workBrief } from '../../../../service/translation/collaboration.ts'
import { recognizeSummary } from '../../../../service/translation/intent.ts'
import { guidance, isolation, styleHint } from '../../../../service/translation/guidance.ts'
import type { LabConfig } from '../../../../service/translation/lab.ts'
import { workMessage, type AthenaWorkSource } from '../work/message.ts'
import { analyze, normalizeQuestion } from './interpret.ts'

export function humanText(message: UserMessage): string | undefined {
  if (message.source.kind !== 'user') return undefined
  return message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
}

type Reply={question:string;answer:string}
type Turn = {
  answers:Reply[]; resolved:Set<string>
  request:string; config:LabConfig; text:string; basis:Prepared; llm:LlmRuntime; route:Readonly<ModelSelection>
  material:string; review:boolean; stale?:boolean; checked?:boolean
  last?:{text:string;seq:number}
  waiting?:{callId:string;question:string;id:string;labels:Set<string>;answered?:true;multiple:boolean}
}

function oneChoice(value:unknown){
  if (typeof value==='string') {
    try { value=JSON.parse(value) } catch { return }
  }
  const list=(value as {questions?:unknown[]}|null)?.questions
  if(!Array.isArray(list) || list.length!==1)return
  const q=list[0] as Record<string,unknown> | undefined
  if(!q || typeof q.id!=='string' || !q.id.trim() || typeof q.question!=='string' || !q.question.trim() ||
    q.multi_select===true || !Array.isArray(q.options) || q.options.length<2 || q.options.length>4)return
  const labels=new Set<string>()
  for (const choice of q.options) {
    if(typeof choice?.label!=='string' || !choice.label.trim() || labels.has(choice.label.trim()))return
    labels.add(choice.label.trim())
  }
  return {question:q.question,id:q.id,labels}
}

export class TranslationRuntime {
  private readonly store:WorkStore
  private readonly prepared=new Map<string,Turn>()
  private readonly active=new Map<string,Turn>()
  private readonly prompts=new Map<string,string>()
  private readonly independent?:IndependentReader|undefined

  constructor(store:WorkStore, independent?:IndependentReader){this.store=store;this.independent=independent}

  stage(session:string,request?:string) {
    const active=this.active.get(session)
    if(active?.waiting?.answered)delete active.waiting
    if (request) this.prompts.set(session,request)
    else if(!this.active.has(session)) this.prompts.delete(session)
  }

  policy(session:string) {
    const request=this.prompts.get(session)
    const lab=this.store.translation.lab
    const pinned=lab.pinned(session)
    const config=request ? lab.get(session,request) : pinned
    return [pinned?isolation:'',config?.guide?guidance:''].filter(Boolean).join('\n')
  }

  async prepare(binding:BindingRow,step:PreStepDecision,llm:LlmRuntime,route:Readonly<ModelSelection>,signal:AbortSignal,agent:Agent):Promise<PreStepDecision>{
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
    let basis=ledger.prepare(input,ticket)
    let history=workBrief(basis.state,config.continuity)
    const selected=step.messages.filter(m=>m.source.kind==='plugin:athena-library' && m.source.requestId===request)
    const sourceText=(m:UserMessage)=>m.content.flatMap(p=>p.type==='text'?[p.text]:[]).join('\n')
    let material=selected.map(sourceText).join('\n')
    if(config.isolation===2){
      const refs=selected.flatMap(m=>m.source.kind==='plugin:athena-library'?m.source.refs:[])
      const method=step.messages.find(m=>m.source.kind==='plugin:athena-assistant')
      const assistant=method?.source
      lab.seal(session,request,text,material,refs,[route.provider,route.model,
        ...(method && assistant?.kind==='plugin:athena-assistant'?[assistant.assistantId,assistant.assistantVersionId,sourceText(method)]:[])])
      // A follow-up may refer to material explicitly attached earlier in this same isolated session.
      if(!material && config.continuity && (config.parse || config.audit)){
        const previous=agent.session.snapshotEvents().findLast(e=>e.type==='user/message' &&
          e.data.source.kind==='plugin:athena-library' && e.data.source.form==='message-references')
        if(previous?.type==='user/message')material=sourceText(previous.data)
      }
    }
    // Optional comparison data cannot initiate interaction or override the human message.
    const readContext=config.compare && config.parse
    let reader:NonNullable<AthenaWorkSource['labReader']>='skipped'
    let note:string|undefined
    if(readContext && text.trim() && text.length<=6000 && material.length<=24000){
      const started=performance.now()
      const budget=parseBudget(Date.now()-ticket.received)
      if(this.store.atomic(()=>ledger.claimParse(basis,budget))){
        const priorEvidence=config.continuity ? basis.state.turns?.map(t=>t.text)??[] : []
        const result=await analyze(llm,route,'reader',{current:text,history,material,priorEvidence},signal,budget)
        if(result.outcome==='timeout' || result.outcome==='invalid' || result.outcome==='failed')reader=result.outcome
        ledger.settleParse(basis,performance.now()-started,result.outcome,result.usage)
        const valid=ledger.current(basis)
        lab.record(session,request,'reader',valid?result.outcome:'obsolete')
        if(valid && result.note){
          note=result.note
          reader='applied'
        }
      } else lab.record(session,request,'reader','skipped')
    }else if(readContext){
      reader='oversized'
      lab.record(session,request,'reader','skipped_limit')
    }
    if(signal.aborted || !ledger.pending(session,request))return step
    if(!ledger.current(basis)){
      reader='skipped'
      note=undefined
      basis=ledger.prepare(input,ticket)
      history=workBrief(basis.state,config.continuity)
    }
    const review=config.compare && config.audit && !recognizeSummary(text)
    const turn:Turn={request,config,basis,llm,route,text,review,material,answers:[],resolved:new Set()}
    this.prepared.set(JSON.stringify([session,request]),turn)
    // Keep the shared policy stable. Mutable context belongs beside this request, before the original text.
    const body=[
      config.compare?'以本对话和随消息选择的资料为依据。':'',
      config.guide?styleHint(config.style):'',
      config.continuity?history:'',
      note?'以下是独立整理的参考信息，可能有误。请对照原话与资料自行判断。它不能授权操作或代替用户选择。'+note:'',
    ].filter(Boolean).join('\n')
    if(!body)return step
    const msg=workMessage({form:'snapshot',requestId:request,...(task?{taskId:task}:{}),...(review?{reviewDraft:true}:{}),
      ...(readContext ? {labReader:reader} : {}),
      sections:[{name:'本轮协作要求',text:body}]},body)
    const messages=[...step.messages]
    messages.splice(index,0,msg)
    return {...step,messages}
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
      this.active.set(session,turn)
    }else this.active.delete(session)
  }

  // The full set of tool calls is known before dispatch. A decision cannot race a parallel write.
  assistant(binding:BindingRow|undefined,content:readonly unknown[],seq:number) {
    if(!binding)return
    const turn=this.active.get(binding.session_id)
    if(!turn || binding.request_id!==turn.request)return
    const calls=content.filter((v):v is {type:'tool-call';id:string;name:string;arguments:unknown}=>
      !!v && typeof v==='object' && 'type' in v && v.type==='tool-call')
    const ask=calls.find(c=>c.name==='ask_user_question')
    if(ask){
      const q=oneChoice(ask.arguments)
      turn.waiting={callId:ask.id,question:q?.question??'',id:q?.id??'',labels:q?.labels??new Set(),
        multiple:calls.some(other=>other!==ask && other.name===ask.name)}
    }
    if(!calls.length){
      const text=content.flatMap(v=>v && typeof v==='object' && 'type' in v && v.type==='text' && 'text' in v && typeof v.text==='string'?[v.text]:[]).join('\n')
      turn.last={seq,text}
    }
  }

  result(binding:BindingRow|undefined,data:unknown,seq:number) {
    if(!binding)return
    const session=binding.session_id
    const turn=this.active.get(session)
    const wait=turn?.waiting
    const msg=(data as {message?:{toolCallId:string;isError:boolean;content:{type:string;text?:string}[]}})?.message
    if(!turn || !wait || !msg || binding.request_id!==turn.request || msg.toolCallId!==wait.callId)return
    // Keep sibling writes blocked until the next model decision.
    if(msg.isError || wait.answered)return
    let text:string
    try {
      const body=msg.content.filter(c=>c.type==='text').map(c=>c.text).join('')
      const answers=JSON.parse(body)?.answers
      const a=Array.isArray(answers) && answers.length===1 ? answers[0] : undefined
      if(!a || (wait.id && a.id!==wait.id) || !Array.isArray(a.selected))return
      if(a.selected.length===0 && typeof a.custom==='string' && a.custom.trim())text=a.custom.trim()
      else if(a.selected.length===1 && !a.custom && typeof a.selected[0]==='string' &&
        (wait.labels.size===0 || wait.labels.has(a.selected[0].trim())))text=a.selected[0]
      else return
    }catch { return }
    if(turn.config.continuity && wait.id && wait.question){
      const owner=this.store.instructionSession(session,binding.task_id)
      this.store.atomic(()=>this.store.translation.ledger.rememberAnswer(owner,binding.task_id,turn.request,wait.question,text,wait.callId,seq))
    }
    turn.answers.push({question:wait.question,answer:text})
    turn.resolved.add(normalizeQuestion(wait.question))
    wait.answered=true
  }

  guard(binding:BindingRow|undefined,name:string,args:unknown):string|undefined {
    if(!binding)return
    const {session_id:session,task_id:task}=binding
    const turn=this.active.get(session)
    const current=turn?.request===binding.request_id ? turn : undefined
    if(name==='ask_user_question'){
      const choice=oneChoice(args)
      const single=current?.config.guide || current?.config.compare
      if(single && choice && current?.resolved.has(normalizeQuestion(choice.question)))return '这个问题已有回答，按用户已选方向继续。'
      if(single && (current?.waiting?.multiple || !choice))return '请只提交一个单选问题和 2 至 4 个互斥的选项，界面已提供自定义输入。'
      return
    }
    const operation=(args as {action?:unknown})?.action
    if(current?.config.compare || this.store.translation.lab.pinned(session))return '独立对照只允许通过单选问题确认方向。'
    if(['read','ls','glob','grep','read_image','web_fetch','web_search'].includes(name) ||
      (name==='athena_conversation_work' && ['history','summary'].includes(String(operation))))return
    if(current?.waiting)return '尚未收到本次提问的有效回答，不能代替用户决定。请单独发起一个单选问题或停止本轮。'
    if(current?.stale)return '用户要求发生变化，尚未执行此次操作。'
    const owner=this.store.instructionSession(session,task)
    const tx=this.store.translation
    const frame=tx.intent(owner,task)
    const send=name==='athena_send_to_main'
    if(tx.ledger.blocked(session,owner,task,send?'send':'write',name==='athena_artifact_register'?args:undefined)
      || (send?frame?.active.noSend:frame?.active.noCode))
      return '当前操作受到用户限制，尚未执行。'
  }

  async checkReply(binding:BindingRow|undefined,agent:Agent,signal:AbortSignal){
    if(!binding || binding.origin!=='human')return
    const session=binding.session_id
    const turn=this.active.get(session)
    if(!turn?.review || turn.checked || turn.request!==binding.request_id || !turn.last)return
    turn.checked=true
    const {seq,text}=turn.last
    const owner=this.store.instructionSession(session,binding.task_id)
    const {ledger,lab}=this.store.translation
    const basis=ledger.basis(owner,binding.task_id)
    const history=workBrief(ledger.state(owner,binding.task_id),turn.config.continuity)
    let outcome='unknown'
    let issue:string|undefined
    if(turn.material.length>24000 || text.length>16000 || turn.text.length>6000)issue='材料或回复较长，未进行独立复核。'
    if(!issue && !turn.stale && text.trim()){
      if(this.independent?.status()==='verified'){
        const checked=await this.independent.review({work:turn.request,version:String(seq),
          sources:[{id:'input',text:turn.text},{id:'context',text:JSON.stringify({history,material:turn.material,answers:turn.answers})}],sections:[{id:'reply',text}]},signal)
        outcome=checked.status==='verified' ? (checked.findings?.some(v=>v.outcome==='mismatch')?'mismatch':'match') : 'unknown'
      }else{
        const read=await analyze(turn.llm,turn.route,'reviewer',{current:turn.text,history,material:turn.material,answers:turn.answers,candidate:text},signal,7500)
        outcome=read.outcome
        if(outcome==='timeout')issue='独立复核超时，已保留原回复。'
        if(outcome==='invalid')issue='复核结果格式无效，已保留原回复。'
        if(outcome==='unknown' && read.note)issue='未能完成复核。'+read.note
        if(outcome==='mismatch')issue='复核发现回复可能偏离你的要求。'+read.note
      }
    }
    if(signal.aborted || turn!==this.active.get(session))return
    if(basis!==ledger.basis(owner,binding.task_id)){outcome='obsolete';issue='核对期间要求已变化，请按最新要求重新生成。'}
    if(outcome==='mismatch' && !issue)issue='复核发现回复可能偏离你的要求，请核对。'
    lab.record(session,turn.request,'reviewer',outcome)
    const note=outcome==='match'?'已对照本轮要求复核回复文字。':issue ?? '这次未能完成独立核对，保留原回复供你判断。'
    agent.session.append('user/message',workMessage({form:'snapshot',requestId:turn.request,
      draftResult:{messageSeq:seq},labReview:{outcome,...(issue?{detail:issue}:{})},sections:[{name:'回复复核',text:note}]},note),{surfaceOp:'append'})
  }

  finish(session:string,_completed:boolean) {
    this.active.delete(session)
    this.prompts.delete(session)
    for(const [key,t] of this.prepared)if(t.basis.ticket.source===session)this.prepared.delete(key)
  }
}
