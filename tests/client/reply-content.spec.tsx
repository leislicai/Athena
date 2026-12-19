// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ReplyContent } from '../../client/conversation/reply-content.tsx'
import { zh } from '../../client/locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof zh) => zh[key]
it('keeps one newline in the paragraph text for both soft and hard breaks', () => {
  const view = render(<ReplyContent t={t} text={'甲\n乙'} streaming />)
  expect(view.container.querySelector('p')?.textContent).toBe('甲\n乙')
  view.rerender(<ReplyContent t={t} text={'甲  \n乙'} />)
  expect(view.container.querySelector('p')?.textContent).toBe('甲\n乙')
})

const chartStart = '\x60\x60\x60athena-chart'
const chartEnd = '\x60\x60\x60'

it('shows a readable comparison table and a chart with labeled values', () => {
  const text = ['**先看结论**', '', '| 地区 | 办件量 |', '| --- | --- |', '| 莲湖 | 12 |', '',
    chartStart, '{"type":"bar","title":"各区办件量","unit":"件","labels":["莲湖","新城"],"values":[12,18]}', chartEnd].join('\n')
  const view = render(<ReplyContent t={t} text={text} />)
  expect(view.getByRole('columnheader', { name: '办件量' })).toBeTruthy()
  expect(view.getByRole('cell', { name: '12' })).toBeTruthy()
  expect(view.getByText('各区办件量')).toBeTruthy()
  expect(view.getByText('18 件')).toBeTruthy()
  expect(view.queryByText(/athena-chart/)).toBeNull()
})

it('waits for a complete streaming chart, then draws the trend and exposes its data', () => {
  const partial = [chartStart, '{"type":"line","title":"本周趋势","labels":["周一","周二"],"values":[12,18]}'].join('\n')
  const view = render(<ReplyContent t={t} text={partial} streaming />)
  expect(view.getByText('正在生成图表…')).toBeTruthy()
  expect(view.queryByText(/"labels"/)).toBeNull()
  view.rerender(<ReplyContent t={t} text={`${partial}\n${chartEnd}`} />)
  expect(view.getByText('本周趋势')).toBeTruthy()
  expect(view.getByText('查看图表数据')).toBeTruthy()
  expect(view.container.querySelector('polyline')?.getAttribute('points')).toContain(',')
})
