/** Headless acceptance through the built Athena Web UI. Run after the host and client build. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '../../vendor/deepseek-harness/apps/web/node_modules/playwright/index.mjs'

const root = resolve(import.meta.dirname, '../..')
const dsh = join(root, 'vendor/deepseek-harness')
const probe = []
const count = name => probe.filter(event => event === name).length
const prompt = '发布会定于周五，场地尚未确认。请分别分析事实和风险。'

async function start(home) {
  const workspace = join(home, 'workspace')
  const data = join(home, 'dsh-home')
  const profile = join(data, 'profiles/athena')
  await mkdir(workspace)
  const packages = {
    '@deepseek-ai/dsh-athena-app': join(dsh,'packages/athena/app'),
    '@athena/memory': join(root,'plugins/memory'),
    '@deepseek-ai/dsh-athena-app-api': join(dsh,'packages/athena/app-api'),
    '@deepseek-ai/dsh-athena-client': join(dsh,'apps/athena-client'),
  }
  for (const [name,path] of Object.entries(packages)) {
    const link = join(profile,'node_modules',name)
    await mkdir(dirname(link),{recursive:true})
    await symlink(path,link,'junction')
  }
  const bundles = ['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app', ...Object.keys(packages)]
  const dependencies = Object.fromEntries(Object.entries(packages).map(([key,path])=>[key,'link:'+path]))
  await writeFile(join(profile,'package.json'),JSON.stringify({private:true,name:'athena-lab-smoke',dependencies,dsh:{profile:{bundles}}}))
  await writeFile(join(profile,'cordis.yml'),'[]\n')
  await writeFile(join(profile,'cordis.patch.yml'),JSON.stringify([
    {id:'athena-app-api',config:{workingDirectory:workspace,delegationTimeoutMs:3500}},
    {id:'agent-default-model',config:{provider:'athena-lab-smoke',model:'local-text'}},
    {id:'llm-deepseek',disabled:true},
    {id:'llm-deepseek-account',disabled:true},
    {insert:[{id:'athena-lab-smoke',name:new URL('./lab-model.mjs',import.meta.url).href}]},
  ]))
  // Keep all connection credentials and model/provider settings out of this process.
  const cli = spawn(process.execPath, [
    join(dsh,'apps/cli/lib/bin.js'), '--profile','athena',
    '--patch',join(dsh,'apps/web/tests/pin-browse-picker.overlay.yml'),
    '--host','127.0.0.1','--port','0','--no-open',
  ], {
    cwd:workspace, stdio:['ignore','pipe','pipe'],
    env:{HOME:home,DSH_HOME:data,PATH:process.env.PATH,LANG:'zh_CN.UTF-8',DSH_TELEMETRY_DISABLED:'1'},
  })
  const login = Promise.withResolvers()
  let diagnostic = ''
  createInterface({input:cli.stderr}).on('line',line=>{
    diagnostic = (diagnostic + '\n' + line.replace(/https?:\/\/\S+/gu,'[local-url]')).slice(-1200)
  })
  const lines = createInterface({input:cli.stdout})
  lines.on('line',line=>{
    // The login URL is a local secret. Never print or persist it.
    const url = line.match(/^dsh web: (http:\/\/127\.0\.0\.1:\d+\/\S+)$/u)?.[1]
    if (url) login.resolve(new URL(url))
    if (line.startsWith('athena-lab-smoke ')) probe.push(line.slice('athena-lab-smoke '.length))
  })
  cli.once('error',login.reject)
  cli.once('exit',code=>login.reject(new Error('Athena Web stopped before startup ('+code+')'+diagnostic)))
  return {cli, login:login.promise}
}

async function exercise(page) {
  const button = name => page.getByRole('button',{name,exact:true}).first()
  const visible = text => page.getByText(text,{exact:true}).last().waitFor()
  const lab = page.getByRole('switch',{name:'多 Agent 协作',exact:true})
  const reports = page.locator('details').filter({hasText:'多 Agent 协作'})
  const send = async text => {
    await page.getByRole('textbox').last().fill(text)
    await button('发送').click()
  }
  const select = async name => {
    const radio = page.getByRole('radio',{name,exact:true})
    await radio.locator('..').click()
    await page.getByRole('radio',{name,exact:true,checked:true,disabled:false}).waitFor()
  }
  const openLab = async () => {
    await button('Athena 实验室').click()
    await lab.waitFor()
  }
  await openLab()
  assert.equal(await lab.getAttribute('aria-checked'),'false')
  assert.ok(await lab.isDisabled())
  await select('自定义模式')
  await lab.click()
  await page.getByRole('switch',{name:'多 Agent 协作',checked:true,disabled:false}).waitFor()
  await button('返回聊天').click()
  await send('你好，先前历史标记。')
  await visible('简单问题直接回复。')
  assert.equal(count('child'),0)
  await send(prompt)
  await visible('两项核对完毕，周五举行，场地待定。')
  assert.deepEqual(probe,['child','child','child-finished','child-finished'])
  await reports.locator('summary').click()
  const expanded = await reports.innerText()
  for (const field of ['2/2','事实提取','风险分析','场地尚未确认。','Token 消耗 40']) assert.ok(expanded.includes(field),field)
  await page.reload()
  await reports.waitFor()
  assert.equal(count('child'),2)
  console.log('PASS Lab settings, direct reply, concurrent dispatch, findings, usage and replay')

  await send('超时测试。'+prompt)
  await visible('时间已核对，风险分析超时。')
  await reports.last().locator('summary').click()
  assert.match(await reports.last().innerText(),/部分任务未完成/u)
  assert.match(await reports.last().innerText(),/超时/u)
  assert.equal(count('aborted'),1)
  await send('停止测试。'+prompt)
  await page.getByText(/正在分派和收集结果/u).waitFor()
  const deadline = Date.now()+2500
  while (count('child')<6 && Date.now()<deadline) await delay(25)
  assert.equal(count('child'),6)
  await button('停止').click()
  await page.getByText(/协作已停止/u).waitFor()
  await page.reload()
  await page.getByText(/协作已停止/u).waitFor()
  assert.equal(count('aborted'),3)
  await send('拒绝测试。'+prompt)
  await visible('未分派，转为直接回复。')
  await page.getByText(/分工或原文未通过检查/u).waitFor()
  assert.equal(count('child'),6)
  console.log('PASS timeout, partial synthesis, Stop, cancellation replay and rejected input')

  for (const [index,mode] of ['原生模式','智能协作'].entries()) {
    await openLab()
    await select(mode)
    assert.ok(await lab.isDisabled())
    assert.equal(await lab.getAttribute('aria-checked'),'false')
    await button('返回聊天').click()
    await send(mode+'。'+prompt)
    await page.getByText('普通模式直接回复。',{exact:true}).nth(index).waitFor()
    assert.equal(count('child'),6)
  }
  await openLab()
  await select('自定义模式')
  assert.equal(await lab.getAttribute('aria-checked'),'true')
  await button('返回聊天').click()
  await button('新建旁聊').click()
  await page.getByText(/对话记录独立/u).waitFor()
  await send(prompt)
  await visible('两项核对完毕，周五举行，场地待定。')
  assert.equal(count('child'),8)
  assert.equal(await reports.count(),1)
  await reports.locator('summary').click()
  await button('切换为深色模式').click()
  await page.setViewportSize({width:768,height:760})
  assert.ok(await reports.evaluate(node=>node.scrollWidth<=node.clientWidth+1))
  await page.setViewportSize({width:1360,height:880})
  await openLab()
  await button('旁聊对照').click()
  await page.getByRole('switch',{name:'开启旁聊对照'}).click()
  await page.getByRole('switch',{name:'开启旁聊对照',checked:true,disabled:false}).waitFor()
  await button('返回聊天').click()
  await button('新建旁聊').click()
  await page.getByRole('heading',{name:'今天想做什么？'}).waitFor()
  await send(prompt)
  await visible('普通模式直接回复。')
  assert.equal(count('child'),8)
  assert.equal(await reports.count(),0)
  assert.ok(!probe.some(event=>event.startsWith('unexpected-')))
  console.log('PASS preset isolation, custom persistence, side chat, dark layout and comparison')
}

const home = await mkdtemp(join(tmpdir(),'athena-lab-web-'))
let cli, browser
try {
  const host = await start(home)
  cli = host.cli
  const url = await Promise.race([host.login,delay(30000,null,{ref:false}).then(()=>{throw new Error('Web startup timed out')})])
  // Full Chromium implements the speech interfaces used by Athena. No existing window or profile is used.
  browser = await chromium.launch({headless:true,channel:'chromium'})
  const page = await browser.newPage({locale:'zh-CN',viewport:{width:1360,height:880}})
  page.setDefaultTimeout(10000)
  await page.route('**/*',route=>new URL(route.request().url()).origin===url.origin ? route.continue() : route.abort())
  await page.goto(url.href).catch(()=>{throw new Error('Could not open the isolated Athena Web instance')})
  await exercise(page)
} finally {
  try { await browser?.close() } finally {
    if (cli && cli.exitCode===null && cli.signalCode===null) {
      const closed = once(cli,'exit')
      cli.kill('SIGINT')
      await closed
    }
    await rm(home,{recursive:true,force:true})
  }
}
