import { describe, expect, it } from 'vitest'
import { snapshotJsonValue } from '../../../util/values/src/index.ts'
import { workMessage } from '../../adapters/dsh/host/work/message.ts'

describe('Athena work messages are lossless Session data', () => {
  it.each(['snapshot', 'directive'] as const)('omits absent identity fields from %s messages', (form) => {
    const message = workMessage({
      form,
      taskId: undefined,
      executionId: undefined,
      planId: undefined,
      planVersion: undefined,
      ...(form === 'directive' ? { requestId: undefined } : {}),
      sections: [{ name: '当前工作', text: 'test' }],
    }, 'test')

    expect(snapshotJsonValue(message)).toEqual(message)
    expect(message.source).not.toHaveProperty('taskId')
    expect(message.source).not.toHaveProperty('executionId')
    expect(message.source).not.toHaveProperty('planId')
    expect(message.source).not.toHaveProperty('planVersion')
    if (form === 'directive') expect(message.source).not.toHaveProperty('requestId')
  })

  it.each(['snapshot', 'directive'] as const)('preserves complete identity fields in %s messages', (form) => {
    const message = workMessage({
      form,
      requestId: 'request-1',
      taskId: 'task-1',
      executionId: 'execution-1',
      planId: 'plan-1',
      planVersion: 0,
      sections: [{ name: '当前工作', text: 'test' }],
    }, 'test')

    expect(snapshotJsonValue(message)).toEqual(message)
    expect(message.source).toMatchObject({
      requestId: 'request-1',
      taskId: 'task-1',
      executionId: 'execution-1',
      planId: 'plan-1',
      planVersion: 0,
    })
  })
})
