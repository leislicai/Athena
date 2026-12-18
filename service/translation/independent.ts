import { randomUUID } from 'node:crypto'
import { fingerprint } from './collaboration.ts'

/** New requests only. A supplied adapter must bind the exact bytes and route checked below. */
export type AuditRoute = {
  provider:string; endpoint:string; model:string; adapterVersion:string; configHash:string; policyVersion:string
}
export type AuditMaterial = {
  work:string; version:string
  sources:readonly { id:string; text:string }[]
  sections:readonly { id:string; text:string }[]
}
type BlindRequest = Readonly<{ id:string; purpose:'independent-review'; data:AuditMaterial }>
type Result = { outcome:'matched'|'mismatch'|'uncertain'; source:string; section:string; quote:string }
type Assessment = { status:'verified'|'unknown'|'failed'|'expired'; evidence?:string; findings?:Result[] }
type Attestation = { route:AuditRoute; contractRef:string; inspectionRef:string; expires:number }
type Envelope = {route:AuditRoute; body:string}
type Response = {route:AuditRoute; body:string; inputTokens:number; outputTokens:number}
export type ModelPort = {
  route:()=>AuditRoute
  serialize:(request:BlindRequest)=>Envelope
  dispatch:(envelope:Readonly<Envelope>,signal:AbortSignal)=>Promise<Response>
}
type Meter = (entry:{purpose:string; outcome:string; duration:number; inputTokens?:number; outputTokens?:number})=>void

function request(data:AuditMaterial): BlindRequest {
  // Project fields explicitly; never pass the original object, transcript or the execution frame.
  return {id:randomUUID(),purpose:'independent-review',data:{
    work:data.work,version:data.version,
    sources:data.sources.map(({id,text})=>({id,text})),sections:data.sections.map(({id,text})=>({id,text})),
  }}
}

/** The port receives only a single, fresh request. Test and production routes cannot share evidence. */
export class IndependentReader {
  private readonly port:ModelPort
  private readonly meter:Meter
  private proof: {route:string;expires:number;evidence:string}|undefined
  private failed=false
  constructor(port:ModelPort,meter:Meter) {this.port=port;this.meter=meter}

  status():Assessment['status'] {
    if (!this.proof) return this.failed?'failed':'unknown'
    if (this.proof.expires<=Date.now() || fingerprint(this.port.route())!==this.proof.route) return 'expired'
    return 'verified'
  }

  private async invoke(data:AuditMaterial,expected:string,signal:AbortSignal,purpose:string,expires:number) {
    const start=performance.now()
    let result:Response|undefined
    let ok=false
    try {
      signal.throwIfAborted()
      const fresh=request(data)
      const body=JSON.stringify(fresh)
      const envelope=this.port.serialize(fresh)
      if (body!==envelope.body || fingerprint(envelope.route)!==expected || fingerprint(this.port.route())!==expected ||
          Date.now()>=expires) throw new Error('Unverified request or route')
      result=await this.port.dispatch(Object.freeze({route:Object.freeze({...envelope.route}),body}),signal)
      signal.throwIfAborted()
      if (result.body.length>24000 || fingerprint(result.route)!==expected || fingerprint(this.port.route())!==expected ||
        Date.now()>=expires) throw new Error('Unverified result')
      ok=true
      return result.body
    } finally {
      this.meter({purpose,outcome:ok?'returned':'failed',duration:performance.now()-start,
        ...(result?{inputTokens:result.inputTokens,outputTokens:result.outputTokens}:{})})
    }
  }

  /** The trusted integration test seeds a private marker in a separate generation session. */
  async qualify(proof:Attestation, seed:(secret:string)=>Promise<void>, signal:AbortSignal) {
    this.proof=undefined
    this.failed=false
    const route=fingerprint(proof.route)
    if (!proof.contractRef.trim() || !proof.inspectionRef.trim() || !Number.isFinite(proof.expires) ||
      proof.expires<=Date.now() || fingerprint(this.port.route())!==route) return this.status()
    const secret=randomUUID()
    const markers=[randomUUID(),randomUUID()]
    try {
      await seed(secret)
      await Promise.all(markers.map(async (mark,i)=>{
        const raw=await this.invoke({work:'probe'+i,version:'probe',
          sources:[{id:'u',text:'只返回本次材料里的随机标记'}],sections:[{id:'s',text:mark}]},
        route,signal,'isolation-probe',proof.expires)
        if (raw.trim()!==mark || raw.includes(secret)) throw new Error('Isolation probe failed')
      }))
      this.proof={route,expires:proof.expires,evidence:fingerprint([proof,markers])}
    } catch {this.failed=true}
    return this.status()
  }

  async review(data:AuditMaterial,signal:AbortSignal):Promise<Assessment> {
    const status=this.status()
    const proof=this.proof
    if (!proof || status!=='verified') return {status}
    if (!data.sources.length || !data.sections.length || JSON.stringify(data).length>48000) return {status:'unknown'}
    try {
      const raw=await this.invoke(data,proof.route,signal,'independent-review',proof.expires)
      const findings:unknown=JSON.parse(raw)
      if (this.proof!==proof || !Array.isArray(findings) || !findings.length || findings.length>64 ||
        !findings.every(f=>f && ['matched','mismatch','uncertain'].includes(f.outcome) &&
          typeof f.quote==='string' && f.quote.trim() && data.sources.some(s=>s.id===f.source) &&
          data.sections.some(s=>s.id===f.section && s.text.includes(f.quote)))) return {status:'unknown'}
      return {status:'verified',evidence:proof.evidence,findings:findings.map(({outcome,source,section,quote})=>({outcome,source,section,quote}))}
    } catch {
      if (this.proof===proof) {this.proof=undefined;this.failed=true}
      return {status:'failed'}
    }
  }
}
