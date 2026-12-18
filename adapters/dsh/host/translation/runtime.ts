import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { ModelSelection, PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { BindingRow, WorkStore } from '../../../../service/work/store.ts'
import type { Prepared } from '../../../../service/translation/ledger.ts'
import { workBrief } from '../../../../service/translation/collaboration.ts'
import { guidance, isolation, styleHint } from '../../../../service/translation/guidance.ts'
import type { LabConfig } from '../../../../service/translation/lab.ts'
import { workMessage } from '../work/message.ts'
import { singleChoice, submittedAnswer, questionKey, type SingleChoice } from '../../../../contracts/clarification.ts'

export function humanText(message: UserMessage): string | undefined {
  if (message.source.kind !== 'user') return undefined
  return message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
}

type Turn = {
  resolved:Set<string>
  request:string; config:LabConfig; basis:Prepared; stale?:boolean
  waiting?:{callId:string; choice:SingleChoice|undefined; multiple:boolean; resolved:boolean}
}

export class TranslationRuntime {
  private readonly store:WorkStore
  private readonly prepared=new Map<string,Turn>()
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
    return [pinned?isolation:'',config?.guide?guidance:''].filter(Boolean).join('\n')
  }

  prepare(binding:BindingRow,step:PreStepDecision,route:Readonly<ModelSelection>):PreStepDecision {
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
    if(config.isolation===2){
      const selected=step.messages.filter(m=>m.source.kind==='plugin:athena-library' && m.source.requestId===request)
      const sourceText=(m:UserMessage)=>m.content.flatMap(p=>p.type==='text'?[p.text]:[]).join('\n')
      const material=selected.map(sourceText).join('\n')
      const refs=selected.flatMap(m=>m.source.kind==='plugin:athena-library'?m.source.refs:[])
      const method=step.messages.find(m=>m.source.kind==='plugin:athena-assistant')
      const assistant=method?.source
      lab.seal(session,request,text,material,refs,[route.provider,route.model,
        ...(method && assistant?.kind==='plugin:athena-assistant'?[assistant.assistantId,assistant.assistantVersionId,sourceText(method)]:[])])
    }
    const turn:Turn={request,config,basis,resolved:new Set()}
    this.prepared.set(JSON.stringify([session,request]),turn)
    // Keep the shared policy stable. Mutable context belongs beside this request, before the original text.
    const body=[
      config.compare?'以本对话和随消息选择的资料为依据。':'',
      config.guide && config.personalize ? styleHint(config.style) : '',
      config.continuity ? workBrief(basis.state) : '',
    ].filter(Boolean).join('\n')
    if(!body)return step
    const msg=workMessage({form:'snapshot',requestId:request,...(task?{taskId:task}:{}),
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
  assistant(binding:BindingRow|undefined,content:readonly unknown[]) {
    if(!binding)return
    const turn=this.active.get(binding.session_id)
    if(!turn || binding.request_id!==turn.request)return
    const calls=content.filter((v):v is {type:'tool-call';id:string;name:string;arguments:unknown}=>
      !!v && typeof v==='object' && 'type' in v && v.type==='tool-call')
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
    const text=submittedAnswer(wait.choice,msg.content.filter(c=>c.type==='text').map(c=>c.text).join(''))
    if(!text)return
    const {question}=wait.choice
    if(turn.config.continuity){
      const owner=this.store.instructionSession(session,binding.task_id)
      this.store.atomic(()=>this.store.translation.ledger.rememberAnswer(owner,binding.task_id,turn.request,question,text,wait.callId,seq))
    }
    turn.resolved.add(questionKey(question))
    // Release only at the next model decision. Another tool in this batch did not see the answer.
    wait.resolved=true
  }

  guard(binding:BindingRow|undefined,name:string,args:unknown):string|undefined {
    if(!binding)return
    const {session_id:session,task_id:task}=binding
    const turn=this.active.get(session)
    const current=turn?.request===binding.request_id ? turn : undefined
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

  finish(session:string,_completed:boolean) {
    this.active.delete(session)
    this.prompts.delete(session)
    for(const [key,t] of this.prepared)if(t.basis.ticket.source===session)this.prepared.delete(key)
  }
}
