// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { AthenaPlanValue, AthenaToolConnectionProbeValue } from '@athena/contracts'
import { PlanEditor } from '../../client/conversation/plan-editor.tsx'
import { ToolSources } from '../../client/settings/tool-sources.tsx'
import { AssistantStore } from '../../client/state/assistants.ts'
import { en, zh, type AthenaKey } from '../../client/locales.ts'

afterEach(cleanup)
const t = (key: AthenaKey) => zh[key]
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const plan: AthenaPlanValue = {
  planId: 'p1', taskId: 'task', version: 2, status: 'proposed', createdAt: '2026-12-20T09:00:00Z', summary: '汇总周报',
  steps: [{stepId: 'a', title: '核对排期', status: 'pending', seq: 1}],
}

it('follows added and removed plan steps, preserves step ids, and protects a busy editor', () => {
  const onSubmit = vi.fn()
  const onCancel = vi.fn()
  const show = (busy: boolean) => <PlanEditor {...{ t, plan, busy, onCancel, onSubmit }} />
  const view = render(show(false))
  const dialog = screen.getByRole('dialog', { name: t('work.editor.title') })
  expect(document.activeElement).toBe(screen.getByLabelText(t('work.editor.summary')))
  const titles = () => screen.getAllByLabelText(t('work.editor.stepTitle'))
  const add = button(t('work.editor.addStep'))
  fireEvent.click(add)
  expect(document.activeElement).toBe(titles()[1])
  fireEvent.change(titles()[1]!, { target: { value: '  邀请作者  ' } })
  fireEvent.click(add)
  fireEvent.click(screen.getAllByLabelText(t('work.editor.remove'))[2]!)
  expect(document.activeElement).toBe(titles()[1])
  view.rerender(show(true))
  fireEvent.keyDown(dialog, { key: 'Escape' })
  fireEvent.submit(dialog)
  expect(onCancel).not.toHaveBeenCalled()
  expect(onSubmit).not.toHaveBeenCalled()
  view.rerender(show(false))
  click(t('work.editor.save'))
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith([{ stepId: 'a', title: '核对排期' }, { title: '邀请作者' }], '汇总周报')
  clickStepRemove()
  clickStepRemove()
  expect(document.activeElement).toBe(add)
  expect(button(t('work.editor.save'))).toHaveProperty('disabled', true)
  function clickStepRemove() { fireEvent.click(screen.getAllByLabelText(t('work.editor.remove'))[0]!) }
})

it('keeps a nested removal separate from the connection editor and prevents a stale decision', async () => {
  const store = new AssistantStore({} as never)
  const remove = vi.spyOn(store, 'removeToolConnection').mockResolvedValue(true)
  const close = vi.fn()
  const name = 'bookstore-schedule'
  const show = (revision: number) => <ToolSources t={key => en[key]} store={store} close={close}
    state={{ ...store.getSnapshot(), toolSources: {revision, connections:[{name,state:'disabled'}], plugins:[]} }}/>
  const view = render(show(1))
  const dialog = screen.getByRole('dialog', {name: en['prefs.sources']})
  expect(document.activeElement).toBe(button('Done'))
  const trigger = within(dialog).getByRole('button',{name:'Remove'})
  trigger.focus()
  fireEvent.click(trigger)
  const decision = screen.getByRole('alertdialog')
  expect(within(decision).getByText(name)).toBeTruthy()
  expect(document.activeElement).toBe(button('Cancel'))
  view.rerender(show(2))
  expect(within(decision).getByRole('alert').textContent).toBe(en['sources.changed'])
  fireEvent.click(within(decision).getByRole('button',{name:'Remove'}))
  expect(remove).not.toHaveBeenCalled()
  fireEvent.keyDown(decision, {key:'Escape'})
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(trigger)
  await act(async()=>{fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Remove'}))})
  expect(remove).toHaveBeenCalledExactlyOnceWith(name)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(close).not.toHaveBeenCalled()
  store.dispose()
})

it('keeps discovery tied to the current draft and never echoes invalid header values in an error', async () => {
  const store = new AssistantStore({} as never)
  const result = Promise.withResolvers<AthenaToolConnectionProbeValue>()
  const discover = vi.spyOn(store,'previewToolConnection').mockReturnValue(result.promise)
  const save = vi.spyOn(store,'saveToolConnection').mockResolvedValue(true)
  const close = vi.fn()
  render(<ToolSources t={t} store={store} state={store.getSnapshot()} close={close}/>)
  const name = screen.getByLabelText(t('sources.name'))
  const url = screen.getByLabelText(t('sources.url'))
  const change = (field: HTMLElement, value: string) => fireEvent.change(field, { target: {value} })
  change(name, 'bookstore')
  change(url, 'https://example.invalid/one')
  const submit = button(t('sources.save'))
  fireEvent.submit(submit.form!)
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(t('sources.advanced')))
  const headers = screen.getByLabelText(t('sources.headers'))
  change(headers, 'invalid-header-value')
  click(t('sources.discover'))
  expect(screen.getByRole('alert').textContent).toBe(t('sources.invalid'))
  expect(discover).not.toHaveBeenCalled()
  change(headers, '{}')
  click(t('sources.discover'))
  expect(url.matches(':disabled')).toBe(true)
  fireEvent.keyDown(screen.getByRole('dialog'), {key:'Escape'})
  expect(close).not.toHaveBeenCalled()
  await act(async()=>{result.resolve({ connected:true, toolNames:['list_events'] })})
  expect(screen.getByText('list_events')).toBeTruthy()
  expect(submit).toHaveProperty('disabled',false)
  change(url, 'https://example.invalid/two')
  expect(screen.queryByText('list_events')).toBeNull()
  expect(submit).toHaveProperty('disabled',true)
  await act(async()=>{click(t('sources.discover'))})
  await act(async()=>{fireEvent.click(submit)})
  expect(save).toHaveBeenCalledExactlyOnceWith({config:expect.objectContaining({name:'bookstore',url:'https://example.invalid/two'})})
  store.dispose()
})
