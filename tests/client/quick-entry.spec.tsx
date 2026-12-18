// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { Topbar } from '../../client/shell/topbar.tsx'
import { QuickFlyout } from '../../client/shell/quick-flyout.tsx'
import { modelConnectionsFixture } from './model-connections-fixture.ts'

const t = (key: AthenaKey) => zh[key]
afterEach(cleanup)

it.each([true, false])('orders the same three workspace controls with chat=%s', chat => {
  const { store } = modelConnectionsFixture()
  const settings = vi.fn(), split = vi.fn(), toggle = vi.fn()
  const view = render(<Topbar title="Athena" models={{ ...store.getSnapshot(), currentState: 'available' }}
    {...chat ? {} : { onBack: vi.fn(), backLabel: '返回聊天' }}
    t={t} onModelSettings={settings} onQuick={toggle} onSplit={split} />)
  const buttons = view.getAllByRole('button')
  expect(buttons.slice(-3).map(item => item.textContent)).toEqual(['模型可用', '并排聊天', '快捷面板'])
  for (const button of buttons.slice(-3)) fireEvent.click(button)
  expect(settings).toHaveBeenCalledOnce()
  expect(split).toHaveBeenCalledOnce()
  expect(toggle).toHaveBeenCalledOnce()
  if (chat) {
    fireEvent.click(buttons[0]!)
    expect(toggle).toHaveBeenCalledTimes(2)
  }
  store.dispose()
})

it('keeps the panel open for nested dialogs and returns focus after Escape', () => {
  function Page() {
    const [open, setOpen] = useState(false)
    return <>
      <button aria-controls="athena-quick" onClick={() => setOpen(!open)}>Athena</button>
      {open && <QuickFlyout overlay t={t} onClose={() => setOpen(false)}><input aria-label="草稿" /></QuickFlyout>}
    </>
  }
  render(<Page />)
  const opener = screen.getByRole('button', { name: 'Athena' })
  opener.focus()
  fireEvent.click(opener)
  const aside = screen.getByRole('complementary')
  const modal = document.createElement('dialog')
  modal.setAttribute('open', '')
  document.body.appendChild(modal)
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.pointerDown(modal)
  expect(within(aside).getByRole('textbox').isConnected).toBe(true)
  modal.remove()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(document.activeElement).toBe(opener)
  fireEvent.click(opener)
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('complementary')).toBeNull()
})

it('keeps a docked sidebar open while the workspace is in use', () => {
  const onClose = vi.fn()
  render(<><input aria-label="正文" /><QuickFlyout t={t} onClose={onClose}>内容</QuickFlyout></>)
  const input = screen.getByRole('textbox')
  fireEvent.pointerDown(input)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('work.drawer.close') }))
  expect(onClose).toHaveBeenCalledOnce()
})
