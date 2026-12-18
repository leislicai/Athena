/** Register Athena's explicit memory save and suggestion tools. */
import { MEMORY_CATEGORIES } from './retired-memory.js';

export const MEMORY_SUGGEST_TRIGGER = '只把用户本人陈述中适合跨会话复用的稳定偏好和持续习惯写入个人记忆。内容明确且持久时，可以主动保存；用户明确提出记住时，使用显式保存工具。';

export const MEMORY_POLICY = [
  'Athena 个人记忆规则：',
  MEMORY_SUGGEST_TRIGGER,
  '- 用户明确要求记住、保存或以后遵循某个偏好或习惯时，使用 athena_memory_remember_explicit；主动保存稳定偏好或习惯时，使用 athena_memory_suggest。',
  '- 职责属于助手分工或当前工作背景。需要持续推进的目标走长期目标流程。不要把职责或目标包装为偏好或习惯保存。',
  '- 只记录用户本人明确陈述或有充分依据的持久信息。不要把引用材料、文件内容、第三方信息、一次性任务事实、短期安排或临时偏好写成用户个人资料；不确定时先询问，不要猜。',
  '- 子代理若没有与当前用户消息绑定的来源，不调用个人记忆写入工具；不得仅根据父任务或历史资料自行新增或修改个人记忆。',
  '- 由你在后台判断类别，不要询问用户选哪一类，也不要在回复里显示分类标签。成果样式、表达和语言归为 preference，工作步骤、执行方法和例行流程归为 habit。',
  '- 不同事项分别提交；保存后，用简短业务语言告知用户结果。',
].join('\n');

export function registerAthenaMemoryPolicy(ctx) {
  ctx.systemPrompt.section({
    name: 'athena:memory-policy',
    order: ctx.systemPrompt.getSectionOrder('TEAM_POLICY') + 50,
    text: process.env.ATHENA_TRANSLATION_SCOPED_MEMORY === '1'
      ? '仅在用户明确说记住时，用 athena_memory_remember_explicit 原样保存周报表达偏好，保留受众和文种。不要自动建议保存，不保存单次要求或许可。按实际结果报告，可在个人记忆中查看、修改或归档。'
      : MEMORY_POLICY,
  });
}

export function registerAthenaMemoryTools(ctx, service) {
  ctx.tools.register({
    name: 'athena_memory_remember_explicit',
    description: '用户明确要求记住、保存或以后遵循某项偏好或习惯时直接保存。',
    output: { schema: { type: 'object' }, render: (_args, result) => [{ type: 'text', text: result.summary }] },
    parameters: { type: 'object', additionalProperties: false,
      properties: { category: { type: 'string', enum: MEMORY_CATEGORIES }, content: { type: 'string' } }, required: ['content'] },
    async execute(args, exec) {
      const session = exec.agent?.session;
      const sessionId = session?.id ?? session?.header?.id;
      return service.saveFromUser(args, { ...session?.header, id: sessionId }, service.toolProvenance(sessionId, exec.callId));
    },
  });
  ctx.tools.register({
    name: 'athena_memory_suggest',
    description: `${MEMORY_SUGGEST_TRIGGER} 工具会保存一项稳定偏好或习惯并返回提示。引用资料、第三方信息、一次性任务事实和临时安排不属于个人记忆。`,
    output: { schema: { type: 'object' }, render: (_args, result) => [{ type: 'text', text: result.summary }] },
    parameters: { type: 'object', additionalProperties: false,
      properties: { category: { type: 'string', enum: MEMORY_CATEGORIES }, content: { type: 'string' } }, required: ['content'] },
    async execute(args, exec) {
      const session = exec.agent?.session;
      const sessionId = session?.id ?? session?.header?.id;
      return service.propose(args, { ...session?.header, id: sessionId }, service.toolProvenance(sessionId, exec.callId));
    },
  });
}
