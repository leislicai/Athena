import { useEffect, useState } from 'react'
import type { AthenaKey } from '../locales.ts'
import type { useVoiceInput } from './use-voice-input.ts'
import { VoiceSettings } from './voice-settings.tsx'
import css from './voice.module.css'

type Voice = ReturnType<typeof useVoiceInput>
const clock = (seconds: number) => [Math.floor(seconds / 60), Math.floor(seconds % 60)]
  .map(value => String(value).padStart(2, '0')).join(':')

// Keep meter updates out of the composer and conversation render loop.
function RecordingMeter({ state }: { state: Extract<Voice['state'], { phase: 'recording' }> }) {
  const [tick, setTick] = useState({ seconds: 0, level: 0 })
  useEffect(() => {
    const timer = window.setInterval(() => setTick({
      seconds: Math.min(state.seconds, (performance.now() - state.started) / 1000),
      level: Math.min(1, state.recording.amplitude() * 8),
    }), 100)
    return () => window.clearInterval(timer)
  }, [state])
  return <>
    <span className={css.meter} aria-hidden="true"><span style={{ transform: 'scaleX(' + tick.level + ')' }}/></span>
    <span className={css.clock}>{clock(tick.seconds)} / {clock(state.seconds)}</span>
  </>
}

export function VoiceBar({ voice, t }: { voice: Voice; t: (key: AthenaKey) => string }) {
  const { state, gateway, dismiss, start } = voice
  if (!gateway || state.phase === 'idle') return null
  if (state.phase === 'setup') return <VoiceSettings gateway={gateway} t={t} close={dismiss} start={() => void start(true)}/>
  if (state.phase === 'error') return <div className={css.bar}>
    <span role="alert">{t(state.message)}</span>
    <button type="button" onClick={() => void start()}>{t('action.retry')}</button>
    <button type="button" onClick={dismiss}>{t('reply.close')}</button>
  </div>
  if (state.phase === 'conflict') return <div className={css.bar}>
    <div className={css.preview} role="status">{t('voice.conflict')}<p>{state.text}</p></div>
    <button type="button" onClick={dismiss}>{t('voice.discard')}</button>
    <button type="button" className={css.accept} onClick={voice.append}>{t('voice.append')}</button>
  </div>
  return <div className={css.bar}>
    <span role="status">{t(`voice.${state.phase}`)}</span>
    {state.phase === 'recording' && <RecordingMeter state={state}/>}
    <button type="button" onClick={dismiss}>{t('voice.cancel')}</button>
  </div>
}
