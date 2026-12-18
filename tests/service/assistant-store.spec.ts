import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { routeCategory } from '../../service/assistant/routing.ts'
import { AssistantStore } from '../../service/assistant/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

describe('Athena assistant persistence and adoption', () => {
  let db: DatabaseSync
  let work: WorkStore
  let assistants: AssistantStore

  beforeEach(async () => {
    db = await openWorkDatabase(':memory:')
    work = new WorkStore(db)
    assistants = new AssistantStore(db, operation => work.atomic(operation))
    assistants.seedBuiltins()
  })

  afterEach(() => db.close())

  it('carries an initial request choice through complex planning and applies a later task choice to plan approval', () => {
    const requirements = assistants.list('requirements-analysis')[0]!
    const general = assistants.list('general')[0]!
    const requirementsVersion = assistants.get(requirements.assistantId).head.versionId
    const generalVersion = assistants.get(general.assistantId).head.versionId
    const task = work.createTask({ title: '需求分析', objective: '形成可审阅的需求文档', complex: true, sessionId: 'session-plan' })

    assistants.resolveRequest({ sessionId: 'session-plan', requestId: 'request-plan', taskId: task.task_id,
      selectedAssistantId: requirements.assistantId, selectedVersionId: requirementsVersion, selectionSource: 'general-default',
      modelCandidate: { provider: 'mock', model: 'candidate' } })
    assistants.queueTaskSelectionFromRequest(task.task_id, 'session-plan', 'request-plan')
    expect(assistants.taskSelection(task.task_id)).toEqual({ revision: 0 })

    // A user selection made while the plan waits replaces the initial request choice.
    expect(assistants.setTaskSelection(task.task_id, 0, general.assistantId, generalVersion)).toBe(1)
    const execution = work.atomic(() => {
      const created = work.startExecution({ taskId: task.task_id, sessionId: task.session_id })
      assistants.adoptExecutionForTaskInTransaction(created.execution_id, task.task_id)
      return created
    })
    expect(assistants.executionAssistant(execution.execution_id)).toMatchObject({ assistantId: general.assistantId, versionId: generalVersion })

    // Changing the next selection cannot rewrite the plan-approved execution pin.
    assistants.setTaskSelection(task.task_id, 1, requirements.assistantId, requirementsVersion)
    work.atomic(() => assistants.adoptExecutionForTaskInTransaction(execution.execution_id, task.task_id))
    expect(assistants.executionPin(execution.execution_id)).toMatchObject({ assistant_id: general.assistantId, version_id: generalVersion })
  })

  it('carries @ across plan approval exactly once and keeps the saved preference independent', () => {
    const special = assistants.list('prototype-design')[0]!
    const fixed = assistants.list('requirements-analysis')[0]!
    const task = work.createTask({ title: 'Plan', objective: 'Preview', complex: true, sessionId: 'plan' })
    const id = task.task_id
    assistants.setTaskSelection(id, 0, fixed.assistantId, fixed.headVersionId)
    assistants.setRequestSelection('plan','one',special.assistantId,special.headVersionId)
    const binding = assistants.resolveRequest({sessionId:'plan',requestId:'one',taskId:id,
      selectedAssistantId:fixed.assistantId,selectedVersionId:fixed.headVersionId,selectionSource:'task-next',
      modelCandidate:{provider:'mock',model:'candidate'}})
    expect(binding.selectionSource).toBe('request-explicit')
    assistants.queueTaskSelectionFromRequest(id,'plan','one')
    const run = work.atomic(()=>{
      const created=work.startExecution({taskId:id,sessionId:'plan'})
      assistants.adoptExecutionForTaskInTransaction(created.execution_id,id)
      return created.execution_id
    })
    expect(assistants.executionPin(run)?.assistant_id).toBe(special.assistantId)
    expect(assistants.taskSelection(id)).toMatchObject({assistantId:fixed.assistantId,revision:1})
    expect(db.prepare('SELECT * FROM plan_assistant_requests').all()).toHaveLength(0)
    expect(assistants.setTaskSelection(id,1,null,null)).toBe(2)
    expect(assistants.taskSelection(id)).toEqual({revision:2})
    expect(()=>assistants.setTaskSelection(id,1,fixed.assistantId,fixed.headVersionId)).toThrow(/revision conflict/)
    expect(assistants.executionPin(run)?.assistant_id).toBe(special.assistantId)
  })

  it('routes only clear single intents to an existing category',()=>{
    expect(routeCategory('整理昨天的客户拜访记录')).toBe('customer-visit')
    expect(routeCategory('分析客户需求，输出需求文档')).toBe('requirements-analysis')
    expect(routeCategory('生成一版交互原型')).toBe('prototype-design')
    expect(routeCategory('帮我修复这个 bug')).toBe('code-development')
    for(const text of ['不要写代码','整理拜访记录和需求清单','光伏行业研究报告','什么是原型设计']) {
      expect(routeCategory(text)).toBe('general')
    }
  })

  it('records applied route only after an observed request header, never from its candidate', () => {
    const general = assistants.list('general')[0]!
    const versionId = assistants.get(general.assistantId).head.versionId
    const task = work.createTask({ title: 'Route', objective: 'Record actual route', complex: false, sessionId: 'session-route' })
    assistants.resolveRequest({ sessionId: task.session_id, requestId: 'request-route', taskId: task.task_id,
      selectedAssistantId: general.assistantId, selectedVersionId: versionId, selectionSource: 'general-default',
      modelCandidate: { provider: 'mock', model: 'candidate' } })
    let row = assistants.requestSelection(task.session_id, 'request-route')!
    expect(row.model_candidate_json).toBe('{"provider":"mock","model":"candidate"}')
    expect(row.actual_route_json).toBeNull()
    assistants.updateRequestRoute(task.session_id, 'request-route', { provider: 'mock', model: 'observed', reasoningEffort: 'high' })
    row = assistants.requestSelection(task.session_id, 'request-route')!
    expect(row.model_candidate_json).toBe('{"provider":"mock","model":"candidate"}')
    expect(row.actual_route_json).toBe('{"provider":"mock","model":"observed","reasoningEffort":"high"}')

    const execution = work.atomic(() => {
      const created = work.startExecution({ taskId: task.task_id, sessionId: task.session_id })
      assistants.adoptExecutionInTransaction(created.execution_id, task.session_id, 'request-route')
      return created
    })
    expect(assistants.executionAssistant(execution.execution_id)?.appliedModel?.label).toBe('mock/observed')

    const noHeaderTask = work.createTask({ title: 'No header', objective: 'Keep route unrecorded', complex: false, sessionId: 'session-no-header' })
    assistants.resolveRequest({ sessionId: noHeaderTask.session_id, requestId: 'request-no-header', taskId: noHeaderTask.task_id,
      selectedAssistantId: general.assistantId, selectedVersionId: versionId, selectionSource: 'general-default',
      modelCandidate: { provider: 'mock', model: 'candidate' } })
    const unobserved = work.atomic(() => {
      const created = work.startExecution({ taskId: noHeaderTask.task_id, sessionId: noHeaderTask.session_id })
      assistants.adoptExecutionInTransaction(created.execution_id, noHeaderTask.session_id, 'request-no-header')
      return created
    })
    expect(assistants.executionAssistant(unobserved.execution_id)?.appliedModel).toBeUndefined()
  })

  it('clones an exact saved skill/profile snapshot and uses revisioned category defaults', () => {
    const source = assistants.create({ category: 'requirements-analysis', name: 'Skill source', description: 'Snapshot source',
      role: 'Role', instructions: 'Rules', methodSteps: [{ stepId: 'first', title: 'First', instruction: 'Do it' }],
      inputRequirements: [], deliverableRequirements: [], skillNames: ['frozen-skill'], toolProfileKey: 'requirements-analysis' },
    [{ name: 'frozen-skill', provider: 'test-provider', content: 'Pinned skill body', contentSha256: 'sha256-test' }])
    const clone = assistants.clone(source.assistant.assistantId, source.version.versionId)
    expect(clone.version.toolProfileVersion).toBe(source.version.toolProfileVersion)
    expect(clone.version.methodSteps).toEqual(source.version.methodSteps)
    const before = assistants.defaults().find(item => item.category === 'requirements-analysis')!
    const changed = assistants.setDefault('requirements-analysis', clone.assistant.assistantId, clone.version.versionId, before.defaultRevision)
    expect(changed.defaultRevision).toBe(before.defaultRevision + 1)
    expect(() => assistants.setDefault('requirements-analysis', source.assistant.assistantId, source.version.versionId, before.defaultRevision))
      .toThrow(/default revision conflict/)
    const task = work.createTask({ title: 'Clone', objective: 'Use copied skill body', complex: false, sessionId: 'session-clone' })
    assistants.resolveRequest({ sessionId: task.session_id, requestId: 'request-clone', taskId: task.task_id,
      selectedAssistantId: clone.assistant.assistantId, selectedVersionId: clone.version.versionId, selectionSource: 'request-explicit',
      modelCandidate: { provider: 'mock', model: 'candidate' } })
    const execution = work.atomic(() => {
      const created = work.startExecution({ taskId: task.task_id, sessionId: task.session_id })
      assistants.adoptExecutionInTransaction(created.execution_id, task.session_id, 'request-clone')
      return created
    })
    expect(assistants.executionPin(execution.execution_id)?.skill_snapshots_json).toBe(JSON.stringify([
      { name: 'frozen-skill', provider: 'test-provider', content: 'Pinned skill body', contentSha256: 'sha256-test' },
    ]))
  })

  it('keeps disabled versions readable on an existing pin and rejects them for new executions', () => {
    const disabledAssistant = assistants.create({ category: 'requirements-analysis', name: '测试助手', description: '测试停用行为',
      role: '测试职责', instructions: '测试规则', methodSteps: [], inputRequirements: [], deliverableRequirements: [], skillNames: [],
      toolProfileKey: 'requirements-analysis' }, [])
    const task = work.createTask({ title: 'Disabled', objective: 'Keep current run pinned', complex: false, sessionId: 'session-disabled' })
    assistants.setTaskSelection(task.task_id, 0, disabledAssistant.assistant.assistantId, disabledAssistant.version.versionId)
    const execution = work.atomic(() => {
      const created = work.startExecution({ taskId: task.task_id, sessionId: task.session_id })
      assistants.adoptExecutionForTaskInTransaction(created.execution_id, task.task_id)
      return created
    })
    const next = work.createTask({ title: 'Next', objective: 'Reject disabled selection', complex: false, sessionId: 'session-disabled' })
    assistants.setTaskSelection(next.task_id, 0, disabledAssistant.assistant.assistantId, disabledAssistant.version.versionId)
    assistants.setState(disabledAssistant.assistant.assistantId, disabledAssistant.assistant.updatedAt, 'disabled')
    expect(assistants.executionAssistant(execution.execution_id)).toMatchObject({
      assistantId: disabledAssistant.assistant.assistantId, versionId: disabledAssistant.version.versionId,
    })
    expect(() => work.atomic(() => {
      const created = work.startExecution({ taskId: next.task_id, sessionId: next.session_id })
      assistants.adoptExecutionForTaskInTransaction(created.execution_id, next.task_id)
    })).toThrow(/selected assistant is disabled/)
  })
})
