/** Business progress and completed actions derived from official conversation events. */

import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'

/** Confirmed activity that can be shown without exposing tool internals. */
export type TurnWorkAction = { readonly kind: 'read'; readonly name: string }
  | { readonly kind: 'step'; readonly stepId: string }
  | { readonly kind: 'saved' }

/** Allowlisted live status and completed actions from one turn. */
export interface TurnWork {
  readonly pending?: 'read' | 'plan' | 'save' | undefined
  readonly pendingFile?: string | undefined
  readonly actions: readonly TurnWorkAction[]
}

type Call = { turnSeq: number; kind: 'read' | 'plan' | 'save' | 'step'; action?: TurnWorkAction }

/** @param entries - durable conversation events. @returns activity scoped by turn start sequence. */
export function turnWorkOf(entries: readonly SessionEventLikeEntry[]): ReadonlyMap<number, TurnWork> {
  const calls = new Map<string, Call>()
  const rows = new Map<number, { actions: TurnWorkAction[]; pending?: TurnWork['pending']; pendingFile?: string | undefined }>()
  const turns = new Map<number, number>()

  function register(turnSeq: number, callId: string, name: string, raw: string): void {
    if (calls.has(callId)) return
    let call: Call
    if (name === 'read' || name === 'read_image') {
      const path = argument(raw, 'file_path')
      const filename = path?.split(/[/\\]/u).filter(Boolean).at(-1)
      call = { turnSeq, kind: 'read', ...(filename === undefined ? {} : { action: { kind: 'read', name: filename } }) }
    } else if (name === 'athena_step_update' && argument(raw, 'status') === 'completed') {
      const stepId = argument(raw, 'stepId')
      if (stepId === undefined) return
      call = { turnSeq, kind: 'step', action: { kind: 'step', stepId } }
    } else if (name === 'athena_work_plan') {
      call = { turnSeq, kind: 'plan' }
    } else if (name === 'athena_artifact_register') {
      call = { turnSeq, kind: 'save', action: { kind: 'saved' } }
    } else return
    calls.set(String(callId), call)
    if (!rows.has(turnSeq)) rows.set(turnSeq, { actions: [] })
  }

  for (const entry of entries) {
    if (entry.type !== 'event') continue
    const event = entry.event
    if (event.type === 'turn/start') {
      turns.set(event.data.turn, event.seq)
    } else if (event.type === 'assistant/message' || event.type === 'tool/call') {
      const turnSeq = turns.get(event.data.turn)
      if (turnSeq === undefined) continue
      if (event.type === 'tool/call') {
        register(turnSeq, event.data.callId, event.data.name, event.data.arguments)
      } else {
        for (const part of event.data.message.content) if (part.type === 'tool-call') register(turnSeq, part.id, part.name, part.arguments)
      }
    } else if (event.type === 'tool/result') {
      const callId = String(event.data.message.toolCallId)
      const call = calls.get(callId)
      if (call === undefined) continue
      calls.delete(callId)
      if (event.data.message.isError !== true && event.data.error === undefined && call.action !== undefined) {
        rows.get(call.turnSeq)?.actions.push(call.action)
      }
    } else if (event.type === 'turn/end') {
      const seq = turns.get(event.data.turn)
      for (const [key, call] of calls) if (call.turnSeq === seq) calls.delete(key)
    }
  }
  for (const call of calls.values()) {
    const row = rows.get(call.turnSeq)
    if (row !== undefined && call.kind !== 'step') {
      row.pending = call.kind
      row.pendingFile = call.action?.kind === 'read' ? call.action.name : undefined
    }
  }
  return rows
}

function argument(raw: string, key: string): string | undefined {
  try {
    const data: unknown = JSON.parse(raw)
    const value = data !== null && typeof data === 'object' ? Reflect.get(data, key) : undefined
    return typeof value === 'string' ? value : undefined
  } catch { return undefined }
}
