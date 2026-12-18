// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SummaryPreview } from '../../client/conversation/summary-preview.tsx'
import { type AthenaKey, zh } from '../../client/locales.ts'
import type { AthenaSummaryReviewRequest, AthenaSummaryReviewValue } from '@athena/contracts'

afterEach(cleanup)
const base = { id:'o', token:'one', revision:1, body:'草稿正文', versionIds:[], status:'draft' as const,
  textOnly:true, files:[], stopRequested:false, expires:Date.now()+60_000 }
const props = { t:(k:AthenaKey)=>zh[k], sideChatId:'c', sessionId:'s', latest:'4', busy:false }

it('requires a separate save and a new confirmation, then offers lookup only for unknown results', async () => {
  const request = vi.fn(async (r: AthenaSummaryReviewRequest):Promise<AthenaSummaryReviewValue> => {
    if (r.action === 'read') return {preview:base}
    const edited = {...base,revision:2,token:'two',body:'新版正文'}
    if (r.action === 'save') return {preview:edited}
    return {preview:{...edited,status:r.action === 'check' ? 'delivered':'unknown'}}
  })
  render(<SummaryPreview {...props} request={request}/>)
  const field = await screen.findByRole('textbox')
  expect(screen.queryByRole('checkbox')).toBeNull()
  fireEvent.change(field,{target:{value:'新版正文'}})
  expect(screen.queryByText(/发到主聊/u)).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:zh['review.save']}))
  fireEvent.click(await screen.findByRole('button',{name:'将第 2 版发到主聊'}))
  const check = await screen.findByRole('button',{name:zh['review.check']})
  expect(screen.queryByText(/发到主聊/u)).toBeNull()
  fireEvent.click(check)
  expect(await screen.findByText(zh['review.delivered'])).toBeTruthy()
  expect(request.mock.calls.map(([r])=>r.action)).toEqual(['read','save','send','check'])
  expect(request.mock.calls[2]?.[0]).toEqual({action:'send',sideChatId:'c',sessionId:'s',id:'o',revision:2,token:'two'})
})

it('a rejected old tab cannot retry until it has reloaded the new version', async () => {
  const request = vi.fn(async (r:AthenaSummaryReviewRequest):Promise<AthenaSummaryReviewValue> => {
    if (r.action !== 'read') throw new Error('stale')
    return {preview:base}
  })
  render(<SummaryPreview {...props} request={request}/>)
  fireEvent.click(await screen.findByRole('button',{name:'将第 1 版发到主聊'}))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByText(/发到主聊/u)).toBeNull()
  expect(screen.getAllByRole('button')).toHaveLength(1)
  expect(screen.getByRole('button',{name:zh['review.reload']})).toBeTruthy()
})
