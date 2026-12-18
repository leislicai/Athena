// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { Composer } from '../../client/conversation/composer.tsx'
import { renderTurnRow } from '../../client/conversation/turn-row.tsx'
import { finalReplyIds } from '../../client/conversation/turn-presentation.ts'
import type { ConversationState } from '../../client/state/shared-conversation.ts'
import { ClarificationOptions } from '../../client/conversation/clarification-options.tsx'

afterEach(cleanup)
const options = ['只讲进度', '申请扩大试点', '争取预算', '先给一版']
const slides = ['给客户介绍产品', '向领导汇报', '给新人培训', '先给一版']
it.each(['先给一版', '申请扩大试点', '给客户介绍产品'])('lets the user edit %s in the actual composer and only submit once', async choice => {
  const presentation = choice === '给客户介绍产品'
  const send = vi.fn(async (_text: string) => true)
  function Pane() {
    const [draft, setDraft] = useState('')
    const [answered, setAnswered] = useState(false)
    const state: ConversationState = {
      phase: 'subscribed', sessionId: 's', activity: null, running: false, sending: false,
      error: null, draft, streaming: [], modelSelection: null, modelError: false,
      messages: [
        { id: '1', role: 'assistant', text: presentation ? '这份 PPT 主要给谁看？' : '这次汇报希望达成什么？',
          settled: true, clarificationOptions: presentation ? slides : options },
        ...(answered ? [{ id: '2', role: 'user' as const, text: '已回答' }] : []),
      ],
    }
    const t = (key: AthenaKey) => zh[key]
    const props = {
      t, state, setDraft, blocked: false, messageResources: {}, reactions: {}, resultsFor: () => [],
      workState: { messageArtifacts: {} }, finalReplies: finalReplyIds(state.messages),
      cards: { bindings: new Map(), tasks: new Map(), plans: new Map(), results: new Map() },
    }
    return <>
      {renderTurnRow(props as unknown as Parameters<typeof renderTurnRow>[0])}
      <Composer t={t} state={state} conversation={{ setDraft, stop: vi.fn(), send: async text => {
        setAnswered(true)
        return send(text)
      } }} focusTick={0} assistants={[]} assistantChoice={null} onAssistantChoice={vi.fn()} />
    </>
  }
  render(<Pane />)
  fireEvent.click(screen.getByRole('button', { name: choice }))
  expect(send).not.toHaveBeenCalled()
  expect(screen.getByDisplayValue(choice)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '先给一版' })).toBeNull()
  const edited = choice + '，只讲两分钟'
  fireEvent.change(screen.getByRole('textbox'), { target: { value: edited } })
  fireEvent.click(screen.getByRole('button', { name: zh['composer.send'] }))
  await waitFor(() => expect(screen.getByDisplayValue('')).toBeTruthy())
  expect(send).toHaveBeenCalledExactlyOnceWith(edited)
  expect(screen.queryByRole('button', { name: choice })).toBeNull()
})

it('disables choices during work, then permits opting out of questions', () => {
  const setDraft = vi.fn()
  const props = { options, draft: '', setDraft }
  const { rerender } = render(<ClarificationOptions {...props} busy />)
  expect(screen.queryByRole('button')).toBeNull()
  rerender(<ClarificationOptions {...props} busy={false} />)
  fireEvent.click(screen.getByRole('button', { name: '先给一版' }))
  expect(setDraft).toHaveBeenCalledExactlyOnceWith('先给一版')
})
