// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Composer } from '../../client/conversation/composer.tsx'
import { VoiceContext, type VoicePreparation } from '../../client/conversation/voice.ts'
import { voiceGateway } from '../../adapters/dsh/client/voice.ts'
import { zh, type AthenaKey } from '../../client/locales.ts'

const proto = HTMLDialogElement.prototype
const methods = Object.getOwnPropertyDescriptors(proto)
beforeEach(() => {
  proto.showModal = function () { this.open = true }
  proto.close = function () { this.open = false }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const key of ['showModal', 'close'] as const) {
    if (methods[key]) Object.defineProperty(proto, key, methods[key])
    else Reflect.deleteProperty(proto, key)
  }
})

const button = (key: AthenaKey) => screen.getByRole('button', { name: zh[key] })
const input = () => screen.getByRole<HTMLTextAreaElement>('textbox')
const click = (key: AthenaKey) => fireEvent.click(button(key))

/** Fake the DSH slot boundary. Exercise the real adapter, composer and settings. */
function fixture(initial: VoicePreparation = { phase: 'standby' }, local = true) {
  const send = vi.fn(async () => true)
  const capture = {
    start: vi.fn(async (_interrupted: () => void) => undefined),
    stop: vi.fn(async (_seconds: number) => Uint8Array.of(0, 1, 255)),
    amplitude: () => 0.2,
    dispose: vi.fn(async () => undefined),
  }
  const provider = {
    id: 'sensevoice-local', location: 'host-local', preparation: initial, languages: ['auto', 'zh', 'yue'],
    downloadSources: ['https://first.example', 'https://second.example'],
  }
  const snapshot = {
    connected: true,
    catalog: {
      providers: [provider], selection: { providerId: 'another-provider', language: 'auto' },
      maxDurationSeconds: 120, maxAudioBytes: 4 * 1024 * 1024,
    },
  }
  const subscribers = new Set<() => void>()
  const update = (preparation?: VoicePreparation) => act(() => {
    if (preparation) provider.preparation = preparation
    subscribers.forEach(notify => notify())
  })
  const actions = {
    hooks: { speechReadiness: { getSnapshot: () => snapshot, subscribe: (fn: () => void) => {
      subscribers.add(fn)
      return () => subscribers.delete(fn)
    } } },
    configure: vi.fn(async ({ language }: { language: string }) => {
      snapshot.catalog.selection.language = language
      update()
    }),
    prepare: vi.fn(async () => undefined),
    cancelPreparation: vi.fn(async () => undefined),
    createRecording: vi.fn(() => capture),
    transcribe: vi.fn(async (_request: unknown, _signal: AbortSignal) => ({ ok: true, value: { text: '  明天下午三点  ' } })),
  }
  const gateway = voiceGateway({
    remote: { $host: { isLoopback: local } },
    slots: { entries: (name: string) => name === 'conversation.input.activity'
      ? [{ locale: 'voice-input', inject: () => actions }] : [] },
  } as unknown as Parameters<typeof voiceGateway>[0])
  function Pane({ owner = 'first', compact = false, session = 'main' } = {}) {
    const [draft, setDraft] = useState('请在今天开会')
    return <VoiceContext.Provider value={gateway}>
      <Composer draftOwner={owner} t={key => zh[key]} conversation={{ send, setDraft, stop: vi.fn() }}
        compact={compact} focusTick={0} assistants={[]} assistantChoice={null} onAssistantChoice={vi.fn()}
        state={{ phase: 'subscribed', sessionId: session, running: false, messages: [], activity: null,
          sending: false, draft, error: null, streaming: [], modelSelection: null, modelError: false }}/>
    </VoiceContext.Provider>
  }
  return { Pane, send, capture, actions, update, subscribers, snapshot, provider }
}

async function begin() {
  click('voice.input')
  await screen.findByRole('button', { name: zh['voice.stop'] })
}

it('prepares only on request, follows verified progress and never records automatically', async () => {
  const f = fixture({ phase: 'unprepared' })
  render(<f.Pane/>)
  expect(f.subscribers.size).toBe(0)
  click('voice.input')
  expect(screen.getByText(zh['voice.install'])).toBeTruthy()
  expect(f.actions.prepare).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(zh['voice.source']), { target: { value: 'https://second.example' } })
  await act(async () => { click('voice.prepare') })
  expect(f.actions.prepare).toHaveBeenCalledWith('sensevoice-local', { downloadSource: 'https://second.example' })
  f.update({ phase: 'downloading', resource: 'model', completedBytes: 10, totalBytes: 200 })
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('10')
  await act(async () => { click('voice.cancelSetup') })
  expect(f.actions.cancelPreparation).toHaveBeenCalledWith('sensevoice-local')
  f.update({ phase: 'cancelled' })
  expect(screen.getByText(zh['voice.cancelled'])).toBeTruthy()
  f.update({ phase: 'failed', download: { reason: 'integrity' } })
  expect(screen.getByRole('alert').textContent).toBe(zh['voice.integrity'])
  await act(async () => { click('action.retry') })
  expect(f.actions.prepare).toHaveBeenCalledTimes(2)
  f.update({ phase: 'ready' })
  expect(button('voice.start')).toBeTruthy()
  expect(f.actions.createRecording).not.toHaveBeenCalled()
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
  expect(f.subscribers.size).toBe(0)
  expect(document.activeElement).toBe(input())
  expect(input().value).toBe('请在今天开会')
})

it('observes settings only while open and captures the language at recording start', async () => {
  const f = fixture()
  render(<f.Pane compact/>)
  click('chat.attach')
  click('voice.settings')
  await act(async () => { fireEvent.change(screen.getByLabelText(zh['voice.language']), { target: { value: 'yue' } }) })
  expect(f.actions.configure).toHaveBeenCalledWith({ language: 'yue' })
  expect(f.actions.createRecording).not.toHaveBeenCalled()
  await act(async () => { click('voice.start') })
  expect(f.subscribers.size).toBe(0)
  f.snapshot.catalog.selection.language = 'zh'
  await act(async () => { click('voice.stop') })
  expect(f.actions.transcribe).toHaveBeenCalledWith(
    { providerId: 'sensevoice-local', language: 'yue', audioBase64: 'AAH/' }, expect.any(AbortSignal))
})

it('asks for explicit recording consent on a remote host even with a ready cache', async () => {
  const f = fixture({ phase: 'ready' }, false)
  render(<f.Pane/>)
  click('voice.input')
  expect(screen.getByText(zh['voice.remote'].replace('{host}', window.location.host))).toBeTruthy()
  expect(f.actions.createRecording).not.toHaveBeenCalled()
  await act(async () => { click('voice.start') })
  expect(f.capture.start).toHaveBeenCalledOnce()
})

it('checks readiness again when confirming from an outdated setup screen', () => {
  const f = fixture({ phase: 'ready' }, false)
  render(<f.Pane/>)
  click('voice.input')
  f.snapshot.connected = false
  click('voice.start')
  expect(screen.getByRole('alert').textContent).toBe(zh['voice.disconnected'])
  expect(f.actions.createRecording).not.toHaveBeenCalled()
})

it.each(['cloud', 'offline'] as const)('refuses a %s recognizer and keeps typing available', kind => {
  const f = fixture()
  if (kind === 'cloud') f.provider.location = 'cloud'
  else f.snapshot.connected = false
  render(<f.Pane/>)
  click('voice.input')
  expect(screen.getByRole('alert').textContent).toBe(zh['voice.disconnected'])
  expect(f.actions.createRecording).not.toHaveBeenCalled()
  expect(button('composer.send').hasAttribute('disabled')).toBe(false)
})

it('replaces the captured selection once and sends only on the next explicit user action', async () => {
  const f = fixture()
  render(<f.Pane/>)
  input().setSelectionRange(2, 4)
  await begin()
  fireEvent.keyDown(input(), { key: 'Enter' })
  expect(button('composer.send').hasAttribute('disabled')).toBe(true)
  click('voice.stop')
  await waitFor(() => expect(input().value).toBe('请在明天下午三点开会'))
  expect(document.activeElement).toBe(input())
  expect(input().selectionStart).toBe(8)
  expect(f.capture.stop).toHaveBeenCalledWith(120)
  expect(f.actions.transcribe).toHaveBeenCalledOnce()
  expect(f.send).not.toHaveBeenCalled()
  await act(async () => { click('composer.send') })
  expect(f.send).toHaveBeenCalledWith('请在明天下午三点开会', [], undefined)
})

it('protects edits while transcribing, including retyping identical text', async () => {
  const f = fixture()
  const result = Promise.withResolvers<{ ok: boolean; value: { text: string } }>()
  f.actions.transcribe.mockReturnValueOnce(result.promise)
  render(<f.Pane/>)
  await begin()
  await act(async () => { click('voice.stop') })
  fireEvent.change(input(), { target: { value: '临时修改' } })
  fireEvent.change(input(), { target: { value: '请在今天开会' } })
  fireEvent.keyDown(input(), { key: 'Enter' })
  await act(async () => { result.resolve({ ok: true, value: { text: '，记得带上会议材料' } }) })
  expect(f.send).not.toHaveBeenCalled()
  expect(input().value).toBe('请在今天开会')
  click('voice.append')
  expect(input().value).toBe('请在今天开会，记得带上会议材料')
})

it('releases a pending permission request on Escape and ignores its late grant', async () => {
  const f = fixture()
  const grant = Promise.withResolvers<undefined>()
  f.capture.start.mockReturnValueOnce(grant.promise)
  render(<f.Pane/>)
  click('voice.input')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(f.capture.dispose).toHaveBeenCalledOnce()
  await act(async () => { grant.resolve(undefined) })
  expect(screen.queryByText(zh['voice.recording'])).toBeNull()
  expect(f.actions.transcribe).not.toHaveBeenCalled()
})

it('cancels live capture on window blur, allowing a permission sheet to take focus first', async () => {
  const f = fixture()
  const grant = Promise.withResolvers<undefined>()
  f.capture.start.mockReturnValueOnce(grant.promise)
  render(<f.Pane/>)
  click('voice.input')
  fireEvent(window, new Event('blur'))
  expect(f.capture.dispose).not.toHaveBeenCalled()
  await act(async () => { grant.resolve(undefined) })
  fireEvent(window, new Event('blur'))
  expect(f.capture.dispose).toHaveBeenCalledOnce()
  expect(f.actions.transcribe).not.toHaveBeenCalled()
  expect(input().value).toBe('请在今天开会')
})

it('does not overwrite IME composition or retain unwanted text after discard', async () => {
  const f = fixture()
  render(<f.Pane/>)
  await begin()
  fireEvent.compositionStart(input())
  await act(async () => { click('voice.stop') })
  fireEvent.compositionEnd(input())
  click('voice.discard')
  expect(input().value).toBe('请在今天开会')
  expect(document.activeElement).toBe(input())
  expect(f.send).not.toHaveBeenCalled()
})

it('releases the microphone if the device ends the capture and ignores a late callback', async () => {
  const f = fixture()
  render(<f.Pane/>)
  await begin()
  const interrupted = f.capture.start.mock.calls[0]![0]
  act(interrupted)
  expect(screen.getByRole('alert').textContent).toBe(zh['voice.interrupted'])
  expect(f.capture.dispose).toHaveBeenCalledOnce()
  await begin()
  act(interrupted)
  expect(button('voice.stop')).toBeTruthy()
})

it('does not upload a recording if the local provider is no longer available', async () => {
  const f = fixture()
  render(<f.Pane/>)
  await begin()
  f.provider.location = 'cloud'
  click('voice.stop')
  expect((await screen.findByRole('alert')).textContent).toBe(zh['voice.failed'])
  expect(f.actions.transcribe).not.toHaveBeenCalled()
  expect(input().value).toBe('请在今天开会')
})

it.each(['session', 'work', 'hide', 'cancel', 'unmount'] as const)('discards late results on %s', async reason => {
  const f = fixture()
  const result = Promise.withResolvers<{ ok: boolean; value: { text: string } }>()
  f.actions.transcribe.mockReturnValueOnce(result.promise)
  const tree = render(<f.Pane/>)
  await begin()
  await act(async () => { click('voice.stop') })
  const signal = f.actions.transcribe.mock.calls[0]![1]
  expect(signal.aborted).toBe(false)
  if (reason === 'session') tree.rerender(<f.Pane session="side"/>)
  if (reason === 'work') tree.rerender(<f.Pane owner="second"/>)
  if (reason === 'hide') {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
  }
  if (reason === 'cancel') click('voice.cancel')
  if (reason === 'unmount') tree.unmount()
  expect(signal.aborted).toBe(true)
  await act(async () => { result.resolve({ ok: true, value: { text: '迟到结果' } }) })
  if (reason !== 'unmount') expect(input().value).toBe('请在今天开会')
})

it('grants only one pane a recording and releases it for the other on cancellation', async () => {
  const f = fixture()
  render(<><section><f.Pane/></section><section><f.Pane compact/></section></>)
  const [left, right] = screen.getAllByRole('button', { name: zh['voice.input'] })
  await act(async () => { fireEvent.click(left!) })
  fireEvent.click(right!)
  expect(within(right!.closest('section')!).getByRole('alert').textContent).toBe(zh['voice.busy'])
  expect(f.actions.createRecording).toHaveBeenCalledOnce()
  click('voice.cancel')
  expect(f.capture.dispose).toHaveBeenCalledOnce()
  await act(async () => { click('action.retry') })
  expect(f.actions.createRecording).toHaveBeenCalledTimes(2)
})

it('caps the timer at the effective WAV byte limit and stops only once', async () => {
  vi.useFakeTimers()
  const f = fixture()
  f.snapshot.catalog.maxAudioBytes = 32044
  render(<f.Pane/>)
  await act(async () => { click('voice.input') })
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(f.capture.stop).toHaveBeenCalledExactlyOnceWith(1)
  expect(f.actions.transcribe).toHaveBeenCalledOnce()
  expect(f.send).not.toHaveBeenCalled()
})

it.each(['permission', 'deviceMissing', 'unavailable', 'interrupted'] as const)('explains %s and allows retry', async kind => {
  const f = fixture()
  f.capture.start.mockRejectedValueOnce({ kind })
  render(<f.Pane/>)
  click('voice.input')
  expect((await screen.findByRole('alert')).textContent).toBe(zh[`voice.${kind}`])
  expect(f.capture.dispose).toHaveBeenCalledOnce()
  await act(async () => { click('action.retry') })
  expect(button('voice.stop')).toBeTruthy()
})

it('handles silence without overwriting or sending a draft', async () => {
  const f = fixture()
  f.actions.transcribe.mockResolvedValueOnce({ ok: true, value: { text: '  ' } })
  render(<f.Pane/>)
  await begin()
  click('voice.stop')
  expect((await screen.findByRole('alert')).textContent).toBe(zh['voice.empty'])
  expect(input().value).toBe('请在今天开会')
  expect(f.send).not.toHaveBeenCalled()
})
