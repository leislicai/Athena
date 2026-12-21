import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { VoiceInputInjected } from '@athena/platform/voice/actions'
import type { VoiceGateway, VoiceStatus } from '../../../client/conversation/voice.ts'

const providerId = 'sensevoice-local' as Parameters<VoiceInputInjected['prepare']>[0]

/** Pin the local recognizer, even if another plugin changes the default. */
function localStatus(actions: VoiceInputInjected): VoiceStatus | undefined {
  const { connected, catalog } = actions.hooks.speechReadiness.getSnapshot()
  const provider = catalog?.providers.find(item => item.id === providerId && item.location === 'host-local')
  if (!connected || !catalog || !provider) return undefined
  return {
    preparation: provider.preparation, sources: provider.downloadSources ?? [],
    language: provider.languages.includes(catalog.selection.language) ? catalog.selection.language : 'auto',
    languages: provider.languages,
    seconds: Math.min(catalog.maxDurationSeconds, Math.floor((catalog.maxAudioBytes - 44) / 32000)),
  }
}

/** Encode the recorder's canonical WAV for the JSON transport in bounded chunks. */
function encode(audio: Uint8Array) {
  let binary = ''
  for (let i = 0; i < audio.length; i += 8192) binary += String.fromCharCode(...audio.subarray(i, i + 8192))
  return btoa(binary)
}

/**
 * Read the optional plugin's injected actions on demand. DSH owns its Remote,
 * reconnecting readiness stream and recorder lifetime. No experimental runtime
 * imports or DSH conversation UI are bundled into the Athena frame.
 */
export function voiceGateway(ctx: Context): VoiceGateway {
  function actions(): VoiceInputInjected {
    const entry = ctx.slots.entries('conversation.input.activity').find(item => item.locale === 'voice-input')
    const face = entry?.inject?.() as Partial<VoiceInputInjected> | undefined
    if (!face?.hooks?.speechReadiness || !face.createRecording || !face.transcribe ||
        !face.configure || !face.prepare || !face.cancelPreparation) throw new Error('Voice plugin unavailable')
    return face as VoiceInputInjected
  }
  return {
    local: ctx.remote.$host.isLoopback,
    status() {
      const status = localStatus(actions())
      if (!status) throw new Error('SenseVoice unavailable')
      return status
    },
    observe(listener) {
      let face: VoiceInputInjected
      try { face = actions() } catch { listener(undefined); return () => undefined }
      const notify = () => listener(localStatus(face))
      const dispose = face.hooks.speechReadiness.subscribe(notify)
      notify()
      return dispose
    },
    configure: language => actions().configure({ language }),
    prepare: source => actions().prepare(providerId, source ? { downloadSource: source } : {}),
    cancelPreparation: () => actions().cancelPreparation(providerId),
    recording: () => actions().createRecording(),
    async transcribe(audio, language, signal) {
      const face = actions()
      if (!localStatus(face)) throw new Error('SenseVoice disconnected')
      const result = await face.transcribe({ providerId, language, audioBase64: encode(audio) }, signal)
      if (!result.ok) throw result.error
      return result.value.text
    },
  }
}
