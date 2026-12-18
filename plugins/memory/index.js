import { join } from 'node:path';
import { mkdirSync, existsSync } from 'node:fs';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { createMemoryService } from './service.js';
import { registerAthenaMemoryPolicy, registerAthenaMemoryTools } from './tools.js';
import { deleteArchivedMemory } from './archived-memory.js';
import {
  registerMemoryTools, buildInjection, getDb, setPromptLang, memoryDbPath, LEVELS, markInjected,
  newId,
} from 'meow-memory';

export const name = 'athena-memory';
export const inject = ['tools', 'systemPrompt'];

export function apply(ctx, config = {}) {
  const home = process.env.DSH_HOME;
  if (!home) throw new Error('请通过Athena独立运行环境启动。');
  setPromptLang('zh');
  const memoryWorkspace = join(home, '..', 'personal-memory');
  mkdirSync(memoryWorkspace, { recursive: true });
  const tools = new Map();
  registerMemoryTools(tool => tools.set(tool.name, tool));
  const execution = session => ({ agent: { session: { id: session.id, header: session } } });
  const call = (name, args, session) => {
    getDb(memoryWorkspace);
    return tools.get(name).execute(args, execution({ ...session, cwd: memoryWorkspace }));
  };
  const fromRequest = request => ({ cwd: request.workspace, id: request.session_id });
  const backend = {
    save(request) {
      const db = getDb(memoryWorkspace);
      const marker = `athena-request:${request.id}`;
      const existing = db.list('user').filter(row => row.keywords?.includes(marker));
      if (existing.length > 1) throw new Error(`Athena memory marker is ambiguous: ${request.id}`);
      if (existing.length === 1) {
        if (existing[0].content !== request.content || !existing[0].keywords.includes(request.category)) {
          throw new Error(`Athena memory marker content mismatch: ${request.id}`);
        }
        return existing[0];
      }
      return db.insert({ id: newId(Date.parse(request.created_at)), level: 'user', content: request.content, project: '全局', importance: 3,
        source_session: request.session_id, keywords: [request.category, marker, ...request.content.split(/[，。\s]+/).filter(Boolean)] });
    },
    findByRequestMarker(requestId) {
      const marker = `athena-request:${requestId}`;
      return getDb(memoryWorkspace).list('user').filter(row => row.keywords?.includes(marker));
    },
    search: (query, session) => call('memory_search', { query, level: 'user,project,fact,lesson,topic,rules', status: 'active' }, session),
    read: (id, session) => call('memory_read', { id }, session),
    update: (id, content, session) => call('memory_update', { id, content }, session),
    updateWithRevision(id, patch, expectedRevision) {
      const matches = getDb(memoryWorkspace).findByIdAll(id);
      if (matches.length !== 1) return false;
      return getDb(memoryWorkspace).update(matches[0].level, matches[0].row.id, patch, expectedRevision);
    },
    updateStatus(id, status, expectedRevision) {
      const matches = getDb(memoryWorkspace).findByIdAll(id);
      if (matches.length !== 1) return false;
      return getDb(memoryWorkspace).update(matches[0].level, matches[0].row.id, { status }, expectedRevision);
    },
    archive: (id, session) => call('memory_update', { id, status: 'archived' }, session),
    list: status => LEVELS.flatMap(level => getDb(memoryWorkspace).list(level, { status }).map(row => ({ ...row, level }))),
    restore: (id, session) => call('memory_update', { id, status: 'active' }, session),
    permanentlyDelete: id => deleteArchivedMemory(memoryDbPath(memoryWorkspace), LEVELS, id),
    contextSelection(session) {
      const snapshot = buildInjection(getDb(memoryWorkspace), memoryWorkspace, session.id, '',
        { ...(config.hitTopK === undefined ? {} : { hitTopK: config.hitTopK }),
          ...(config.titleMax === undefined ? {} : { titleMax: config.titleMax }), recordInjected: false }, config.projectDir ?? '.dsh-meow');
      return snapshot ?? { text: '', injectedIds: [], items: [] };
    },
    markContextRows(session, ids) { if (ids.length > 0) markInjected(memoryWorkspace, session.id, ids, config.projectDir ?? '.dsh-meow'); },
    context: session => buildInjection(getDb(memoryWorkspace), memoryWorkspace, session.id),
  };
  const personal = process.env.ATHENA_PERSONAL_HOME === home && !config.databasePath;
  const missingEngine = !existsSync(memoryDbPath(memoryWorkspace));
  if (personal) getDb(memoryWorkspace);
  const service = createMemoryService({ backend,
    jsonPath: personal ? join(memoryWorkspace, 'memories.json') : undefined, missingEngine,
    memoryDatabasePath: memoryDbPath(memoryWorkspace),
    databasePath: config.databasePath ?? join(home, 'storages', 'athena-memory.sqlite'),
  });
  registerAthenaMemoryPolicy(ctx);
  ctx.provide('athenaMemory', service);
  ctx.on('dispose', () => service.close());
  const prepareContext = (session, decision) => {
    if (decision?.kind !== 'enter' || session?.header?.origin === 'subagent') return decision;
    const latestUser = [...decision.messages].reverse().find(message => message.source?.kind === 'user');
    if (!latestUser) return decision;
    const snapshot = service.context({ ...session.header, id: session.id ?? session.header?.id });
    const current = decision.messages.find(message => message.source?.kind === 'plugin:athena-memory');
    if (current?.content?.[0]?.text === snapshot?.text) return decision;
    const messages = decision.messages.filter(message => message.source?.kind !== 'plugin:athena-memory');
    if (snapshot) {
      const message = createUserMessage({ content: [{ type: 'text', text: snapshot.text }],
        source: { kind: 'plugin:athena-memory', form: 'snapshot',
          sections: [{ name: '个人记忆', text: snapshot.text }] } });
      messages.splice(messages.indexOf(latestUser), 0, message);
    }
    return { ...decision, messages };
  };
  if (config.injectContext !== false) {
    ctx.provide('athenaMemoryContext', prepareContext);
    ctx.on('agent/pre-step', async ({ agent }, next) => prepareContext(agent.session, await next()));
  }


  // Personal memories use Athena's category and save policy.
  ctx.tools.guard(exec => {
    if (['memory_remember', 'memory_update', 'memory_dream', 'memory_home'].includes(exec.name)) {
      return '请通过 Athena 的记忆功能保存或修改偏好和习惯。';
    }
  });
  registerAthenaMemoryTools(ctx, service);
}
