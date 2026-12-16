import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const inject = ['athenaMemory', 'athenaMemoryContext'];
export async function apply(ctx) {
  const root = join(process.env.DSH_HOME, '..', 'verification');
  const workspace = join(root, 'memory-workspace');
  mkdirSync(workspace, { recursive: true });
  const memory = ctx.athenaMemory;
  const session = { cwd: workspace, id: 'athena-memory-smoke-20261105' };
  const checks = [];
  const savedIds = [];
  try {
    const saved = await memory.propose({ category: 'preference', content: '测试偏好：汇报先写结论，再写建议。' }, session);
    assert.equal(saved.status, 'saved');
    savedIds.push(saved.memoryId);
    checks.push('偏好自动保存并返回提示');
    const found = await memory.search('汇报', { ...session, id: session.id + '-search' });
    assert.ok(JSON.stringify(found).includes('汇报先写结论'));
    checks.push('跨会话检索记忆');
    const otherTask = { cwd: join(root, 'another-task'), id: session.id + '-another-task' };
    const otherContext = memory.context(otherTask);
    assert.match(otherContext.text, /汇报先写结论/);
    checks.push('独立任务目录共用个人记忆');
    const edited = await memory.update(saved.memoryId, '测试偏好：汇报先写结论，再给出三条建议。', session);
    assert.equal(edited.ok, true);
    const reread = await memory.read(saved.memoryId, session);
    assert.match(reread.content, /三条建议/);
    checks.push('修改并读取更新后的记忆');
    const suggested = await memory.propose({ category: 'role', content: '测试职责：负责数字政府需求分析。' }, session);
    assert.equal(suggested.status, 'pending');
    assert.ok(memory.pending().some(row => row.id === suggested.requestId));
    const before = memory.context({ ...session, id: session.id + '-before' });
    assert.ok(!before?.text.includes('测试职责：负责数字政府需求分析'));
    checks.push('职责变更先待确认，确认前不进入输入');
    const confirmed = await memory.confirm(suggested.requestId);
    assert.equal(confirmed.status, 'saved');
    savedIds.push(confirmed.memoryId);
    const context = memory.context({ ...session, id: session.id + '-after' });
    assert.match(context.text, /三条建议/);
    assert.match(context.text, /负责数字政府需求分析/);
    checks.push('确认后形成包含偏好和职责的真实记忆注入文本');
    const userMessage = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '整理汇报' }] };
    const injected = ctx.athenaMemoryContext({ id: session.id, header: session }, { kind: 'enter', messages: [userMessage] });
    assert.equal(injected.messages.length, 2);
    assert.equal(injected.messages[0].source.kind, 'plugin:athena-memory');
    assert.equal(injected.messages[1], userMessage);
    const repeated = ctx.athenaMemoryContext({ id: session.id, header: session }, injected);
    assert.equal(repeated.messages.length, 2);
    checks.push('运行前插入具名个人记忆消息，保留用户消息且不重复插入');
    for (const id of savedIds) await memory.archive(id, session);
    const after = memory.context({ ...session, id: session.id + '-archived' });
    assert.ok(!after?.text.includes('测试偏好：'));
    assert.ok(!after?.text.includes('测试职责：'));
    checks.push('归档后从后续输入中移除测试记忆');
    assert.ok(memory.list('archived').some(item => item.id === savedIds[0]));
    await memory.restore(savedIds[0], session);
    await assert.rejects(() => memory.permanentlyDelete(savedIds[0]), /先归档/);
    await memory.archive(savedIds[0], session);
    for (const id of savedIds) {
      assert.equal((await memory.permanentlyDelete(id)).status, 'deleted');
      assert.equal((await memory.read(id, session)).found, false);
    }
    checks.push('归档可恢复，仅已归档记忆可永久删除，删除后查询不到');
    writeFileSync(join(root, 'memory-result.json'), JSON.stringify({ ok: true, at: new Date().toISOString(), checks,
      scope: '真实DSH宿主加载与记忆工具、SQLite、注入构造；未调用模型，未接自制前端。' }, null, 2));
  } catch (error) {
    writeFileSync(join(root, 'memory-result.json'), JSON.stringify({ ok: false, checks, error: error.stack }, null, 2));
    throw error;
  }
}
