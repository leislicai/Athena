// Exercise the real OpenAI-compatible transport, including MIME and tool parsing,
// without ever opening a socket or looking up the desktop profile.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { dsh, route } from '../loop-v7/connection.mjs'
import { PiAiAdapter } from '../../../vendor/deepseek-harness/packages/llm/llm-pi-ai/lib/index.js'

export async function offline(inspect, next, usageFor = () => ({ prompt_tokens:10, completion_tokens:8, total_tokens:18 })) {
  const { resolveProfiles } = await import(join(dsh,'packages/llm/llm-pi-ai/src/config.ts'))
  const { memoryAuth } = await import(join(dsh,'packages/llm/llm-pi-ai/tests/auth-double.ts'))
  const baseURL = 'https://athena.invalid'
  const profiles = resolveProfiles({at:{api:'openai-completions',baseURL,models:[{id:route.model,name:'test'}]}})
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    assert(String(url?.url ?? url) === baseURL + '/chat/completions')
    const receipt = inspect(JSON.parse(init.body))
    const message = next()
    if (message instanceof Response) {
      receipt.status = message.status
      return message
    }
    const call = typeof message !== 'string'
    const delta = call
      ? { tool_calls:[{index:0, id:'call_'+(receipt.step??0), type:'function',
          function:{name:'ask_user_question', arguments:JSON.stringify(message)}}] }
      : { content:message }
    const lines = [
      { choices:[{ index:0, delta:{ role:'assistant',...delta }, finish_reason:null }] },
      { choices:[{ index:0, delta:{}, finish_reason:call?'tool_calls':'stop' }],
        usage:usageFor(receipt) },
    ].map(row=>'data: ' + JSON.stringify(row) + '\n\n')
    receipt.status = 200
    return new Response(lines.join('')+'data: [DONE]\n\n',{ headers:{'Content-Type':'text/event-stream'} })
  }
  return {
    adapter:new PiAiAdapter({profiles:()=>profiles, resolveApiKey:async()=>'mock', auth:memoryAuth()}),
    close:()=>{ globalThis.fetch = original },
  }
}
