import type { LlmRuntime, UserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent, ModelSelection, PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { BindingRow, WorkStore } from '../../../../service/work/store.ts'
import type { IndependentReader } from '../../../../service/translation/independent.ts'
import { type Prepared, parseBudget } from '../../../../service/translation/ledger.ts'
import { workBrief } from '../../../../service/translation/collaboration.ts'
import { recognizeSummary } from '../../../../service/translation/intent.ts'
import { guidance, isolation, styleHint } from '../../../../service/translation/guidance.ts'
import { deliveryBrief } from '../../../../service/translation/delivery.ts'
import { Submission, deliveryPolicy, submitName } from './submission.ts'
import { isDeliveryGroup, type LabConfig } from '../../../../service/translation/lab.ts'
import { workMessage, type AthenaWorkSource } from '../work/message.ts'
import { analyze } from './interpret.ts'
import { singleChoice, submittedAnswer, questionKey, type SingleChoice } from '../../../../contracts/clarification.ts'

export function humanText(message: UserMessage): string | undefined {
  if (message.source.kind !== 'user') return undefined
  return message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
}

type Reply={question:string;answer:string}
type Turn = {
  answers:Reply[]; resolved:Set<string>
  request:string; config:LabConfig; text:string; basis:Prepared; llm:LlmRuntime; route:Readonly<ModelSelection>
  material:string; review:boolean; stale?:boolean; checked?:boolean
  submission?:Submission
  last?:{text:string;seq:number}
  waiting?:{callId:string; choice:SingleChoice|undefined; multiple:boolean; resolved:boolean}
}

export class TranslationRuntime {
  private readonly store:WorkStore
  private readonly prepared=new Map<string,Turn>()
  private readonly active=new Map<string,Turn>()
  private readonly prompts=new Map<string,string>()
  private readonly independent?:IndependentReader|undefined

  constructor(store:WorkStore, independent?:IndependentReader){this.store=store;this.independent=independent}

  submission(binding?:BindingRow) {
    if(!binding)return
    const turn=this.active.get(binding.session_id)
    if(turn?.request===binding.request_id && !turn.stale && !turn.waiting && !turn.checked)return turn.submission
  }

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
    return [pinned?isolation:'',config?.guide?guidance:'',isDeliveryGroup(config)?deliveryPolicy:''].filter(Boolean).join('\n')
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
    if(isDeliveryGroup(config))turn.submission=new Submission()
    this.prepared.set(JSON.stringify([session,request]),turn)
    // Keep the shared policy stable. Mutable context belongs beside this request, before the original text.
    const body=[
      config.compare?'以本对话和随消息选择的资料为依据。':'',
      config.guide?styleHint(config.style):'',
      config.continuity?history:'',
      turn.submission?deliveryBrief(basis.state.delivery):'',
      note?'以下是独立整理的参考信息，可能有误。请对照原话与资料自行判断。它不能授权操作或代替用户选择。'+note:'',
    ].filter(Boolean).join('\n')
    if(!body)return step
    const msg=workMessage({form:'snapshot',requestId:request,...(task?{taskId:task}:{}),...(review || turn.submission?{reviewDraft:true}:{}),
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
    turn.submission?.begin(seq,calls)
    const ask=calls.find(c=>c.name==='ask_user_question')
    if(ask){
      const choice=singleChoice(ask.arguments)
      turn.waiting={
        callId:ask.id, choice,
        multiple:calls.some(other=>other!==ask && other.name===ask.name),
        // A repeated question is rejected by guard, but still fences sibling writes until the next step.
        resolved:!!choice && turn.resolved.has(questionKey(choice.question)),
      }
    }
    if(!calls.length){
      const text=content.flatMap(v=>v && typeof v==='object' && 'type' in v && v.type==='text' && 'text' in v && typeof v.text==='string'?[v.text]:[]).join('\n')
      if(turn.submission)turn.submission.candidate={seq,body:text}
      else turn.last={seq,text}
    }
  }

  result(binding:BindingRow|undefined,data:unknown,seq:number) {
    if(!binding)return
    const session=binding.session_id
    const turn=this.active.get(session)
    const wait=turn?.waiting
    const result=data as {error?:unknown;message?:{toolCallId:string;isError:boolean;content:{type:string;text?:string}[]}}|undefined
    const msg=result?.message
    if(msg && turn?.request===binding.request_id)turn.submission?.result(msg.toolCallId,msg.isError===false && !result?.error)
    if(!turn || !wait?.choice || wait.multiple || wait.resolved || binding.request_id!==turn.request ||
       !msg || result?.error || msg.isError!==false || msg.toolCallId!==wait.callId)return
    const text=submittedAnswer(wait.choice,msg.content.filter(c=>c.type==='text').map(c=>c.text).join(''))
    if(!text)return
    const {question}=wait.choice
    if(turn.config.continuity){
      const owner=this.store.instructionSession(session,binding.task_id)
      this.store.atomic(()=>this.store.translation.ledger.rememberAnswer(owner,binding.task_id,turn.request,question,text,wait.callId,seq))
    }
    turn.answers.push({question,answer:text})
    turn.resolved.add(questionKey(question))
    // Release only at the next model decision. Another tool in this batch did not see the answer.
    wait.resolved=true
  }

  guard(binding:BindingRow|undefined,name:string,args:unknown):string|undefined {
    if(!binding)return
    const {session_id:session,task_id:task}=binding
    const turn=this.active.get(session)
    const current=turn?.request===binding.request_id ? turn : undefined
    if(name===submitName)return this.submission(binding) ? undefined : '当前回合不能提交交付对照正文。'
    if(name==='ask_user_question'){
      const choice=singleChoice(args)
      const single=current?.config.guide || current?.config.compare
      if(single && choice && current?.resolved.has(questionKey(choice.question)))return '这个问题已有回答，按用户已选方向继续。'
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

  private releaseSubmission(turn:Turn,binding:BindingRow,agent:Agent,signal:AbortSignal) {
    const submission=turn.submission!
    const candidate=submission.candidate
    if(signal.aborted || turn.checked || !candidate)return
    const {session_id:session,task_id:task}=binding
    const {ledger}=this.store.translation
    const owner=this.store.instructionSession(session,task)
    const input={request:turn.request,text:turn.text,answers:turn.answers,previous:turn.basis.state.delivery}
    const blocked=turn.stale || !!turn.waiting
    const verdict=blocked ? {} : submission.check.assess(input,candidate)
    if(verdict.retry){
      submission.repair(agent,input,verdict.retry)
      return
    }
    const intent=submission.check.intent
    const stale=blocked || (intent && !this.store.atomic(()=>ledger.commitDelivery(session,turn.request,owner,task,intent)))
    const issue=stale?'要求已变化或选择尚未完成，这次草稿未交付。'
      : !candidate.body.trim()?'没有收到可交付的正文。':undefined
    const warning=verdict.issue ? (intent && candidate.callId
      ? '修正后仍有要求未满足，已保留草稿。'+verdict.issue
      : '未能核对本轮要求，已保留草稿。') : undefined
    const count=intent?.rules.filter(rule=>rule.test!=='meaning').length ?? 0
    const detail=warning ?? (count ? '已核对 '+count+' 项格式或原文要求' : '未提取到可自动核对的要求')
      +(submission.check.retried ? ' · 已修正一次' : '')
    const note=issue ?? warning ?? '已交付本轮正文。'
    turn.checked=true
    agent.session.append('user/message',workMessage({form:'snapshot',requestId:turn.request,
      draftResult:{messageSeq:candidate.seq,...(issue?{issue}:{}),
        ...(candidate.callId?{submission:{callId:candidate.callId,text:issue?'':candidate.body}}:{})},
      ...(!issue?{labReview:{outcome:warning?'unverified':'delivery',detail}}:{}),
      sections:[{name:'交付状态',text:note}]},note),{surfaceOp:'append'})
  }

  async checkReply(binding:BindingRow|undefined,agent:Agent,signal:AbortSignal){
    if(!binding || binding.origin!=='human')return
    const session=binding.session_id
    const turn=this.active.get(session)
    if(turn?.submission && turn.request===binding.request_id)return this.releaseSubmission(turn,binding,agent,signal)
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
