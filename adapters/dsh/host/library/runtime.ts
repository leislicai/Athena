/** Joins resource sends, work bindings, and fixed text inputs at DSH lifecycle hooks. */

import { createUserMessage, type MessageSourceMap, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { BindingRow } from '../../../../service/work/store.ts'
import type { AthenaDocumentLocation } from '../../../../contracts/types.ts'
import { librarySectionTitle } from '../../../../contracts/resource-reference.ts'
import { LibraryStore } from '../../../../service/library/store.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'plugin:athena-library': {
      readonly kind: 'plugin:athena-library'
      readonly form: 'input-snapshot' | 'message-references'
      /** UTF-16 content lengths in refs order, excluding separators and titles. */
      readonly sectionLengths?: readonly number[]
      readonly requestId?: string
      readonly executionId?: string
      readonly refs: readonly { readonly fileId: string; readonly fileName: string; readonly versionId: string; readonly versionNumber: number; readonly purpose: string; readonly excerpt?: string; readonly sourceExtractionId?: string; readonly blockIds?: readonly string[]; readonly locations?: readonly AthenaDocumentLocation[]; readonly excerptSha256?: string }[]
    }
  }
}

/** Owns M3 resource lifecycle callbacks invoked from WorkRuntime's single event/pre-step hook. */
export class LibraryRuntime {
  constructor(private readonly store: LibraryStore) {}

  stagedRefs(sessionId:string,requestId:string) {
    return this.store.requestRefsForContext(sessionId,requestId)
  }

  /** Bind staged resource refs to a real persisted user message, then to its task when already selected. */
  onHumanMessage(sessionId: string, seq: number, requestId: string, binding: BindingRow): void {
    this.store.bindSendMessage(requestId, sessionId, seq)
    if (binding.task_id !== null) this.store.attachMessageToTask(sessionId, seq, requestId, binding.task_id)
  }

  /** Attach newly bound message refs and freeze any newly created execution exactly once. */
  onBinding(binding: BindingRow): void {
    if (binding.task_id === null) return
    if (binding.user_seq !== null) this.store.attachMessageToTask(binding.session_id, binding.user_seq, binding.request_id, binding.task_id)
    else this.store.adoptRequestToTask(binding.session_id, binding.request_id, binding.task_id)
  }

  /** Freeze inputs only after a caller has created a new execution and completed task binding. */
  onExecutionStarted(binding: BindingRow): void {
    if (binding.task_id === null || binding.execution_id === null) throw new Error('athena-library: new execution requires a task binding')
    this.store.freezeExecution(binding.execution_id, binding.task_id, binding.request_id)
  }

  /** Materialize only the exact versions frozen in this execution manifest. */
  async prepareWorkspaceInputs(executionId: string, workspacePath: string): Promise<void> {
    const manifest = this.store.executionInputs(executionId)
    if (!manifest.frozen) return
    const inputDirectory = join(workspacePath, '01_输入')
    for (const input of manifest.items) await this.store.copyInput(input, inputDirectory)
  }

  /** Add only the current human message refs or the execution's immutable manifest to this accepted model request. */
  async augmentContext(binding: BindingRow, decision: PreStepDecision): Promise<PreStepDecision> {
    if (decision.kind !== 'enter') return decision
    const baseMessages = decision.messages.filter(message => message.source?.kind !== 'plugin:athena-library')
    const normalizedDecision = baseMessages.length === decision.messages.length ? decision : { ...decision, messages: baseMessages }
    const executionInputs = binding.execution_id === null ? undefined : this.store.executionInputs(binding.execution_id)
    const usingFrozenInputs = executionInputs?.frozen === true
    const refs = this.store.workRefsForContext(binding)
    if (refs.length === 0) return normalizedDecision
    const sections: { name: string; text: string }[] = []
    const contentByRef = new Map<string, Awaited<ReturnType<LibraryStore['readAllContent']>>>()
    let chars = 0
    for (const ref of refs) {
      const file = this.store.file(ref.fileId)
      const version = this.store.versionValueFor(ref.fileId, ref.versionId)
      const content = await this.store.readAllContent(ref.fileId, ref.versionId, ref)
      contentByRef.set(`${ref.fileId}:${ref.versionId}`, content)
      const text = content.content
      chars += text.length
      if (chars > 120_000) throw new Error('athena-library: selected text exceeds the context limit; choose fewer files or a smaller source')
      sections.push({ name: librarySectionTitle(file.name, version.versionNumber, ref.purpose), text })
    }
    const sourceRequestId = usingFrozenInputs ? undefined : binding.request_id
    const form = usingFrozenInputs ? 'input-snapshot' as const : 'message-references' as const
    const message = libraryMessage({
      form,
      ...(sourceRequestId === undefined ? {} : { requestId: sourceRequestId }),
      ...(usingFrozenInputs ? { executionId: binding.execution_id! } : {}),
      refs: refs.map((ref) => {
        const file = this.store.file(ref.fileId)
        const version = this.store.versionValueFor(ref.fileId, ref.versionId)
        const content = contentByRef.get(`${ref.fileId}:${ref.versionId}`)
        if (content === undefined) throw new Error('athena-library: input content was not prepared')
        return { fileId: ref.fileId, fileName: file.name, versionId: ref.versionId, versionNumber: version.versionNumber,
          purpose: ref.purpose, ...(ref.excerpt === undefined ? {} : { excerpt: ref.excerpt }),
          ...(content.extractionId === undefined ? {} : { sourceExtractionId: content.extractionId }),
          ...(content.blockIds === undefined ? {} : { blockIds: content.blockIds }), ...(content.locations === undefined ? {} : { locations: content.locations }),
          ...(content.excerptSha256 === undefined ? {} : { excerptSha256: content.excerptSha256 }) }
      }),
      sections,
    })
    const latestHuman = findLatestHuman(baseMessages)
    const messages = [...baseMessages]
    messages.splice(latestHuman < 0 ? messages.length : latestHuman, 0, message)
    return { ...decision, messages }
  }
}

/**
 * DSH appends pre-step messages to its existing model history. Reuse only an
 * identical, still-visible attachment on a tool continuation. Always compare
 * the latest projection, since compaction or a context replacement can hide it
 * while the original event and its source metadata remain in the log.
 */
export function reuseLibraryContext(session: Pick<Session,'deriveMessages'>, decision: PreStepDecision): PreStepDecision {
  if (decision.kind !== 'enter') return decision
  const material = decision.messages.find(m => m.source.kind === 'plugin:athena-library')
  if (!material) return decision
  const previous = session.deriveMessages().findLast(m => m.role === 'user' && m.source.kind === 'plugin:athena-library')
  if (!previous || !isDeepStrictEqual(previous.source, material.source) || !isDeepStrictEqual(previous.content, material.content))
    return decision
  return { ...decision, messages: decision.messages.filter(m => m !== material) }
}

/** Build one plugin-owned source message without undefined optional fields. */
function libraryMessage(source: Omit<Extract<MessageSourceMap[keyof MessageSourceMap], { kind: 'plugin:athena-library' }>, 'kind'> & {
  readonly sections: readonly { readonly name: string; readonly text: string }[]
}): UserMessage {
  const { form, requestId, executionId, refs, sections } = source
  const text = sections.map(section => `### ${section.name}\n${section.text}`).join('\n\n')
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'plugin:athena-library', form, ...(requestId === undefined ? {} : { requestId }),
      ...(executionId === undefined ? {} : { executionId }), refs,
      ...(form === 'message-references' && { sectionLengths: sections.map(section=>section.text.length) }) },
  })
}

/** Locate the actual request user message so source material precedes the prompt that selected it. */
function findLatestHuman(messages: readonly UserMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.source?.kind === 'user') return index
  }
  return -1
}
