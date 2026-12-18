import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { submitName } from '../../../../contracts/visibility.ts'
import { DeliveryCheck, type DeliveryCandidate } from '../../../../service/translation/delivery-check.ts'
import { deliveryBrief, type DeliveryInput } from '../../../../service/translation/delivery.ts'
import { workMessage } from '../work/message.ts'

export { submitName }

export const deliveryPolicy = [
  '交付前对照最新意图、已有选择和仍有效的全部要求自查。只在需要用户决定时调用 ask_user_question。',
  '最终回复必须单独调用 athena_submit_reply 一次。直接给出可用正文，不在工具外复述或解释。',
  '用户要直接使用的内容只放正文。仅在用户需要时提供理由、推导或备选项。不能用推测补全事实。',
  '从本轮用户原话和真实回答逐字摘录新增的交付要求，分别列出对形式、范围、长度、受众、内容和交付方式的明确约束。不要补全未提出的条件。能量化的要求用相应检查类型，其他用 meaning 并自行核对。',
  '新任务用 new。已有目标发生改动用 update，只移除本次明确撤销或替代的要求，其他保留。延续同一任务用 continue。若刚回答了问题，要结合原始要求与该回答完成本轮。',
].join('\n')

/** A text-only terminal call. It has no access to files, external actions or independent models. */
export function registerSubmission(ctx: Context, enabled:(agent:Agent)=>boolean, current:(agent:Agent)=>Submission|undefined) {
  return ctx.tools.register(defineTool({
    name:submitName,
    description:'提交本轮唯一的最终回复供本机核对。仅自己生成正文，不运行其他操作。与提问分步调用。',
    parameters:{
      action:{type:'string',required:true,enum:['new','continue','update'],description:'新任务、延续当前任务、修改当前要求。'},
      anchor:{type:'string',description:'new 引用用户目标，update 引用改动的原话，最长 320 字符。'},
      remove:{type:'array',items:{type:'string'},description:'仅 update 可用，填明确撤销或替换的旧要求编号。'},
      requirements:{type:'array',required:true,description:'本轮新增要求。没有时填空数组。旧要求自动继承。',items:{
        type:'object',additionalProperties:false,properties:{
          quote:{type:'string',required:true,description:'用户原文中的连续片段，最长 320 字符。'},
          test:{type:'string',required:true,enum:['maxCharacters','maxLines','maxSentences','maxParagraphs','contains','excludes','json','meaning']},
          limit:{type:'integer',description:'四种 max 检查的正整数上限。'},
          literal:{type:'string',description:'仅逐字要求包含或排除时使用，必须出现在该引文内。'},
        },
      }},
      body:{type:'string',required:true,description:'符合全部有效要求的完整回复。只包含应交付给用户的内容。'},
    },
    output:{
      schema:{type:'object',additionalProperties:false,properties:{received:{type:'boolean',required:true}}},
      render:()=>[{type:'text',text:'已收到本轮候选回复，等待本地核对。'}],
    },
    async execute(args,exec) {
      exec.signal.throwIfAborted()
      const submission=exec.agent && !exec.parent && current(exec.agent)
      if (!submission || !submission.accept(exec.callId,{body:args.body,proposal:args})) {
        throw new Error('只能在当前交付对照中单独提交正文。')
      }
      exec.concludeTurn()
      return {received:true}
    },
  }),{when:({agent})=>enabled(agent)})
}

/** One request only. A proposed call is not an answer until its matching tool result has succeeded. */
export class Submission {
  readonly check=new DeliveryCheck()
  private pending: {id:string;seq:number;candidate?:DeliveryCandidate} | undefined
  candidate: (DeliveryCandidate & {seq:number;callId?:string}) | undefined

  begin(seq:number,calls:readonly {id:string;name:string}[]) {
    this.candidate=undefined
    const only=calls.length===1 ? calls[0] : undefined
    this.pending=only?.name===submitName ? {id:only.id,seq} : undefined
  }

  accept(callId:string,candidate:DeliveryCandidate) {
    if(!this.pending || this.pending.id!==callId || this.pending.candidate)return false
    this.pending.candidate=candidate
    return true
  }

  result(callId:string,ok:boolean) {
    if(!this.pending || this.pending.id!==callId)return
    const {seq,candidate}=this.pending
    this.pending=undefined
    if(ok && candidate)this.candidate={seq,callId,...candidate}
  }

  repair(agent:Agent,input:DeliveryInput,problem:string) {
    const text=[
      '刚才的草稿尚未交付。仅修正一次，请单独调用 athena_submit_reply。',
      '需要修正的地方为 '+problem,
      this.check.intent ? '只修改 body，已核对来源的要求将保持不变。'+deliveryBrief(this.check.intent)
        : '根据本轮要求和已有选择补全交付信息。',
    ].join('\n')
    agent.steer(workMessage({form:'directive',requestId:input.request,deliveryRepair:true,
      sections:[{name:'交付核对',text}]},text))
  }
}
