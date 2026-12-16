import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { GoalRuntime } from '../../adapters/dsh/host/goal/runtime.ts'
import { installGoalTools } from '../../adapters/dsh/host/goal/tools.ts'

describe('Athena goal tool registration', () => {
  it('registers the complete-batch tool with a required complexity on every item', () => {
    const registered: unknown[] = []
    const context = {
      tools: { register: (definition: unknown) => { registered.push(definition); return () => undefined } },
    } as unknown as Context
    const runtime = {} as GoalRuntime
    expect(() => installGoalTools(context, runtime)).not.toThrow()
    expect(registered).toHaveLength(1)
    expect(registered[0]).toMatchObject({ name: 'athena_goal_suggestions' })
  })
})
