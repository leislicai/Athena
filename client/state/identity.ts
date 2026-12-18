import type { AthenaIdentity } from '@athena/contracts'
import type { RemoteResult } from '@athena/platform/typert-protocol'

export const DEFAULT_IDENTITY: AthenaIdentity = { name: 'Athena', avatar: '', style: '', revision: 0 }

interface IdentityRemote {
  get(): Promise<RemoteResult<AthenaIdentity>>
  save(value: AthenaIdentity): Promise<RemoteResult<AthenaIdentity>>
}

/** One store for the workspace and both quick-mode headers. */
export class IdentityStore {
  private readonly listeners = new Set<() => void>()
  private snapshot = { value: DEFAULT_IDENTITY, loaded: false, error: false }
  private generation = 0

  constructor(private readonly remote: IdentityRemote) {}

  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async load(): Promise<void> {
    const token = ++this.generation
    try {
      const result = await this.remote.get()
      if (token !== this.generation) return
      if (result.ok) { this.publish(result.value); return }
    } catch { /* Keep the last known identity when the Host is temporarily unavailable. */ }
    if (token !== this.generation) return
    this.snapshot = { ...this.snapshot, error: true }
    this.listeners.forEach(listener => listener())
  }

  async save(draft: AthenaIdentity): Promise<boolean> {
    try {
      const result = await this.remote.save(draft)
      if (!result.ok) return false
      this.generation++
      this.publish(result.value)
      return true
    } catch { return false }
  }

  private publish(value: AthenaIdentity): void {
    this.snapshot = { value, loaded: true, error: false }
    this.listeners.forEach(listener => listener())
  }
}
