import { goalEvidence } from './evidence.ts'
/** Model-facing Athena goal suggestion tool. */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AthenaGoalAnalysisInput } from '../../../../contracts/types.ts'
import type { GoalRuntime } from './runtime.ts'
import type { GoalSuggestionInput } from '../../../../service/goal/store.ts'

/** Register the one tool that commits a complete goal suggestion batch. */
export function installGoalTools(ctx: Context, runtime: GoalRuntime): void {
  ctx.tools.register(defineTool({
    name: 'athena_goal_suggestions',
    description: 'Submit the complete suggestion batch for the active Athena goal generation. Call once, including with an empty array if no useful suggestion exists. This tool only saves proposals; it never creates or starts work.',
    parameters: {
      generationId: { type: 'string', required: true, description: 'The generationId from the active goal context.' },
      analysis: { type: 'object', additionalProperties: false, required: true, description: 'Current goal analysis in concise business language.', properties: {
        ...goalEvidence,
        summary: { type: 'string', required: true, description: 'Current situation grounded in the supplied materials and work outcomes.' },
        gaps: { type: 'string', required: true, description: 'What remains to reach the goal.' },
        changes: { type: 'string', required: true, description: 'What changed since the previous analysis and the recommended next focus.' },
      } },
      suggestions: {
        type: 'array', required: true, description: 'Complete batch of zero or more independent work suggestions.',
        items: {
          type: 'object', additionalProperties: false, properties: {
            complexity: { type: 'string', required: true, enum: ['simple', 'complex'], description: 'simple executes directly after the user sends the start message; complex requires a proposed plan and user approval.' },
            title: { type: 'string', required: true, description: 'Short work title.' },
            objective: { type: 'string', required: true, description: 'Concrete outcome of this work.' },
            rationale: { type: 'string', description: 'Why this helps the goal and how it relates to current work.' },
            matchTaskId: { type: 'string', description: 'Optional ID of one open task listed in this goal context.' },
            matchKind: { type: 'string', enum: ['same', 'supplement'], description: 'Same deliverable, or a new requirement for that work. Omit for independent work.' },
          },
        },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        saved: { type: 'boolean', required: true }, count: { type: 'integer', required: true },
      } },
      render: (_args, value) => [{ type: 'text', text: value.saved ? `Saved ${String(value.count)} goal suggestions.` : 'Suggestion batch was already saved.' }],
    },
    async execute(args, exec) {
      const agent = exec.agent as Agent | undefined
      if (agent === undefined) throw new Error('athena-goal: suggestion tool requires an Agent session')
      return runtime.submit(agent.session.id, args.generationId, args.suggestions as GoalSuggestionInput[], args.analysis as AthenaGoalAnalysisInput)
    },
  }))
}
