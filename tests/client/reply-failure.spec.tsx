// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { RecoveryContext, ReplyFailure } from '../../client/conversation/reply-failure.tsx'
import { zh } from '../../client/locales.ts'
import type { ProviderDisplayState } from '../../client/state/model-connections.ts'

it('offers settings only for a confirmed current model problem and preserves stop semantics', () => {
  const openSettings = vi.fn()
  const view = (currentState: ProviderDisplayState | null, latest = true, stopped = false) =>
    <RecoveryContext.Provider value={{ openSettings, models: { currentState, status: 'ready', providers: [] } }}>
      <ReplyFailure t={key => zh[key]} latest={latest} stopped={stopped} />
    </RecoveryContext.Provider>
  const ui = render(view('unconfigured'))
  expect(screen.getByText(zh['messages.modelMissing'])).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: zh['settings.models'] }))
  expect(openSettings).toHaveBeenCalledOnce()
  ui.rerender(view('failed'))
  expect(screen.getByText(zh['messages.modelFailed'])).toBeTruthy()
  for (const next of [view(null), view('available'), view('unconfigured', false)]) {
    ui.rerender(next)
    expect(screen.queryByRole('button')).toBeNull()
  }
  ui.rerender(view('unconfigured', true, true))
  expect(screen.getByText(zh['messages.stopped'])).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  ui.unmount()
})
