/** Host-backed personal memory state for the Athena memory page. */

import type { RemoteResult } from '@athena/platform/typert-protocol'
import type {
  AthenaMemoryDecisionRequest,
  AthenaMemoryListRequest,
  AthenaMemoryListValue,
  AthenaMemoryMutationRequest,
  AthenaMemoryMutationValue,
  AthenaMemoryGetRequest,
  AthenaMemoryPendingConfirmRequest,
  AthenaMemoryRow,
  AthenaMemoryRowCategory,
  AthenaMemorySaveRequest,
  AthenaMemoryState as MemoryStateName,
  AthenaMemoryUpdateRequest,
  AthenaWorkEventFrame,
} from '@athena/contracts'

/** Generated Athena Remote methods used by the memory store. */
export interface MemoryRemoteFace {
  memoryList(request: AthenaMemoryListRequest): Promise<RemoteResult<AthenaMemoryListValue>>
  memoryGet(request: AthenaMemoryGetRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
  memorySaveFromUser(request: AthenaMemorySaveRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
  memoryConfirm(request: AthenaMemoryDecisionRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
  memoryEditPendingAndConfirm(request: AthenaMemoryPendingConfirmRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
  memoryReject(request: AthenaMemoryDecisionRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
  memoryUpdate(request: AthenaMemoryUpdateRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
  memoryArchive(request: AthenaMemoryMutationRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
  memoryRestore(request: AthenaMemoryMutationRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
  memoryPermanentlyDelete(request: AthenaMemoryMutationRequest): Promise<RemoteResult<AthenaMemoryMutationValue>>
}

/** Current memory page projection; every persisted row is returned by Host. */
export interface MemoryStoreState {
  readonly state: MemoryStateName
  readonly category: AthenaMemoryRowCategory | null
  readonly query: string
  readonly items: readonly AthenaMemoryRow[]
  readonly counts: AthenaMemoryListValue['counts']
  readonly nextCursor: string | undefined
  readonly loading: boolean
  readonly busyId: string | null
  readonly error: 'load' | 'action' | null
  readonly notice: 'saved' | 'confirmed' | 'rejected' | 'automatic' | null
  readonly proposalsByToolCallId: Readonly<Record<string, AthenaMemoryRow>>
}

const EMPTY_COUNTS = { active: 0, pending: 0, archived: 0 }
const INITIAL: MemoryStoreState = {
  state: 'active', category: null, query: '', items: [], counts: EMPTY_COUNTS,
  nextCursor: undefined, loading: false, busyId: null, error: null, notice: null, proposalsByToolCallId: {},
}
const PAGE_SIZE = 50

/** Read-through store for memory management and pending assistant proposals. */
export class MemoryStore {
  private state: MemoryStoreState = INITIAL
  private readonly listeners = new Set<() => void>()
  private requestGeneration = 0
  private proposalSnapshotGeneration = 0
  private queryTimer: ReturnType<typeof setTimeout> | undefined

  /** @param remote - generated Athena memory Remote methods. */
  constructor(private readonly remote: MemoryRemoteFace) {}

  /** @returns the current Host-backed projection. */
  getSnapshot = (): MemoryStoreState => this.state

  /** @param listener - store change listener. @returns unsubscribe. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Stop pending reads and release subscribers. */
  dispose(): void {
    this.requestGeneration += 1
    this.proposalSnapshotGeneration += 1
    if (this.queryTimer !== undefined) clearTimeout(this.queryTimer)
    this.listeners.clear()
  }

  /** Rebuild the complete pending tool-call projection from Host pages. */
  async refreshPendingProposals(): Promise<void> {
    const generation = ++this.proposalSnapshotGeneration
    const proposals: Record<string, AthenaMemoryRow> = {}
    let cursor: string | undefined
    try {
      do {
        const result = await this.remote.memoryList({ state: 'pending', ...(cursor === undefined ? {} : { cursor }), limit: PAGE_SIZE })
        if (generation !== this.proposalSnapshotGeneration) return
        if (!result.ok) return
        for (const row of result.value.items) {
          if (row.state === 'pending' && row.sourceToolCallId !== undefined) proposals[row.sourceToolCallId] = row
        }
        cursor = result.value.nextCursor
      } while (cursor !== undefined)
      if (generation === this.proposalSnapshotGeneration) this.patch({ proposalsByToolCallId: proposals })
    } catch {
      // Keep the last complete snapshot when the Host cannot provide a full read.
    }
  }

  /** Load the selected list from the Host. */
  async load(append = false): Promise<void> {
    if (append && this.state.nextCursor === undefined) return
    const generation = ++this.requestGeneration
    this.patch({ loading: true, error: null, notice: null })
    const request: AthenaMemoryListRequest = {
      state: this.state.state,
      ...(this.state.category === null ? {} : { category: this.state.category }),
      ...(this.state.query.trim() === '' ? {} : { query: this.state.query.trim() }),
      ...(append && this.state.nextCursor !== undefined ? { cursor: this.state.nextCursor } : {}),
      limit: PAGE_SIZE,
    }
    try {
      const result = await this.remote.memoryList(request)
      if (generation !== this.requestGeneration) return
      if (!result.ok) { this.patch({ error: 'load' }); return }
      this.patch({
        items: append ? [...this.state.items, ...result.value.items] : result.value.items,
        counts: result.value.counts,
        nextCursor: result.value.nextCursor,
      })
    } catch {
      if (generation === this.requestGeneration) this.patch({ error: 'load' })
    } finally {
      if (generation === this.requestGeneration) this.patch({ loading: false })
    }
  }

  /** Change the visible state group and load its Host projection. */
  async selectState(state: MemoryStateName): Promise<void> {
    this.patch({ state, items: [], nextCursor: undefined })
    await this.load()
  }

  /** Change the category filter and reload. */
  async selectCategory(category: AthenaMemoryRowCategory | null): Promise<void> {
    this.patch({ category, items: [], nextCursor: undefined })
    await this.load()
  }

  /** Debounce text search while preserving the selected group. */
  setQuery(query: string): void {
    this.patch({ query })
    if (this.queryTimer !== undefined) clearTimeout(this.queryTimer)
    this.queryTimer = setTimeout(() => {
      this.patch({ items: [], nextCursor: undefined })
      void this.load()
    }, 250)
  }

  /** Explicitly save one user-authored memory, then refresh from the Host. */
  async save(request: AthenaMemorySaveRequest): Promise<boolean> {
    return this.mutate(undefined, () => this.remote.memorySaveFromUser(request), 'saved')
  }

  /** Confirm an assistant proposal. */
  async confirm(row: AthenaMemoryRow): Promise<boolean> {
    if (row.memoryRequestId === undefined) return false
    return this.mutate(row.memoryRequestId, () => this.remote.memoryConfirm({ memoryRequestId: row.memoryRequestId!, expectedRevision: row.revision }), 'confirmed')
  }

  /** Edit a proposal and confirm it in one Host action. */
  async editAndConfirm(row: AthenaMemoryRow, content: string): Promise<boolean> {
    if (row.memoryRequestId === undefined) return false
    return this.mutate(row.memoryRequestId, () => this.remote.memoryEditPendingAndConfirm({ memoryRequestId: row.memoryRequestId!, expectedRevision: row.revision, content }), 'confirmed')
  }

  /** Reject an assistant proposal. */
  async reject(row: AthenaMemoryRow): Promise<boolean> {
    if (row.memoryRequestId === undefined) return false
    return this.mutate(row.memoryRequestId, () => this.remote.memoryReject({ memoryRequestId: row.memoryRequestId!, expectedRevision: row.revision }), 'rejected')
  }

  /** Update active memory content with Host revision protection. */
  async update(row: AthenaMemoryRow, content: string): Promise<boolean> {
    if (row.memoryId === undefined) return false
    return this.mutate(row.memoryId, () => this.remote.memoryUpdate({ memoryId: row.memoryId!, expectedRevision: row.revision, content }), null)
  }

  /** Archive an active memory. */
  async archive(row: AthenaMemoryRow): Promise<boolean> {
    return this.mutateById(row, this.remote.memoryArchive, null)
  }

  /** Restore an archived memory. */
  async restore(row: AthenaMemoryRow): Promise<boolean> {
    return this.mutateById(row, this.remote.memoryRestore, null)
  }

  /** Permanently delete an archived memory after the caller's confirmation. */
  async permanentlyDelete(row: AthenaMemoryRow): Promise<boolean> {
    return this.mutateById(row, this.remote.memoryPermanentlyDelete, null)
  }

  /** Resolve an event's request id from the Host before associating it with a real tool result. */
  async readProposal(memoryRequestId: string): Promise<void> {
    try {
      const result = await this.remote.memoryGet({ memoryRequestId })
      if (!result.ok) { await this.load(); await this.refreshPendingProposals(); return }
      const row = result.value.item
      if (row?.state !== 'pending' || row.sourceToolCallId === undefined) {
        const proposals = Object.fromEntries(Object.entries(this.state.proposalsByToolCallId).filter(([, item]) => item.memoryRequestId !== memoryRequestId))
        this.patch({ proposalsByToolCallId: proposals })
        await this.load()
        await this.refreshPendingProposals()
        return
      }
      await this.load()
      await this.refreshPendingProposals()
    } catch (error: unknown) {
      console.warn('[athena-client] memory proposal read failed', error)
      await this.load()
      await this.refreshPendingProposals()
    }
  }

  /** Re-read the current list after a durable memory change. */
  async handleEvent(event: AthenaWorkEventFrame): Promise<void> {
    const payload = event.payload
    if ((event.type === 'memory/proposal' || event.type === 'memory/changed') && payload.memoryRequestId !== undefined) {
      await this.readProposal(payload.memoryRequestId)
      if (event.type === 'memory/changed' && payload.saveOrigin === 'automatic'
        && (payload.category === 'preference' || payload.category === 'habit')) this.patch({ notice: 'automatic' })
      return
    }
    if (event.type === 'memory/changed' && payload.saveOrigin === 'automatic'
      && (payload.category === 'preference' || payload.category === 'habit')) {
      await this.load()
      this.patch({ notice: 'automatic' })
      return
    }
    await this.load()
  }

  /** @param toolCallId - actual durable tool result call id. @returns pending proposal, if present. */
  proposalForToolCall(toolCallId: string): AthenaMemoryRow | undefined {
    return this.state.proposalsByToolCallId[toolCallId]
  }

  private mutateById(
    row: AthenaMemoryRow,
    action: (request: AthenaMemoryMutationRequest) => Promise<RemoteResult<AthenaMemoryMutationValue>>,
    notice: MemoryStoreState['notice'],
  ): Promise<boolean> {
    if (row.memoryId === undefined) return Promise.resolve(false)
    return this.mutate(row.memoryId, () => action({ memoryId: row.memoryId!, expectedRevision: row.revision }), notice)
  }

  private async mutate(
    id: string | undefined,
    action: () => Promise<RemoteResult<AthenaMemoryMutationValue>>,
    notice: MemoryStoreState['notice'],
  ): Promise<boolean> {
    if (this.state.busyId !== null) return false
    this.patch({ busyId: id ?? 'new', error: null, notice: null })
    try {
      const result = await action()
      if (!result.ok) {
        await this.load()
        this.patch({ error: 'action' })
        return false
      }
      const resultRow = result.value.item
      const sourceToolCallId = resultRow?.sourceToolCallId
      if (resultRow !== undefined && sourceToolCallId !== undefined) {
        const row = resultRow
        const proposals = { ...this.state.proposalsByToolCallId }
        if (row.state === 'pending') proposals[sourceToolCallId] = row
        else delete proposals[sourceToolCallId]
        this.patch({ proposalsByToolCallId: proposals })
      } else if (id !== undefined) {
        const proposals = Object.fromEntries(Object.entries(this.state.proposalsByToolCallId).filter(([, row]) => row.memoryRequestId !== id))
        this.patch({ proposalsByToolCallId: proposals })
      }
      await this.load()
      await this.refreshPendingProposals()
      this.patch({ notice })
      return true
    } catch {
      this.patch({ error: 'action' })
      return false
    } finally {
      this.patch({ busyId: null })
    }
  }

  private patch(patch: Partial<MemoryStoreState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
}
