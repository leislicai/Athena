import { useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { AthenaKey } from '../locales.ts'
import { VoiceContext, voiceReady, type VoiceGateway, type VoiceRecording, type VoiceStatus } from './voice.ts'

type VoiceState =
  | { phase: 'idle' | 'setup' | 'requesting' | 'transcribing' }
  | { phase: 'recording'; recording: VoiceRecording; seconds: number; started: number; stop: () => void }
  | { phase: 'conflict'; text: string }
  | { phase: 'error'; message: AthenaKey }

// Main, split and shortcut composers share one microphone in this window.
const occupied = new WeakSet<VoiceGateway>()

function failure(error: unknown, fallback: AthenaKey): AthenaKey {
  const kind = error && typeof error === 'object' && 'kind' in error ? error.kind : null
  switch (kind) {
    case 'permission': return 'voice.permission'
    case 'unavailable': return 'voice.unavailable'
    case 'deviceMissing': return 'voice.deviceMissing'
    case 'interrupted': return 'voice.interrupted'
    case 'empty': return 'voice.empty'
    default: return fallback
  }
}

export function useVoiceInput(input: RefObject<HTMLTextAreaElement | null>, edits: RefObject<number>,
  composing: RefObject<boolean>, update: (value: string) => void, owner: string, enabled: boolean) {
  const gateway = useContext(VoiceContext)
  const [state, set] = useState<VoiceState>({ phase: 'idle' })
  const active = useRef<AbortController>()
  const cursor = useRef<number>()
  const restoreFocus = useRef(false)
  const latestUpdate = useRef(update)
  useLayoutEffect(() => {
    latestUpdate.current = update
    if ((!restoreFocus.current && cursor.current === undefined) || !input.current) return
    input.current.focus()
    if (cursor.current !== undefined) input.current.setSelectionRange(cursor.current, cursor.current)
    restoreFocus.current = false
    cursor.current = undefined
  })

  function cancel() {
    active.current?.abort()
    set({ phase: 'idle' })
  }

  function dismiss() {
    restoreFocus.current = true
    cancel()
  }

  useLayoutEffect(() => {
    set(previous => previous.phase === 'idle' ? previous : { phase: 'idle' })
    return () => { active.current?.abort() }
  }, [gateway, owner, enabled])

  function insert(text: string, start: number, end: number) {
    const field = input.current
    if (!field || composing.current) return
    cursor.current = start + text.length
    latestUpdate.current(field.value.slice(0, start) + text + field.value.slice(end))
    set({ phase: 'idle' })
  }

  async function start(confirmed = false) {
    const field = input.current
    if (!gateway || !field || !enabled || active.current || composing.current) return
    if (occupied.has(gateway)) { set({ phase: 'error', message: 'voice.busy' }); return }
    if (!confirmed && !gateway.local) { set({ phase: 'setup' }); return }
    // Re-read the live selection after the dialog, including reconnects and
    // changes made by a different window. Never acquire a mic from stale state.
    let status: VoiceStatus
    try { status = gateway.status() }
    catch { set({ phase: 'error', message: 'voice.disconnected' }); return }
    if (!voiceReady(status.preparation)) { set({ phase: 'setup' }); return }
    if (document.hidden || status.seconds < 1) { set({ phase: 'error', message: 'voice.unavailable' }); return }
    const { value: original, selectionStart, selectionEnd } = field
    const version = edits.current
    const controller = new AbortController()
    const { signal } = controller
    active.current = controller
    occupied.add(gateway)
    let capture: VoiceRecording | undefined
    let limit: number | undefined
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    }
    const hide = () => { if (document.hidden) cancel() }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('pagehide', cancel)
    document.addEventListener('visibilitychange', hide)
    signal.addEventListener('abort', () => {
      window.clearTimeout(limit)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('pagehide', cancel)
      document.removeEventListener('visibilitychange', hide)
      void capture?.dispose().catch(() => undefined)
      occupied.delete(gateway)
      active.current = undefined
    }, { once: true })

    function finish(next: VoiceState) {
      if (signal.aborted) return
      controller.abort()
      set(next)
    }
    try {
      set({ phase: 'requesting' })
      const recording = gateway.recording()
      capture = recording
      await recording.start(() => finish({ phase: 'error', message: 'voice.interrupted' }))
      if (signal.aborted) return
      // A permission prompt can itself blur the window. Only stop live capture.
      window.addEventListener('blur', cancel)
      let stopping = false
      const stop = async () => {
        if (stopping || signal.aborted) return
        stopping = true
        window.removeEventListener('blur', cancel)
        window.clearTimeout(limit)
        set({ phase: 'transcribing' })
        try {
          const audio = await recording.stop(status.seconds)
          if (signal.aborted) return
          const text = (await gateway.transcribe(audio, status.language, signal)).trim()
          if (signal.aborted) return
          if (input.current !== field) { finish({ phase: 'idle' }); return }
          if (!text) { finish({ phase: 'error', message: 'voice.empty' }); return }
          if (composing.current || version !== edits.current || original !== field.value) {
            finish({ phase: 'conflict', text })
            return
          }
          controller.abort()
          insert(text, selectionStart, selectionEnd)
        } catch (error) {
          finish({ phase: 'error', message: failure(error, 'voice.failed') })
        }
      }
      limit = window.setTimeout(stop, status.seconds * 1000)
      set({ phase: 'recording', recording, started: performance.now(), seconds: status.seconds, stop })
    } catch (error) {
      finish({ phase: 'error', message: failure(error, 'voice.interrupted') })
    }
  }

  return {
    gateway, state, start, dismiss,
    settings: () => set({ phase: 'setup' }),
    busy: state.phase !== 'idle' && state.phase !== 'error',
    append: () => {
      const length = input.current?.value.length ?? 0
      if (state.phase === 'conflict') insert(state.text, length, length)
    },
  }
}
