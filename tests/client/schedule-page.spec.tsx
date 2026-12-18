// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SchedulePage } from '../../client/schedules/page.tsx'
import { ScheduleContext, ScheduleCard } from '../../client/schedules/context.tsx'
import { zh } from '../../client/locales.ts'
import { zh as labels } from '../../client/locales/schedules.ts'
import type { AthenaScheduleRequest } from '@athena/contracts'

afterEach(cleanup)
const item = {
  id: 'schedule-1', title: '简报', prompt: '生成简报', scheduledAt: '2026-12-17T10:00:00Z', status: 'active',
  timing: 'daily', format: 'md', scope: 'independent', destination: 'main', origin: '主聊', mode: 'report', updatedAt: 'revision',
}
it('opens the correct schedule and previews the exact file from a history record', async () => {
  const open = vi.fn()
  const openFile = vi.fn()
  const api = vi.fn(async () => ({
    items: [item], runs: [{
      id: 'r', time: item.scheduledAt, status: 'delivered', body: '简报正文',
      file: { name: '简报.md', fileId: 'f', versionId: 'v' }
    }]
  }))
  render(<ScheduleContext.Provider value={{ api, id: item.id, open, labels }}>
    <ScheduleCard card={item} />
    <SchedulePage library={{ openFile } as never} t={key => zh[key]} fallback={null} />
  </ScheduleContext.Provider>)
  fireEvent.click(screen.getByText('查看定时任务'))
  expect(open).toHaveBeenCalledWith('schedule-1')
  fireEvent.click(await screen.findByText('运行记录'))
  fireEvent.click(await screen.findByText('简报.md'))
  expect(openFile).toHaveBeenCalledWith('f', 'v')
  expect(api).toHaveBeenCalledWith({ action: 'history', id: item.id })
})
it('creates a local daily rule with automatic intent, and needs confirmation before removal', async () => {
  const api = vi.fn(async (r: AthenaScheduleRequest) => ({ items: r.action === 'delete' ? [] : [item], runs: [] }))
  render(<ScheduleContext.Provider value={{ api, open: vi.fn(), labels }}>
    <SchedulePage library={{} as never} t={key => zh[key]} fallback={null} />
  </ScheduleContext.Provider>)
  fireEvent.click(await screen.findByText(/新建/u))
  fireEvent.change(screen.getByLabelText('任务名称'), { target: { value: item.title } })
  fireEvent.change(screen.getByLabelText('到点后做什么'), { target: { value: item.prompt } })
  fireEvent.change(screen.getByRole('combobox', { name: '运行时间' }), { target: { value: 'daily' } })
  fireEvent.change(screen.getByLabelText('每天'), { target: { value: '18:00' } })
  fireEvent.click(screen.getByText('保存'))
  await waitFor(() => expect(api).toHaveBeenCalledWith({ action: 'create', title: '简报', prompt: '生成简报', daily: '18:00', destination: 'main' }))
  fireEvent.click(await screen.findByText('删除'))
  expect(api.mock.calls.some(([r]) => r.action === 'delete')).toBe(false)
  fireEvent.click(screen.getByText('删除'))
  expect(api).toHaveBeenCalledWith({ action: 'delete', id: item.id, updatedAt: item.updatedAt })
})
