import type { SessionEvent, EpochHeader } from '@athena/platform/session/types'

export type InputDifference = 'prompt'|'files'|'order'|'material'|'assistant'|
  'model'|'reasoning'|'temperature'|'limit'|'stop'|'tools'

type Scope={requestId:string;count:number|undefined}
type Fields={
  prompt:readonly string[]
  sources:readonly string[]
  refs:readonly unknown[]
  material:readonly string[]
  assistant:readonly unknown[]
  header:EpochHeader
}

const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const strings=(a:readonly string[],b:readonly string[])=>a.length===b.length && a.every((v,i)=>v===b[i])
const present=(v:unknown):v is string=>typeof v==='string' && v.trim().length>0

function validHeader(header:EpochHeader|undefined):header is EpochHeader{
  const c=header?.config
  return !!c && present(c.provider) && present(c.model) &&
    (c.reasoningEffort===undefined || present(c.reasoningEffort)) &&
    (c.temperature===undefined || Number.isFinite(c.temperature)) &&
    (c.maxTokens===undefined || Number.isSafeInteger(c.maxTokens)) &&
    (c.stop===undefined || (Array.isArray(c.stop) && c.stop.every(v=>typeof v==='string'))) &&
    (header.tools===undefined || (Array.isArray(header.tools) && header.tools.every(t=>present(t?.name))))
}

/** Only explanations for a v8 mismatch. Keep live references private, never
 * serialize the prompt, file content, route, IDs or additional fingerprints. */
export class FirstRequest {
  readonly #requestId:string
  readonly #data:Fields
  private constructor(requestId:string,data:Fields){
    this.#requestId=requestId
    this.#data=data
  }

  static from(events:readonly SessionEvent[]) {
    let requestId:string|undefined, prompt:string[]|undefined
    const sources:string[]=[], refs:unknown[]=[], material:string[]=[], assistant:unknown[]=[]
    for (const event of events) {
      if(event.type==='request/header'){
        if(!event.data) return
        const {header,reason}=event.data
        if(reason!=='initial' || !validHeader(header) || !requestId || !prompt?.length) return
        return new FirstRequest(requestId,{prompt,sources,refs,material,assistant,header})
      }
      if(event.type==='assistant/message' || event.type==='tool/call' || event.type==='step/end') return
      if(event.type!=='user/message') continue
      if(!event.data) return
      const {source,content}=event.data
      const meta:unknown=source
      if(!meta || typeof meta!=='object' || !('kind' in meta) || !present(meta.kind)) return
      if(!['user','plugin:athena-assistant','plugin:athena-library'].includes(meta.kind)) continue
      if(!Array.isArray(content)) return
      const text=content.flatMap(p=>p?.type==='text' && typeof p.text==='string'?[p.text]:[])
      if(!text.length || text.length!==content.length) return
      const request=meta.kind==='user' ? ('rpcId' in meta && meta.rpcId) : ('requestId' in meta && meta.requestId)
      if(!present(request) || (requestId && requestId!==request)) return
      requestId=request
      if(meta.kind==='user'){
        if(prompt) return
        prompt=text
      } else if(meta.kind==='plugin:athena-assistant'){
        if(!('assistantId' in meta) || !('assistantVersionId' in meta) ||
          !present(meta.assistantId) || !present(meta.assistantVersionId)) return
        assistant.push([meta.assistantId,meta.assistantVersionId,text.join('\n')])
      } else {
        if(!('form' in meta) || meta.form!=='message-references' || !('refs' in meta) ||
          !Array.isArray(meta.refs) || !meta.refs.length) return
        for(const ref of meta.refs){
          if(!present(ref?.fileId) || !present(ref.versionId)) return
          sources.push(JSON.stringify([ref.fileId,ref.versionId]))
          refs.push(ref)
        }
        material.push(text.join('\n'))
      }
    }
  }

  differences(other:FirstRequest|undefined,left:Scope,right:Scope):InputDifference[]|undefined{
    if(!other || left.requestId!==this.#requestId || right.requestId!==other.#requestId) return
    const a=this.#data, b=other.#data
    if(a.refs.length!==left.count || b.refs.length!==right.count) return
    const changes:InputDifference[]=[]
    if(!strings(a.prompt,b.prompt)) changes.push('prompt')
    if(!strings(a.sources,b.sources)){
      changes.push(strings(a.sources.toSorted(),b.sources.toSorted())?'order':'files')
    } else if(!strings(a.material,b.material) || !equal(a.refs,b.refs)) changes.push('material')
    // The chat label has no assistant count. An absent row could be missing history.
    if(a.assistant.length && b.assistant.length && !equal(a.assistant,b.assistant)) changes.push('assistant')
    const x=a.header.config,y=b.header.config
    if(x.provider!==y.provider || x.model!==y.model) changes.push('model')
    if(x.reasoningEffort!==y.reasoningEffort) changes.push('reasoning')
    if(x.temperature!==y.temperature) changes.push('temperature')
    if(x.maxTokens!==y.maxTokens) changes.push('limit')
    if(!equal(x.stop,y.stop)) changes.push('stop')
    if(!equal(a.header.tools??[],b.header.tools??[])) changes.push('tools')
    return changes.length ? changes : undefined
  }
}
