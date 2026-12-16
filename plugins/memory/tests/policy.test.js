import assert from 'node:assert/strict';
import test from 'node:test';
import { MEMORY_POLICY, MEMORY_SUGGEST_TRIGGER, registerAthenaMemoryPolicy, registerAthenaMemoryTools } from '../tools.js';

test('mounts one unconditional memory policy and replaces it cleanly on plugin reload', () => {
  const sections = new Map();
  const contexts = [];

  const createContext = () => {
    const disposers = [];
    const tools = new Map();
    const ctx = {
      systemPrompt: {
        getSectionOrder(name) {
          assert.equal(name, 'TEAM_POLICY');
          return 600;
        },
        section(section) {
          assert.equal(sections.has(section.name), false, `duplicate system section ${section.name}`);
          sections.set(section.name, section);
          const dispose = () => sections.delete(section.name);
          disposers.push(dispose);
          return dispose;
        },
      },
      tools: {
        register(tool) { tools.set(tool.name, tool); },
        guard() {},
      },
      provide() {},
      on(event, listener) { if (event === 'dispose') disposers.push(listener); },
    };
    const instance = {
      ctx,
      tools,
      dispose() { for (const dispose of disposers.reverse()) dispose(); },
    };
    contexts.push(instance);
    return ctx;
  };

  const first = createContext();
  registerAthenaMemoryPolicy(first);
  registerAthenaMemoryTools(first, {});
  assert.equal(sections.size, 1);
  const section = sections.get('athena:memory-policy');
  assert.equal(section?.order, 650);
  assert.equal(section?.text, MEMORY_POLICY);
  assert.equal(typeof section?.text, 'string');
  assert.ok(section.text.includes(MEMORY_SUGGEST_TRIGGER));
  assert.match(section.text, /用户本人陈述.*稳定偏好和持续习惯/u);
  assert.match(section.text, /不要把职责或目标包装为偏好或习惯保存/u);
  assert.match(section.text, /第三方信息.*临时偏好/u);
  assert.match(section.text, /子代理/u);
  assert.match(contexts[0].tools.get('athena_memory_suggest').description, new RegExp(MEMORY_SUGGEST_TRIGGER));

  contexts[0].dispose();
  assert.equal(sections.size, 0);

  const second = createContext();
  registerAthenaMemoryPolicy(second);
  registerAthenaMemoryTools(second, {});
  assert.equal(sections.size, 1);
  assert.equal(sections.get('athena:memory-policy')?.text, MEMORY_POLICY);
  contexts[1].dispose();
  assert.equal(sections.size, 0);
});
