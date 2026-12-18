import type { AthenaLabSettings, AthenaLabUpdate, AthenaQuestionUpdate } from '@athena/contracts'
import type { RemoteResult } from '@athena/platform/typert-protocol'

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

  change(key: AthenaLabUpdate['key']) {
    return this.save(key,value=>this.remote.set({key,enabled:Object.hasOwn(value,key) ? !value[key as keyof AthenaLabSettings] : true}))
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
