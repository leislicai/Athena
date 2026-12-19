export const zh = {
  'metrics.time': '响应耗时', 'metrics.seconds': '秒', 'metrics.tokens': 'Token 消耗',
  'metrics.cache': '缓存命中率', 'metrics.unknown': '未提供',
  'metrics.input': '输入', 'metrics.output': '输出', 'metrics.read': '缓存读取',
  'metrics.excluded': '已扣除澄清用时',
  'metrics.explanation': '耗时从本轮开始到结束，扣除澄清工具等待时间。Token 包含本轮各次调用和重试。缓存命中率为缓存读取量占全部输入的比例，数据不全时显示“未提供”。',
  'metrics.hint': '每轮结束后，可在回复下方查看响应耗时、Token 消耗和缓存命中率。展开可查看统计明细。',
}
export const en: Record<keyof typeof zh, string> = {
  'metrics.time': 'Response time', 'metrics.seconds': 's', 'metrics.tokens': 'Tokens',
  'metrics.cache': 'Cache hit rate', 'metrics.unknown': 'Unavailable',
  'metrics.input': 'Input', 'metrics.output': 'Output', 'metrics.read': 'Cache reads',
  'metrics.excluded': 'Question time excluded',
  'metrics.explanation': 'Time covers this turn minus the time spent waiting in the clarification tool. Tokens include all calls and retries. The rate is cache reads divided by total input. Incomplete data is marked unavailable.',
  'metrics.hint': 'Each completed reply shows response time, tokens and cache hit rate. Expand the row for details.',
}
