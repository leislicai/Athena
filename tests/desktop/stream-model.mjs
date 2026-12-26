/** Local Messages SSE endpoint behind the production DeepSeek streaming adapter. */
import { once } from 'node:events'
import { appendFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { createGzip } from 'node:zlib'
import { DeepSeekAdapter, resolveAdapterOptions } from '../../vendor/deepseek-harness/packages/llm/llm-deepseek/lib/index.js'

export const name = 'athena-stream-test'
export const inject = ['llm']
const model = 'deepseek-flash'
const mark = (id, phase) => appendFileSync(process.env.DSH_STREAM_TIMES, JSON.stringify([id, phase, Date.now()]) + '\n')
const native = process.env.DSH_STREAM_NATIVE === '1'

// Synthetic text only. Match the observed count and elapsed time without
// copying any message, thinking output, or personal session into this test.
async function paced(count, span, emit, res) {
  const start = Date.now()
  let i = 0
  while (i < count && !res.destroyed) {
    const end = Math.min(count, 1 + Math.floor((Date.now() - start) * (count - 1) / span))
    while (i < end) emit(i++)
    if (i < count) await delay(9)
  }
}

function essay(id) {
  const descriptions = [
    '春风拂过田野，草叶上的露珠映着初升的太阳。河面上最后一层薄冰裂开了，鸭子排着队从桥洞下游过。院子里，玉兰把白色的花苞举到窗前。淡淡花香随风飘远。孩子们带着风筝去堤上，跑累了就躺在草地上看云。细雨过后，泥土的清香顺着敞开的窗子飘进了家里。等到燕子衔着湿泥飞回旧巢，门前那棵老柳树也已经垂下了青翠的枝条。',
    '夏日午后，孩子们坐在树荫下听蝉鸣。墙外的葡萄架遮住半条小路，一串串青果藏在宽大的叶片下面。远处传来几声闷雷，风一吹，满树的叶子翻出浅色的背面。豆大的雨点落在瓦上，起初还能一颗颗数清，转眼就连成一片。雨停以后，晚霞给屋顶涂上一层金色。家家户户把竹椅搬出来，在凉快的风里慢慢摇着蒲扇。几只萤火虫在草丛里亮起微光。',
    '秋风沿着山坡吹过，果园里飘来淡淡的香气。清晨的阳光斜斜穿过枝叶，把一只只熟透的柿子照得透亮。树下铺满金黄的落叶，踩上去沙沙作响。老人提着竹篮，沿着田埂去收最后一茬豆角。稻谷在院子里摊开，麻雀从树梢上飞下来，又被孩子们的笑声惊起。暮色一天天来得早了，河边的芦花白得像雪，雁群从村庄上空掠过，朝着更暖和的地方飞去。',
    '冬雪落在屋檐，远处的小路渐渐安静下来。推开门，昨夜路过的猫在台阶上留下了一串小小的脚印。河湾结了冰，岸边光秃秃的树枝把细长的影子投在雪地上。屋里炉火正旺，汤锅冒着白气，窗玻璃上凝结的水珠慢慢滑落。等到晴天，屋檐下的冰柱开始滴水，向阳的墙角已经有几颗嫩芽悄悄钻出了泥土。又一个春天正从这里出发。',
  ]
  // Only the main chat needs the single-line fallback. Other views exercise real blank lines.
  return '青松' + id + '。' + descriptions.join(id === 'seasonsMain' ? '' : '\n\n') + '金桥' + id + '。'
}

async function reply(req, res) {
  const bytes = []
  for await (const data of req) bytes.push(data)
  const body = JSON.parse(Buffer.concat(bytes).toString())
  if (req.method !== 'POST' || !body.stream || req.headers.accept !== 'text/event-stream') {
    throw new Error('Expected a streaming Messages request')
  }
  // Background requests such as session titles must not consume a numbered case.
  const id = body.tools?.length && req.headers['x-deepseek-harness-session-id']
    ? [...JSON.stringify(body.messages).matchAll(/ATHENA-(\w+)/gu)].at(-1)?.[1] : undefined
  const seasons = native && id?.startsWith('seasons')
  const long = id === 'seasonsMain' && process.env.DSH_STREAM_LONG === '1'
  if (seasons) {
    mark(id, 'request')
    if (JSON.stringify(body.messages).includes('段与段之间空一行')) mark(id, 'formatting')
    if (long) await delay(1196)
  }
  // A gateway may compress small events without a per-event sync flush.
  // Negotiate normally so the timing assertions detect a buffered stream.
  const gzip = req.headers['accept-encoding']?.includes('gzip') ? createGzip() : undefined
  if (gzip) {
    res.setHeader('Content-Encoding', 'gzip')
    gzip.pipe(res)
    res.once('close', () => gzip.destroy())
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  res.flushHeaders()
  const stream = gzip ?? res
  const emit = (type, data = {}) => stream.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n')
  const delta = (index, delta) => emit('content_block_delta', { index, delta })
  emit('message_start', { message: { id: 'msg_test', model, usage: { input_tokens: 12, output_tokens: 1 } } })
  if (id) {
    emit('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } })
    if (seasons) {
      mark(id, 'thinking')
      const sample = '本机演示文字，模拟分块持续到达。四季的短文按春、夏、秋、冬依次展开，每段以不同的自然景物开头。\n'
      await paced(8709, long ? 35833 : 2200, i => delta(0, {
        type: 'thinking_delta', thinking: i === 0 ? '模拟开始' + id : i === 8708 ? '模拟结束' + id : sample[i % sample.length],
      }), res)
      if (res.destroyed) return
    } else for (let i = 0; i < 16; i++) {
      if (res.destroyed) return
      for (let j = 0; j < 16; j++) delta(0, { type: 'thinking_delta', thinking: 'private-test-sentinel' })
      await delay(8)
    }
    emit('content_block_stop', { index: 0 })
  }
  const index = id ? 1 : 0
  emit('content_block_start', { index, content_block: { type: 'text', text: '' } })
  const text = text => delta(index, { type: 'text_delta', text })
  if (!id) text('本地流式测试')
  else if (seasons) {
    const answer = essay(id)
    mark(id, 'first')
    await paced(462, 1546, i => {
      if (i === 461) mark(id, 'last')
      text(answer.slice(Math.floor(i * answer.length / 462), Math.floor((i + 1) * answer.length / 462)))
    }, res)
    if (res.destroyed) return
  } else {
    mark(id, 'first')
    text('青松' + id + '。')
    if (id === 'drop') {
      // Terminate the response before the block and message settle.
      await delay(300)
      stream.end()
      return
    }
    if (id.startsWith('burst')) {
      for (let i = 0; i < 10; i++) {
        for (const char of '这是一段用于验证中文分块连续展示的正文，沿河向北走。') text(char)
        await delay(26)
      }
    } else {
      await delay(1000)
      if (res.destroyed) return
      mark(id, 'middle')
      text('白鹭。')
      await delay(1000)
    }
    if (res.destroyed) return
    mark(id, 'last')
    text('金桥' + id + '。')
  }
  emit('content_block_stop', { index })
  emit('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 30 } })
  emit('message_stop')
  stream.end()
}

export async function apply(ctx) {
  const server = createServer((req, res) => reply(req, res).catch(error => res.destroy(error)))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  ctx.effect(() => () => { server.closeAllConnections(); server.close() }, 'stop local SSE server')
  const options = resolveAdapterOptions({ baseURL: 'http://127.0.0.1:' + server.address().port + '/anthropic' })
  const adapter = new DeepSeekAdapter({
    options: () => options,
    resolveAuth: async () => ({ headers: { 'x-api-key': 'local-test-only' } }),
    resolveUserId: () => 'local-test',
    prepareExtensions: async () => ({ fields: {}, accept: async () => {} }),
    discoverModels: async provider => [await adapter.resolveModel(provider, model)],
  })
  ctx.effect(() => ctx.llm.registerAdapter([native ? 'deepseek-official' : name], adapter), 'register local SSE adapter')
  mark('provider', 'ready')
}
