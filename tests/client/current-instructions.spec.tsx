// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { CurrentInstructions } from '../../client/task-drawer/current-instructions.tsx'
import { zh } from '../../client/locales.ts'

it('keeps superseded text separate and jumps only to a supplied user message',()=>{
  const onLocate = vi.fn()
  const items=[{key:'secondScope',quote:'待上线也可以单列',previous:'第二页只写已部署',userSeq:18},{key:'lockFirst',quote:'第一页不动'}]
  const {rerender}=render(<CurrentInstructions items={items} onLocate={onLocate} t={key=>zh[key]} />)
  expect(screen.getByText('第二页只写已部署').closest('details')?.open).toBe(false)
  expect(screen.getByText('第一页不动')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'看原话'}))
  expect(onLocate).toHaveBeenCalledWith(18)
  rerender(<CurrentInstructions items={undefined} onLocate={onLocate} t={key=>zh[key]} />)
  expect(screen.queryByText('当前要求')).toBeNull()
})
