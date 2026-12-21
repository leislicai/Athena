import { createContext } from 'react'

export type VoicePreparation =
  | { phase: 'unprepared' | 'checking' | 'loading' | 'cancelling' | 'cancelled' | 'ready' | 'standby' | 'waking' }
  | { phase: 'downloading'; resource: string; completedBytes: number; totalBytes?: number }
  | { phase: 'failed'; download?: { reason: string } }

export interface VoiceStatus {
  preparation: VoicePreparation
  language: string
  languages: readonly string[]
  sources: readonly string[]
  seconds: number
}

export interface VoiceRecording {
  start(interrupted: () => void): Promise<void>
  amplitude(): number
  stop(seconds: number): Promise<Uint8Array>
  dispose(): Promise<void>
}

/** The composer only sees the Host's local provider and a single bounded capture. */
export interface VoiceGateway {
  local: boolean
  status(): VoiceStatus
  observe(listener: (status: VoiceStatus | undefined) => void): () => void
  prepare(source: string): Promise<void>
  cancelPreparation(): Promise<void>
  configure(language: string): Promise<void>
  recording(): VoiceRecording
  transcribe(audio: Uint8Array, language: string, signal: AbortSignal): Promise<string>
}

export function voiceReady({ phase }: VoicePreparation) {
  return phase === 'ready' || phase === 'standby' || phase === 'waking'
}

export const VoiceContext = createContext<VoiceGateway | undefined>(undefined)
