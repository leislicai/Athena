/** Isolated evaluator for the user's configured hy3 route. Never print a provider body or credential. */
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parseCredentialsDocument, CREDENTIALS_FILENAME } from '../../../vendor/deepseek-harness/packages/credentials/credentials-local/lib/index.js'
import { PiAiAdapter } from '../../../vendor/deepseek-harness/packages/llm/llm-pi-ai/lib/index.js'

export const repo = resolve(import.meta.dirname, '../../..')
export const dsh = join(repo,'vendor/deepseek-harness')
const load = createRequire(join(dsh, 'package.json'))
load('tsx/esm/api').register({tsconfig:false})
const {resolveProfiles}=await import(join(dsh,'packages/llm/llm-pi-ai/src/config.ts'))
const {memoryAuth}=await import(join(dsh,'packages/llm/llm-pi-ai/tests/auth-double.ts'))
export const route = {provider:'at',model:'hy3'}
export function connect({maxRequests=2,inspect,withWork=false}={}) {
  const root=JSON.parse(readFileSync(join(repo,'.tooling/personal-root.json'),'utf8')).root
  const home=join(root,'Personal/dsh-home')
  const plugins=load('js-yaml').load(readFileSync(join(home,'profiles/desktop/cordis.patch.yml'),'utf8'))
  const provider=plugins.find(x=>x.id==='llm-pi-ai')?.config?.providers?.at
  assert(provider?.api==='openai-completions' && provider.apiKeyEnv==='AT_API_KEY')
  assert(['https://alltokens.cc','https://alltokens.cc/','https://alltokens.cc/v1','https://alltokens.cc/v1/'].includes(provider.baseURL))
  assert(provider.models.some(m=>m.id===route.model))
  const key=parseCredentialsDocument(readFileSync(join(home,CREDENTIALS_FILENAME),'utf8'),join(home,CREDENTIALS_FILENAME)).refs.get(provider.apiKeyEnv)
  assert(key,'hy3 key is missing')
  const baseURL=provider.baseURL.replace(/\/$/,'')
  const profiles=resolveProfiles({at:{api:provider.api,baseURL,models:[{id:route.model,name:'hy3'}]}})
  const original=globalThis.fetch
  let count=0
  const statuses=[]
  globalThis.fetch=async (url,init)=>{
    const target=String(url?.url??url)
    assert(target===baseURL+'/chat/completions' && init?.method==='POST','Refusing unexpected model request')
    const body=JSON.parse(init.body)
    assert(body.model===route.model && (body.tools??[]).every(t=>t.function?.name==='ask_user_question' || (withWork && t.function?.name==='athena_conversation_work')))
    const receipt=inspect?.(body)
    assert(++count<=maxRequests,'Request budget exceeded')
    let response
    try{response=await original(url,{...init,redirect:'error',signal:AbortSignal.any([init.signal,AbortSignal.timeout(60000)].filter(Boolean))})}catch(error){
      const code=error?.cause?.code??error?.name
      if(receipt)receipt.failure=typeof code==='string' && /^[a-zA-Z_]{1,48}$/.test(code)?code:'network'
      throw error
    }
    if(receipt)receipt.status=response.status
    statuses.push(response.status)
    return response
  }
  return {baseURL, statuses, used:()=>count, close:()=>{globalThis.fetch=original},
    adapter:new PiAiAdapter({profiles:()=>profiles,resolveApiKey:async()=>key,auth:memoryAuth()})}
}
