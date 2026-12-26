/** Run on macOS after building the desktop development runtime and Athena. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from '../../vendor/deepseek-harness/apps/web/node_modules/playwright/index.mjs'

const desktop = resolve(import.meta.dirname, '../../vendor/deepseek-harness/apps/desktop')
const executablePath = createRequire(join(desktop, 'package.json'))('electron')
const home = await mkdtemp(join(tmpdir(), 'athena-stream-desktop-'))
const data = join(home, 'dsh-home')
const userData = join(home, 'desktop')
const profile = join(data, 'profiles/desktop')
const workspace = join(home, 'workspace')
const times = join(data, 'times.jsonl')
const native = process.argv.includes('--deepseek')
const long = process.argv.includes('--full-duration')
const read = () => readFileSync(times, 'utf8').trim().split('\n').map(JSON.parse)

async function launch() {
  await Promise.all([profile, userData, workspace].map(path => mkdir(path, { recursive: true })))
  await writeFile(join(profile, 'cordis.patch.yml'), JSON.stringify([
    { id: 'athena-app-api', config: { workingDirectory: workspace } },
    { id: 'agent-default-model', config: { provider: native ? 'deepseek-official' : 'athena-stream-test', model: 'deepseek-flash' } },
    { id: 'llm-deepseek', disabled: true },
    { id: 'llm-deepseek-account', disabled: true },
    { insert: [{ id: 'athena-stream-test', name: new URL('./stream-model.mjs', import.meta.url).href }] },
  ]))
  // Do not inherit the personal launcher switches, credentials or a browser profile.
  return _electron.launch({
    executablePath, cwd: desktop, args: ['--user-data-dir=' + userData, '--lang=zh-CN', desktop],
    env: {
      HOME: home, ZDOTDIR: home, PATH: process.env.PATH, LANG: 'zh_CN.UTF-8', TMPDIR: home,
      DSH_DESKTOP_PRODUCT: 'athena', DSH_HOME: data, DSH_DESKTOP_USER_DATA_DIR: userData,
      DSH_DESKTOP_PRIMARY_RUNTIME_DIR: join(desktop, '.desktop-build/targets/mac-' + process.arch + '/runtime/primary-runtime'),
      DSH_DESKTOP_OPEN_DEVTOOLS: '0', DSH_TELEMETRY_DISABLED: '1', DSH_STREAM_TIMES: times,
      DSH_STREAM_NATIVE: native ? '1' : '0', DSH_STREAM_LONG: long ? '1' : '0',
    },
  })
}

async function workspacePage(app) {
  const paths = await app.evaluate(async ({ app }) => {
    await app.whenReady()
    return [app.getPath('userData'), process.env.DSH_HOME]
  })
  assert.equal(realpathSync(paths[0]), realpathSync(userData))
  assert.equal(paths[1], data)
  for (let i = 0; i < 200; i++) {
    const page = app.windows().find(w => w.url().startsWith('dsh-app://app/'))
    if (page && existsSync(times) && read().some(([, phase]) => phase === 'ready')
      && await page.locator('[data-chat-page] button[aria-label="添加资料"]:enabled').count()) return page
    await delay(100)
  }
  throw new Error('Isolated Athena workspace or local model did not start')
}

async function exercise(page) {
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact: true })
  const live = page.locator('article[data-streaming=true]')
  const send = async id => {
    await page.locator('textarea[aria-autocomplete=list]:visible').last().fill('ATHENA-' + id +
      (native ? ' 请用中文写一篇约600字的短文，介绍四季的变化，分四段。' : ' 分段测试'))
    await button('发送').last().click()
  }
  const run = async id => {
    // Count visible changes at paint boundaries. A spinner, hidden element or
    // settled message must never pass for a streaming text update.
    await page.evaluate(() => {
      const state = window.athenaProbe = { frames: [], thoughts: [], leaked: false }
      const watch = () => {
        const thought = document.querySelector('[data-thinking-panel="live"] [role=region]')
        if (thought) {
          const rect = thought.getBoundingClientRect()
          const hit = document.elementFromPoint((rect.left + rect.right) / 2, rect.bottom - 8)
          const length = thought.textContent.length
          if (thought.contains(hit) && length !== state.thoughts.at(-1)?.length) {
            state.thoughts.push({ time: Date.now(), length })
          }
        }
        const article = document.querySelector('article[data-streaming=true]')
        const body = article?.querySelector(':scope > div')
        if (body) {
          const text = body.textContent
          if (text.includes('private-test-sentinel') || text.includes('模拟开始')) state.leaked = true
          const rect = body.getBoundingClientRect()
          const hit = document.elementFromPoint((rect.left + rect.right) / 2, rect.bottom - 5)
          if (body.contains(hit) && (text === '青' || text.startsWith('青松')) && text.length !== state.frames.at(-1)?.length) {
            state.frames.push({ time: Date.now(), length: text.length, middle: text.includes('白鹭') })
          }
        }
        state.tick = requestAnimationFrame(watch)
      }
      watch()
    })
    await send(id)
    if (native) {
      const active = page.locator('[data-thinking-panel="live"]')
      await active.getByText('模拟开始' + id, { exact: false }).waitFor()
      assert.equal(await active.getByRole('button').getAttribute('aria-expanded'), 'true')
      assert.ok(await button('停止').last().isVisible())
      assert.equal(await live.count(), 0)
      if (id === 'seasonsMain') {
        await active.getByRole('button').click()
        await delay(160)
        assert.equal(await active.getByRole('region').count(), 0)
        await active.getByRole('button').click()
        if (long) {
          await delay(3600)
          const region = active.getByRole('region')
          assert.ok(await region.evaluate(node => node.scrollHeight > node.clientHeight && node.scrollTop > 0))
          assert.equal(await region.evaluate(node => node.clientHeight % parseFloat(getComputedStyle(node).lineHeight)), 0)
          for (const offset of [0, 92, 0]) {
            const before = await region.evaluate((node, offset) => {
              node.scrollTop = offset
              return node.textContent.length
            }, offset)
            await delay(400)
            assert.equal(await region.evaluate(node => node.scrollTop), offset)
            assert.ok(await region.evaluate((node, before) => node.textContent.length > before, before))
            const bottom = await region.evaluate(node => {
              node.scrollTop = node.scrollHeight
              return node.scrollTop
            })
            await delay(400)
            assert.ok(await region.evaluate((node, bottom) => node.scrollTop > bottom &&
              node.scrollHeight - node.clientHeight - node.scrollTop < 4, bottom), 'follow at the live edge')
          }
          console.log('Preserved three reading positions and resumed following while thinking grew')
          if (process.env.ATHENA_STREAM_PROOF) await page.screenshot({ path: join(process.env.ATHENA_STREAM_PROOF, 'thinking.png') })
        }
      }
      await live.waitFor({ timeout: 55000 })
      assert.equal(await live.locator('[data-thinking-panel] button').getAttribute('aria-expanded'), 'false')
      assert.equal(await live.getByRole('region').count(), 0)
      assert.ok(await button('停止').last().isVisible())
      if (id === 'seasonsSide') {
        await live.locator('[data-thinking-panel] button').click()
        await live.locator('[data-thinking-panel] [role=region]').waitFor()
      }
    }
    const final = page.getByText('金桥' + id + '。', { exact: false })
    await final.last().waitFor()
    await button('停止').last().waitFor({ state: 'hidden' })
    await live.waitFor({ state: 'hidden' })
    assert.equal(await final.count(), 1)
    const { frames, thoughts, leaked } = await page.evaluate(() => {
      const probe = window.athenaProbe
      cancelAnimationFrame(probe.tick)
      delete window.athenaProbe
      return probe
    })
    assert.equal(leaked, false)
    const stamps = Object.fromEntries(read().filter(([key]) => key === id).map(([, step, time]) => [step, time]))
    const early = frames.filter(frame => frame.time < stamps.last)
    assert.ok(early.length >= 2, id + ' must visibly grow before the final SSE packet')
    assert.ok(early.every((frame, i) => i === 0 || frame.length > early[i - 1].length))
    if (stamps.middle) {
      assert.ok(early[0].time < stamps.middle && !early[0].middle)
      assert.ok(early.some(frame => frame.middle))
    }
    console.log(id, { firstMs: early[0].time - stamps.first, spanMs: stamps.last - stamps.first, updates: early.length })
    if (native) {
      assert.ok(stamps.formatting, 'article guidance must reach the model')
      const visible = thoughts.filter(frame => frame.time < stamps.first)
      assert.ok(visible.length >= 8, 'thinking should grow visibly before any answer')
      assert.ok(visible.at(-1).length > 7000)
      const article = page.locator('article').filter({ hasText: '金桥' + id + '。' })
      const panel = article.locator('[data-thinking-panel=complete]')
      assert.equal(await panel.count(), 1)
      const toggle = panel.getByRole('button')
      assert.equal(await toggle.getAttribute('aria-expanded'), id === 'seasonsSide' ? 'true' : 'false')
      const layout = await article.locator('p').evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect()
        return [rect.top, rect.bottom, node.textContent.length]
      }))
      assert.equal(layout.length, 4)
      const gaps = layout.slice(1).map(([top], i) => top - layout[i][1])
      assert.ok(gaps.every(gap => gap >= 6), JSON.stringify(gaps))
      const original = article.getByRole('button', { name: /查看原文/ })
      if (id === 'seasonsMain') {
        const displayed = await article.locator('p').allTextContents()
        assert.equal(displayed.join('').length, 633)
        if (process.env.ATHENA_STREAM_PROOF) await article.screenshot({ path: join(process.env.ATHENA_STREAM_PROOF, 'answer.png') })
        await original.click()
        assert.deepEqual(await article.locator('p').allTextContents(), [displayed.join('')])
        await article.getByRole('button', { name: '分段阅读' }).click()
        assert.deepEqual(await article.locator('p').allTextContents(), displayed)
      } else assert.equal(await original.count(), 0)
      if (id !== 'seasonsSide') await toggle.click()
      const text = await panel.getByRole('region').textContent()
      assert.ok(text.startsWith('模拟开始' + id) && text.endsWith('模拟结束' + id))
      assert.equal(text.length, 8707 + 2 * (4 + id.length))
      await delay(100)
      assert.ok(await panel.getByRole('region').evaluate(node => {
        const rect = node.getBoundingClientRect()
        return node.contains(document.elementFromPoint(rect.left + 30, rect.top + 10))
      }), 'the expanded panel must remain visible even above a long answer')
      await toggle.click()
      console.log(id, { thinkingFirstMs: visible[0].time - stamps.thinking,
        beforeAnswerMs: stamps.first - stamps.request, visibleThinkingUpdates: visible.length,
        answerLength: layout.reduce((n, row) => n + row[2], 0), gaps })
    }
  }
  if (native) {
    await run('seasonsMain')
    await page.reload({ waitUntil: 'domcontentloaded' })
    const history = page.locator('article').filter({ hasText: '金桥seasonsMain。' })
    await history.locator('[data-thinking-panel=complete] button').click()
    assert.ok((await history.getByRole('region').textContent()).endsWith('模拟结束seasonsMain'))
    assert.equal(read().filter(([id, phase]) => id === 'seasonsMain' && phase === 'request').length, 1)
    console.log('Restored separate thinking after reload without another request')
    await send('seasonsResume')
    const restored = page.locator('[data-thinking-panel=live] [role=region]').filter({ hasText: '模拟开始seasonsResume' })
    await restored.waitFor()
    await delay(280)
    const length = (await restored.textContent()).length
    await page.reload({ waitUntil: 'domcontentloaded' })
    await restored.waitFor()
    assert.ok((await restored.textContent()).length >= length)
    await page.getByText('金桥seasonsResume。', { exact: false }).waitFor()
    await live.waitFor({ state: 'hidden' })
    assert.equal(read().filter(([id, phase]) => id === 'seasonsResume' && phase === 'request').length, 1)
    console.log('Restored a live thinking prefix without another request')
    await button('新建旁聊').first().click()
    await run('seasonsSide')
    await send('seasonsStop')
    await page.locator('[data-thinking-panel=live]').getByText(/模拟开始seasonsStop/).waitFor()
    await button('停止').last().click()
    await page.locator('[data-thinking-panel=live]').waitFor({ state: 'hidden' })
    assert.equal(await page.getByText(/模拟开始seasonsStop/).count(), 0)
    await button('主聊天').first().click()
    await page.getByText('金桥seasonsMain。', { exact: false }).waitFor()
    await button('快捷面板').first().click()
    await button('新建工作').last().click()
    await run('seasonsQuick')
    assert.ok(!read().some(([id, phase]) => id === 'seasonsStop' && phase === 'first'))
    return
  }
  await run('main')
  await run('burstMain')
  await send('restore')
  await live.getByText('青松restore。', { exact: false }).waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await live.getByText('青松restore。', { exact: false }).waitFor()
  await page.getByText('金桥restore。', { exact: false }).waitFor()
  await live.waitFor({ state: 'hidden' })
  assert.equal(await page.getByText('青松restore。', { exact: false }).count(), 1)
  assert.equal(read().filter(([id, phase]) => id === 'restore' && phase === 'first').length, 1)
  console.log('Restored an active reply without sending the prompt again')
  await send('drop')
  await live.getByText('青松drop。', { exact: false }).waitFor()
  await page.getByText(/这条消息未能完成|消息未完成/).last().waitFor({ timeout: 30000 })
  await live.waitFor({ state: 'hidden' })
  assert.equal(await page.getByText('青松drop。', { exact: false }).count(), 1)
  await button('取回问题，编辑后重发').click()
  assert.equal(await page.locator('textarea[aria-autocomplete=list]:visible').last().inputValue(), 'ATHENA-drop 分段测试')
  await run('burstRetry')
  assert.equal(await page.getByText('青松drop。', { exact: false }).count(), 1)
  await button('新建旁聊').first().click()
  await run('side')
  await run('burstSide')
  await send('stop')
  await live.getByText('青松stop。', { exact: false }).waitFor()
  await button('停止').last().click()
  await page.getByText('已停止生成，已收到的内容保留在这里。', { exact: false }).waitFor()
  assert.equal(await page.getByText('青松stop。', { exact: false }).count(), 1)
  await send('switch')
  await live.getByText('青松switch。', { exact: false }).waitFor()
  await button('主聊天').first().click()
  await page.getByText('金桥main。', { exact: false }).waitFor()
  assert.equal(await live.count(), 0)
  assert.equal(await page.getByText('青松switch。', { exact: false }).count(), 0)
  await button('快捷面板').first().click()
  await button('新建工作').last().click()
  await run('quick')
  await run('burstQuick')
  assert.equal(await page.getByText('private-test-sentinel', { exact: false }).count(), 0)
  assert.ok(!read().some(([id, phase]) => id === 'stop' && phase === 'last'))
}

let app
try {
  app = await launch()
  await exercise(await workspacePage(app))
} catch (error) {
  if (existsSync(times)) console.error('Local provider events', read().slice(-10))
  throw error
} finally {
  if (app) {
    const child = app.process()
    await Promise.race([app.close().catch(() => {}), delay(5000, null, { ref: false })])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
  }
  await rm(home, { recursive: true, force: true, maxRetries: 3 })
}
