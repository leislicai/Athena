// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AthenaResourceRef } from '@athena/contracts'
import type { AssistantChoice } from '../../client/state/assistants.ts'
import type { SharedConversation } from '../../client/state/shared-conversation.ts'
import { zh } from '../../client/locales.ts'
import { Composer, sendComposerDraft, type ComposerProps } from '../../client/conversation/composer.tsx'

afterEach(cleanup)

describe('resource composer send', () => {
  it('keeps text and selected refs when one send fails', async () => {
    const refs: readonly AthenaResourceRef[] = [{ fileId: 'file-a', versionId: 'version-2', purpose: 'conversation-message' }]
    const send = vi.fn<SharedConversation['send']>(async () => false)
    const setDraft = vi.fn<SharedConversation['setDraft']>()
    const clearResources = vi.fn()

    const sent = await sendComposerDraft({ send, setDraft }, 'use this file', refs, clearResources)

    expect(sent).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('use this file', refs, undefined)
    expect(setDraft).not.toHaveBeenCalled()
    expect(clearResources).not.toHaveBeenCalled()
  })

  it('clears the text and resource draft after one accepted send', async () => {
    const refs: readonly AthenaResourceRef[] = [{ fileId: 'file-a', versionId: 'version-2', purpose: 'conversation-message' }]
    const send = vi.fn<SharedConversation['send']>(async () => true)
    const setDraft = vi.fn<SharedConversation['setDraft']>()
    const clearResources = vi.fn()

    await sendComposerDraft({ send, setDraft }, 'use this file', refs, clearResources)

    expect(send).toHaveBeenCalledTimes(1)
    expect(setDraft).toHaveBeenCalledOnce()
    expect(setDraft).toHaveBeenCalledWith('')
    expect(clearResources).toHaveBeenCalledOnce()
  })

  it('passes the one-shot assistant and clears its choice after a failed send while retaining drafts', async () => {
    const refs: readonly AthenaResourceRef[] = [{ fileId: 'file-a', versionId: 'version-2', purpose: 'conversation-message' }]
    const choice: AssistantChoice = { assistantId: 'assistant-a', versionId: 'version-3' }
    const send = vi.fn<SharedConversation['send']>(async () => false)
    const setDraft = vi.fn<SharedConversation['setDraft']>()
    const clearAssistant = vi.fn()
    const clearResources = vi.fn()

    const sent = await sendComposerDraft({ send, setDraft }, 'use this file', refs, clearResources, choice, clearAssistant)

    expect(sent).toBe(false)
    expect(send).toHaveBeenCalledWith('use this file', refs, choice)
    expect(clearAssistant).toHaveBeenCalledOnce()
    expect(setDraft).not.toHaveBeenCalled()
    expect(clearResources).not.toHaveBeenCalled()
  })
})

it('shows active assistants by origin and sends the current version of the selected assistant', () => {
  const personal = { assistantId: 'personal', name: '最新产品助手', category: 'general', origin: 'personal',
    state: 'active', headVersionId: 'version-3', headVersion: 3, createdAt: '', updatedAt: '' } as const
  const send = vi.fn<SharedConversation['send']>(async () => false)
  const props: ComposerProps = {
    t: key => zh[key],
    conversation: { send, stop: vi.fn(), setDraft: vi.fn() },
    state: { phase: 'subscribed', sessionId: 'session', messages: [], activity: null, running: false, sending: false,
      error: null, draft: '梳理需求', streaming: [], modelSelection: null, modelError: false },
    focusTick: 0,
    assistants: [personal, { ...personal, assistantId: 'system', name: '系统通用助手', origin: 'default' },
      { ...personal, assistantId: 'disabled', name: '已停用助手', state: 'disabled' }],
    assistantChoice: { assistantId: 'personal', versionId: 'version-2' },
    onAssistantChoice: vi.fn(),
  }
  render(createElement(Composer, props))
  expect((screen.getByRole('combobox', { name: '本次对话助手' }) as HTMLSelectElement).value).toBe('personal')
  expect(screen.getByRole('group', { name: '个人助手' })).toBeTruthy()
  expect(screen.getByRole('group', { name: '系统助手' })).toBeTruthy()
  expect(screen.queryByRole('option', { name: '已停用助手' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  expect(send).toHaveBeenCalledWith('梳理需求', [], { assistantId: 'personal', versionId: 'version-3' })
})
