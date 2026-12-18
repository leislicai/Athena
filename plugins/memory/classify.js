/**
 * Manual entries stay local. Chat tools can supply their contextual assessment.
 * Keep ambiguous wording out of procedural instructions unless it names a workflow.
 */
export function classifyMemory(content, fallback = 'preference') {
  const text = content.normalize('NFKC').toLowerCase().trim();
  const action = /(?:核对|检查|审核|确认|征求|请示|验证|测试|自测|备份|查阅|查证|搜索|检索|调研|复盘|回顾|审批|跟进|提交计划|列出计划|制定计划|看源码|对照原文|先问|跑一遍|跑完|跑测试)/u;
  if (action.test(text) || /(?:每周|每月|每天|每日|定期|习惯于|工作流程|工作步骤)/u.test(text)) return 'habit';
  if (/\b(?:before|after|always|weekly|daily|monthly|usually)\b.*\b(?:test|tests|check|review|verify|ask|confirm|approve|approval|back up|validate|research|consult|run)\b/u.test(text)
    || /\b(?:ask|confirm|check|review|verify|test|back up|run tests)\b.*\b(?:before|after|first)\b/u.test(text)) return 'habit';
  if (/(?:结论|观点|语气|表达|风格|简洁|简短|字数|字体|字号|格式|排版|配色|语言|中文|英文|表格|标题|段落|要点|偏好|喜欢|回复|回答|\b(?:format|style|tone|language|concise|conclusion|prefer)\b)/u.test(text)) return 'preference';
  if (/先.{1,64}(?:然后|再|之后)|(?:完成|执行|开始|交付|发布|发送|操作|提交|修改|删除|开发)(?:之)?[前后]|\bfirst\b.+\bthen\b/u.test(text)) return 'habit';
  return fallback;
}
