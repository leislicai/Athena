import type { AthenaLabSettings, AthenaLabUpdate, AthenaQuestionPolicy, AthenaQuestionUpdate, AthenaSideChat } from '@athena/contracts'
import type { RemoteResult } from '@athena/platform/typert-protocol'

// Prior experiments use their archived letter as the label.
export function labModeName(t:(key:import('../locales.ts').AthenaKey)=>string, mode:string) {
  if(mode==='native')return t('lab.native')
  if(mode==='smart')return t('lab.smart')
  if(mode==='custom')return t('lab.custom')
  return mode
}

export function questionPolicyName(t:(key:import('../locales.ts').AthenaKey)=>string, policy:AthenaQuestionPolicy) {
  return policy==='model' ? t('pair.unaided') : t(`lab.${policy}`)
}

/** A provisional or historical label cannot prove a match. */
export function labInputLabel(t:(key:import('../locales.ts').AthenaKey)=>string,chat:AthenaSideChat) {
  if(!chat.labInput)return t('lab.unverified')
  return chat.labCheck ? chat.labInput : t('lab.oldLabel')+' '+chat.labInput
}

interface LabRemote {
  get(): Promise<RemoteResult<AthenaLabSettings>>
  preferences?(request:AthenaQuestionUpdate):Promise<RemoteResult<AthenaLabSettings>>
  set(request: AthenaLabUpdate): Promise<RemoteResult<AthenaLabSettings>>
}

type Snapshot = {
  value?: AthenaLabSettings
  saving?: AthenaLabUpdate['key'] | 'preference'
  error?: 'read' | 'write'
}

/** Only show confirmed values. A delayed read may never undo a completed save. */
export class LabStore {
  private readonly listeners = new Set<() => void>()
  // Shared by the two panes for the lifetime of their in-memory drafts only.
  // Never store the copied prompt, files, answer or source chat here.
  private readonly prepared = new Set<string>()
  private snapshot: Snapshot = {}
  private generation = 0

  constructor(private readonly remote: LabRemote) {}

  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish(snapshot: Snapshot) {
    this.snapshot = snapshot
    this.listeners.forEach(listener => listener())
  }

  protectDraft(sideId:string) {
    const {value,saving,error}=this.snapshot
    if (!sideId || !value?.compare || saving || error) return false
    this.prepared.add(sideId)
    this.publish({...this.snapshot})
    return true
  }

  /** undefined = ordinary draft, false = protected and currently blocked. */
  requiredMode(sideId:string | null | undefined) {
    if (!sideId || !this.prepared.has(sideId)) return
    const {value,saving,error}=this.snapshot
    return value?.compare && !saving && !error ? value.compareMode : false
  }

  releaseDraft(sideId:string) {
    if (this.prepared.delete(sideId)) this.publish({...this.snapshot})
  }

  async load(afterFailure = false): Promise<void> {
    if (this.snapshot.saving && !afterFailure) return
    const current = ++this.generation
    if (!this.snapshot.value) this.publish({})
    try {
      const result = await this.remote.get()
      if (current !== this.generation) return
      if (result.ok) {
        this.publish({ value: result.value, ...(afterFailure ? {error:'write'} : {}) })
        return
      }
    } catch { /* The page offers a fresh read after reconnecting. */ }
    if (current === this.generation) this.publish({ error:'read' })
  }

  change(key: AthenaLabUpdate['key'], scope?:AthenaLabUpdate['scope']) {
    return this.save(key,value=>{
      const enabled=key==='compare' || key==='guide' || key==='audit'
        ? !value[key] : true
      return this.remote.set({key,enabled,...(scope ? {scope} : {})})
    })
  }

  updatePreference(request:AthenaQuestionUpdate) {
    const send=this.remote.preferences
    if(!send)return Promise.resolve()
    return this.save('preference',()=>send(request))
  }

  private async save(key:NonNullable<Snapshot['saving']>,write:(value:AthenaLabSettings)=>Promise<RemoteResult<AthenaLabSettings>>) {
    const { value, saving } = this.snapshot
    if (!value || saving) return
    ++this.generation
    this.publish({ value, saving:key })
    try {
      const result = await write(value)
      if (result.ok) {
        this.publish({ value: result.value })
        return
      }
    } catch { /* A dropped response does not tell us whether the write committed. */ }
    await this.load(true)
  }

  reconnect() {
    if (this.listeners.size) void this.load()
  }
}
