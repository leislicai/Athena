// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { AthenaActivityItem as Item } from '@athena/contracts'
import { ActivityPage, type ActivityPageProps } from '../../client/activity/page.tsx'
import { dayKey } from '../../client/activity/days.ts'
import { firstDay } from '../../client/activity/timeline.ts'
import { zh } from '../../client/locales.ts'

afterEach(()=>{cleanup();vi.useRealTimers()})
function date(ago:number){
  const now=new Date()
  now.setHours(12,0,0,0)
  now.setDate(now.getDate()-ago)
  return now.toISOString()
}
const item=(seq:number,taskId:string,type:Item['type'],age=0):Item=>({
  seq,taskId,type,at:date(age),summary:'',taskTitle:'项目 '+taskId,
})
function setup(extra:Partial<ActivityPageProps>={}){
  const props:ActivityPageProps={
    t:key=>zh[key],tasks:[],loading:false,error:false,onLoadOlder:vi.fn(),onOpenTask:vi.fn(),
    onRefresh:vi.fn(),onOpenGoal:vi.fn(),onOpenFile:vi.fn(),goals:[{goalId:'g',title:'回款目标'}],
    items:[
      item(1,'A','task.started',12),
      item(2,'B','task.started',1),
      {...item(3,'A','step.updated'),summary:'核对行业样本'},
      item(4,'B','execution.interrupted'),
      {...item(5,'A','task.awaiting_confirm'),files:[{name:'分析报告.pdf',fileId:'report',versionId:'v2'}]},
      {seq:6,at:date(0),type:'goal.updated',goalId:'g',summary:''},
    ],...extra,
  }
  return {props,...render(<ActivityPage {...props}/>)}
}
const button=(name:string)=>screen.getByRole('button',{name})
it('orders days and subjects by latest event while keeping work and goal actions separate',()=>{
  const {props}=setup()
  expect(screen.getAllByRole('heading',{level:3}).map(h=>h.textContent)).toEqual(['回款目标','项目 A','项目 B','项目 B','项目 A'])
  expect(screen.getAllByRole('heading',{level:2}).map(h=>h.textContent).slice(0,2)).toEqual(['今天','昨天'])
  fireEvent.click(button('查看目标'))
  expect(props.onOpenGoal).toHaveBeenCalledWith('g')
  fireEvent.click(screen.getAllByText('查看工作')[0]!)
  expect(props.onOpenTask).toHaveBeenCalledWith('A')
  expect(screen.queryByText('核对行业样本')).toBeNull()
  fireEvent.click(button('展开其余 1 条动态'))
  expect(screen.getByText('核对行业样本')).toBeTruthy()
  fireEvent.click(button('收起动态'))
  expect(screen.queryByText('核对行业样本')).toBeNull()
})
it('filters before grouping, matches a previous step and opens the submitted version of a file',()=>{
  const {props}=setup()
  fireEvent.click(button('成果与反馈'))
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'报告.PDF'}})
  fireEvent.click(button('分析报告.pdf'))
  expect(props.onOpenFile).toHaveBeenCalledExactlyOnceWith('report','v2')
  expect(screen.getAllByRole('heading',{level:3})).toHaveLength(1)
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'样本'}})
  fireEvent.click(button('工作进展'))
  expect(screen.getByText('核对行业样本')).toBeTruthy()
  fireEvent.click(button('长期目标'))
  fireEvent.click(button('清除筛选'))
  expect(screen.getByText('回款目标')).toBeTruthy()
  expect(screen.getAllByRole('heading',{level:3})).toHaveLength(5)
})
it('uses inclusive calendar days and does not fetch history outside the selected range',()=>{
  const now=new Date(2026,0,3,0,2)
  expect(firstDay('week',now)).toBe('2025-12-28')
  expect(firstDay('month',now)).toBe('2025-12-05')
  expect(firstDay('today',now)).toBe(dayKey(now.toISOString()))
  setup({nextBeforeSeq:1})
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'week'}})
  expect(screen.getAllByRole('heading',{level:3})).toHaveLength(4)
  expect(screen.queryByText('查找更早的动态')).toBeNull()
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'today'}})
  expect(screen.getAllByRole('heading',{level:2})).toHaveLength(1)
})
it('keeps deleted goals separate and allows navigation to a linked work',()=>{
  const {props}=setup({items:[
    {...item(8,'W','goal.task_linked'),goalId:'g'},
    {seq:9,type:'goal.deleted',goalId:'old',at:date(0),summary:'目标已删除'},
  ]})
  expect(screen.getAllByRole('heading',{level:3})).toHaveLength(2)
  expect(screen.getAllByText('查看目标')).toHaveLength(1)
  fireEvent.click(button('项目 W'))
  expect(props.onOpenTask).toHaveBeenCalledWith('W')
  expect(within(screen.getAllByRole('article')[0]!).queryByRole('button')).toBeNull()
})
it('does not loop when an older cursor repeats, keeps available records on errors and retries explicitly',()=>{
  vi.useFakeTimers()
  const {props,rerender}=setup({nextBeforeSeq:1})
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'找不到'}})
  vi.advanceTimersByTime(500)
  expect(props.onLoadOlder).toHaveBeenCalledOnce()
  rerender(<ActivityPage {...props} loading/>)
  rerender(<ActivityPage {...props}/>)
  vi.advanceTimersByTime(500)
  expect(props.onLoadOlder).toHaveBeenCalledOnce()
  fireEvent.click(button('清除筛选'))
  rerender(<ActivityPage {...props} error/>)
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(screen.getByText('回款目标')).toBeTruthy()
  fireEvent.click(button('重试'))
  expect(props.onRefresh).toHaveBeenCalledOnce()
})
it('retains expanded events and the selected filter while inspecting a linked goal',()=>{
  const {props,rerender}=setup()
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'today'}})
  fireEvent.click(button('展开其余 1 条动态'))
  rerender(<ActivityPage {...props} hidden/>)
  expect(screen.queryByRole('searchbox')).toBeNull()
  rerender(<ActivityPage {...props}/>)
  expect(screen.getByText('核对行业样本')).toBeTruthy()
  expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('today')
})

it('shows local dates, counts and independently paged work for a day outside the feed, restoring prior filters',async()=>{
  const day=dayKey(date(90))
  const readArchive:NonNullable<ActivityPageProps['readArchive']>=vi.fn(async request=>{
    if('calendar' in request)return {items:[],calendar:[{day,works:1,events:2}]}
    if(request.day!==day)return {items:[]}
    return request.beforeSeq?{items:[item(17,'X','task.started',90)]}:{items:[item(18,'X','task.confirmed',90)],nextBeforeSeq:18}
  })
  const {container,props}=setup({readArchive,nextBeforeSeq:1})
  await screen.findByText(/1 天有工作记录/)
  const cell=container.querySelector<HTMLButtonElement>('[data-day="'+day+'"]')!
  expect(cell.getAttribute('data-level')).toBe('1')
  fireEvent.mouseEnter(cell)
  expect(screen.getByRole('tooltip').textContent).toContain('1 项工作 · 2 条动态')
  fireEvent.mouseLeave(cell)
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'报告.pdf'}})
  fireEvent.click(cell)
  expect(await screen.findByText('项目 X')).toBeTruthy()
  expect(screen.queryByText('项目 A')).toBeNull()
  fireEvent.click(screen.getByText('更早动态'))
  await screen.findByText('展开其余 1 条动态')
  expect(readArchive).toHaveBeenCalledWith({day,beforeSeq:18})
  expect(props.onLoadOlder).not.toHaveBeenCalled()
  fireEvent.click(cell)
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('报告.pdf')
  expect(screen.getByText('分析报告.pdf')).toBeTruthy()
})
it('navigates by week and ignores a slow response for a previously selected day',async()=>{
  let release!: (v:{items:Item[]})=>void
  const today=dayKey(date(0))
  const {container}=setup({readArchive:async request=>{
    if('calendar' in request)return {items:[],calendar:[]}
    if(request.day===today)return new Promise(resolve=>{release=resolve})
    return {items:[]}
  }})
  await screen.findByText(/0 天有工作记录/)
  const cells=container.querySelectorAll<HTMLButtonElement>('[data-day]')
  const last=cells[cells.length-1]!
  expect(last.dataset.day).toBe(today)
  expect(new Date(cells[0]!.dataset.day+'T12:00:00').getDay()).toBe(1)
  fireEvent.click(last)
  fireEvent.keyDown(last,{key:'ArrowLeft'})
  expect((document.activeElement as HTMLButtonElement).dataset.day).toBe(dayKey(date(7)))
  fireEvent.click(document.activeElement!)
  await screen.findByText('当天暂无动态。')
  release({items:[item(89,'stale','task.started')]})
  await new Promise(resolve=>setTimeout(resolve,0))
  expect(screen.queryByText('项目 stale')).toBeNull()
  fireEvent.click(screen.getByText('返回全部日期'))
  expect(screen.getByText('回款目标')).toBeTruthy()
})
