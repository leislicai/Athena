import { expect, it } from 'vitest'
import { normalizeAnalysis } from '../../service/goal/analysis.ts'
import type { AthenaGoalAnalysisView } from '../../contracts/types.ts'

const text = {summary: 'Summary', gaps: 'Missing', changes: 'Changed'}
const trend = {kind:'trend', metric:'Count', unit:'items', points:[{date:'2026-01-02',value:0},{date:'2026-01-01',value:-2}]} as const

it('preserves old text, verifies all four evidence shapes and sorts measured points', () => {
  expect(normalizeAnalysis(text)).toEqual(text)
  const views: AthenaGoalAnalysisView[] = [
    {kind:'checklist',items:[{label:'A',state:'met'}]},
    {kind:'stages',stages:['A','B'],current:'B'},
    {kind:'comparison',columns:['Size'],rows:[{name:'A',cells:['1']},{name:'B',cells:['2']}]},
  ]
  for (const view of views) expect(normalizeAnalysis({...text,view}).view).toEqual(view)
  expect(normalizeAnalysis({...text,view:trend}).view).toEqual({...trend,points:[...trend.points].reverse()})
})

it('drops malformed evidence without losing text or valid independent concerns', () => {
  const risk = {title:'Pending',detail:'Input',state:'dependency'} as const
  for (const view of [
    {kind:'unknown'}, {kind:'checklist',items:[null]}, {kind:'checklist',items:[{label:'A',state:'fake'}]},
    {kind:'stages',stages:['A','B'],current:'C'}, {kind:'stages',stages:['A','A'],current:'A'},
    {kind:'comparison',columns:['Size'],rows:[{name:'A',cells:['1']},{name:'B',cells:[]}]},
    {...trend,unit:''}, {...trend,points:[trend.points[0],trend.points[0]]},
    {...trend,points:[trend.points[0],{date:'2026-02-30',value:2}]},
    {...trend,points:[trend.points[0],{date:'2026-01-03',value:Infinity}]},
  ]) {
    expect(normalizeAnalysis({...text,view:view as AthenaGoalAnalysisView,concerns:[risk,{...risk,title:''}]})).toEqual({...text,concerns:[risk]})
  }
})
