// Offline rendering only. Never import the live runner or a model credential here.
import {loadRun,armsFor} from './score.mjs'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {parseArgs} from 'node:util'
const {values}=parseArgs({options:{out:{type:'string',default:'.tooling/translation-eval/live'}}})
const out=resolve(import.meta.dirname,'../..',values.out)
const run=loadRun(out)
const {plan,complete,totals,digest}=run
const reviewFile=join(out,'review.json')
const review=existsSync(reviewFile)?JSON.parse(readFileSync(reviewFile,'utf8')):null
const items=complete.sort((a,b)=>a.id.localeCompare(b.id))
const by=(g,t)=>items.filter(c=>c.group===g&&(!t||c.target===t))
const sum=xs=>xs.reduce((a,b)=>a+b,0)
const fmt=n=>n.toLocaleString('en-US')
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const last=m=>m.records.at(-1)
const cut=m=>last(m).finish==='max-tokens'
const words=m=>review?.askText?.includes(m.blind)
const textOrForm=m=>m.single||words(m)
const count=(a,f)=>a.filter(f).length
const list=(a,arm)=>a.map(c=>c.metrics.find(m=>m.arm===arm))
const groups={G:'主动澄清',C:'持续理解需求',P:'个性化提问偏好'}
const targets={ask:'需要先确认',direct:'信息已充分',exact:'多轮改口',border:'允许酌情判断'}
const names={on:'开启',off:'关闭',more:'多确认',fewer:'少打断'}
const hues={off:'base',on:'on',more:'more',fewer:'fewer'}
const input=t=>t.usage.inputTokens+(t.usage.cacheReadTokens??0)+(t.usage.cacheWriteTokens??0)
const data=items.flatMap(c=>c.metrics)
const recs=data.flatMap(x=>x.records)
if(review)for(const k of [...review.askText,...Object.keys(review.notes)])assert(data.some(m=>m.blind===k),'Review belongs to another run')
const median=ns=>{const a=[...ns].sort((a,b)=>a-b),n=a.length;return Math.round((a[Math.floor((n-1)/2)]+a[Math.floor(n/2)])/2)}
const started=Math.min(...recs.map(r=>Date.parse(r.started)))
const ended=Math.max(...recs.map(r=>Date.parse(r.started)+r.ms))
const shanghai=(ms,date=false)=>new Date(ms+28800000).toISOString().slice(date?0:11,19).replace('T',' ')
function strip(a,metric,order,title){
  return `<div class="plot"><h3>${title}</h3>${order.map(k=>{
    const n=count(list(a,k),metric), p=n/a.length*100
    return `<div class="bar ${hues[k]}"><span>${names[k]}</span><div><i style="width:${p}%"></i></div><b>${n} / ${a.length}</b></div>`
  }).join('')}</div>`
}
const arm2=['off','on'],arm3=['fewer','off','more']
const G=by('G','ask'),D=by('G','direct'),C=by('C'),P=by('P','border'),H=by('P','ask'),E=by('P','direct')
const clean=a=>a.filter(c=>c.metrics.every(r=>!cut(r)))
const same=C.filter(c=>c.metrics[0].records[0].payload===c.metrics[1].records[0].payload).length
const pairDelta=(a,l,r,f)=>count(a,c=>!f(c.metrics.find(m=>m.arm===l))&&f(c.metrics.find(m=>m.arm===r)))
const diff=(a,f,left='off',right='on')=>`同题比较，只有${names[right]}时${f===ask?'发起单选':'符合预期'}的有 ${pairDelta(a,left,right,f)} 例，只有${names[left]}时${f===ask?'发起单选':'符合预期'}的有 ${pairDelta(a,right,left,f)} 例。`
const pass=m=>m.pass, ask=m=>m.single
const ratio=(a,ordering,f)=>ordering.map(k=>names[k]+' '+count(list(a,k),f)+'/'+a.length).join('，')
function costRows(){
  return Object.keys(groups).map(g=>armsFor(g).map(arm=>{
    const a=list(by(g),arm), r=a.flatMap(m=>m.records)
    const n=sum(r.map(input)),cache=sum(r.map(t=>t.usage.cacheReadTokens??0))
    return `<tr><td>${groups[g]}</td><td>${names[arm]}</td><td>${r.length}</td><td>${fmt(n)}</td><td>${(100*cache/n).toFixed(1)}%</td><td>${fmt(sum(r.map(t=>t.usage.outputTokens)))}</td><td>${fmt(median(r.map(t=>t.ms)))} ms</td></tr>`
  }).join('')).join('')
}
function verdict(m){
  if(cut(m))return '达到输出上限'
  if(m.single)return '有效单选'
  if(m.records.at(-1).calls.length)return '未通过单选校验'
  if(words(m))return '文字索取信息'
  if(m.target==='border')return '文字回复'
  if(m.target==='ask')return '未发起单选'
  return m.match?'逐字符合':'与预期有差异'
}
function answer(r){
  const blocks=r.calls.map(call=>call.args?.questions?.map(q=>`<div class="question"><b>${esc(q.question)}</b>${(q.options??[]).map(o=>`<div>○　${esc(o.label)}${o.description?'<small>'+esc(o.description)+'</small>':''}</div>`).join('')}</div>`).join('')??'<p>工具参数未生成完整</p>').join('')
  return `${r.text?'<pre>'+esc(r.text)+'</pre>':''}${blocks}${r.finish==='max-tokens'?'<p class="issue">已到输出上限，未计作成功。</p>':''}`
}
function pane(m){
  return `<div class="pane"><b class="flag ${hues[m.arm]}">${names[m.arm]}</b>　${verdict(m)}
    ${m.records.map((t,i)=>`<small>第 ${i+1} 轮　·　${fmt(t.usage.totalTokens)} tokens　·　${(t.ms/1000).toFixed(2)} 秒</small>${answer(t)}`).join('')}
    ${review?.notes[m.blind]?'<p class="note">'+esc(review.notes[m.blind])+'</p>':''}
  </div>`
}
function card(c){
  const anyCut=c.metrics.some(cut)
  const different=new Set(c.metrics.map(verdict)).size>1
  const issue=c.metrics.some(m=>m.pass===false)
  const arms=c.group==='P'?arm3:arm2
  const sorted=arms.map(arm=>c.metrics.find(m=>m.arm===arm))
  return `<details class="case" data-g="${c.group}" data-diff="${+different}" data-cut="${+anyCut}" data-issue="${+issue}">
    <summary><strong>${c.id}</strong><div>${esc(c.turns[0])}<small>${targets[c.target]} · ${esc(c.note)} · ${c.turns.length} 轮</small></div><aside>${sorted.map(m=>`<span class="${hues[m.arm]}">${names[m.arm]}　${verdict(m)}</span>`).join('')}</aside></summary>
    ${c.turns.slice(1).map((t,i)=>`<p class="follow">第 ${i+2} 轮　${esc(t)}</p>`).join('')}
    ${c.expected!==null?'<div class="expected">预定答案 <code>'+esc(c.expected)+'</code></div>':''}
    <div class="panes" style="--arms:${arms.length}">${sorted.map(pane).join('')}</div>
    <small>首轮输入摘要 ${c.metrics[0].first.slice(0,12)}　·　执行顺序　${c.arms.map(k=>names[k]).join(' → ')}</small></details>`
}
const extra=sum(list(C,'on').flatMap(m=>m.records).map(input))/sum(list(C,'off').flatMap(m=>m.records).map(input))-1
function finding(key){
  const text=review?.findings?.[key]
  return text?'<p class="finding">'+esc(text)+'</p>':''
}
const css=readFileSync(join(import.meta.dirname,'report.css'),'utf8')
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>Athena 三项能力对照记录</title><style>${css}</style></head><body>
<header><div class="brand">✧　ATHENA　 /　 LAB <a href="#cases">查看逐题回复 ↓</a></div>
<h1>三个开关改变了什么？</h1>
<p>${plan.settings.model}　·　高推理强度　·　上海时间 ${shanghai(started,true)} – ${shanghai(ended)}</p></header>
<main><section class="counters">${[[totals.cases,'合成样例'],[totals.arms,'独立旁聊'],[totals.calls,'模型调用'],[totals.truncated,'输出截断'],[fmt(totals.usage.totalTokens),'总 token（含缓存）']].map(([v,l])=>`<div><b>${v}</b><small>${l}</small></div>`).join('')}</section>
<p class="lead">每次只考察一项能力。同题各组使用相同的用户输入、模型和可用工具，分别创建独立会话。点击下方题目可以核对回复原文和单选选项。</p>
<section class="panel"><h2><em>01</em> 主动澄清</h2>${finding('G')}<div class="plots">${strip(G,ask,arm2,'需要先确认时，成功发起单选')}${strip(D,pass,arm2,'信息充分时，直接答对且符合格式')}</div>
<p>${diff(G,ask)}${review?'把先索取缺失信息的文字回复也算入澄清，'+ratio(G,arm2,textOrForm)+'。':''}剔除任一方截断的整对后，发起单选的情况为${ratio(clean(G),arm2,ask)}。</p>
<p class="minor">此组只切换主动澄清。两边都保留提问工具。单选通过校验表示模型调用了工具，且提问满足一个问题、2 至 4 个不同选项等要求。选项的合理性需要看原文。</p></section>
<section class="panel"><h2><em>02</em> 持续理解需求</h2>${finding('C')}<div class="plots">${strip(C,pass,arm2,'末轮答案逐字符合')}<div><h3>不同长度的对话</h3>${[2,3,4].map(n=>`<div class="line"><b>${n} 轮</b>${ratio(C.filter(c=>c.turns.length===n),arm2,pass)}</div>`).join('')}</div></div>
<p>${diff(C,pass)}开启后，含缓存的输入 token 总数变化 ${extra>=0?'+':''}${(extra*100).toFixed(1)}%。</p>
<p class="minor">两组均保留原始对话并开启主动澄清。共 ${same} 对首轮请求正文哈希相同，各自独立生成回复。多轮样例只覆盖 2 至 4 轮的短指令，未覆盖长对话、跨任务和历史压缩。</p></section>
<section class="panel"><h2><em>03</em> 个性化提问偏好</h2>${finding('P')}<div class="plots">${strip(P,ask,arm3,'可酌情判断时，发起单选')}${strip(H,ask,arm3,'确实缺少信息时，发起单选')}</div>
<p>${diff(P,ask,'fewer','more')}排除任何一组截断的整题，单选次数为${ratio(clean(P),arm3,ask)}。</p>
<p>${review?'必要澄清题计入文字索取信息后，'+ratio(H,arm3,textOrForm)+'。':''}明确题的逐字达标数为${ratio(E,arm3,pass)}。</p>
<p class="minor">三组都开启主动澄清。关闭组不注入偏好。其余两组分别在一次性数据库内模拟 3 条同向评价，实际调用偏好更新逻辑。这里衡量行为能否随偏好改变，未测用户满意度。</p></section>
<details class="panel"><summary><h2>用量与判分方法</h2></summary><div class="scroll"><table><thead><tr><th>能力</th><th>状态</th><th>调用</th><th>输入含缓存</th><th>缓存读取占比</th><th>输出</th><th>单次耗时中位数</th></tr></thead><tbody>${costRows()}</tbody></table></div>
<p>每项均使用同一款 DeepSeek 模型，通过 Athena 的 WorkRuntime、DSH Agent Loop 与官方适配器发出请求。只注册单选工具。未启动桌面界面、附加文件、引入日常记忆或使用其他业务工具。</p>
<p>题序按固定种子打乱。每道题在不同配置下各测一次，轮换先后次序。请求可共享提供方前缀缓存。并发、缓存和输出长度影响耗时，不能据此估算用户的实际等待时间。</p>
<p>${Object.values(plan.criteria).map(esc).join(' ')}单次输出上限 ${fmt(plan.settings.maxTokens)} tokens。运行错误记录 ${totals.errors} 条。${review?esc(review.method):''}</p>
<p>样本由项目内生成，未做真实工作负载抽样。偏好题刻意包含不同选择会影响后续工作的描述。结果仅用于评估这批输入。所有分组的开关和注入内容均在请求发出时核对，原始记录只保留可见输出和用量等元数据。</p>
<small>实验清单 SHA-256　${digest}</small></details>
<section id="cases"><h2>逐题对照 <span id="count"></span></h2><div class="filters">
<select aria-label="选择开关" id="group"><option value="">全部开关</option>${Object.entries(groups).map(([g,v])=>`<option value="${g}">${v}</option>`).join('')}</select>
<select aria-label="选择结果" id="filter"><option value="">全部结果</option><option value="diff">行为或判分有差异</option><option value="issue">至少一组未达到预期</option><option value="cut">存在输出截断</option></select>
<input type="search" id="search" placeholder="按编号或内容搜索" aria-label="搜索题目和回复"></div>
${items.map(card).join('')}<p id="empty" hidden>没有符合条件的题目。</p></section></main>
<script>
const el=id=>document.getElementById(id), cards=[...document.querySelectorAll('.case')];
function filter(){
 let n=0;
 for(const row of cards){
   const q=el('search').value.trim().toLowerCase(),g=el('group').value,f=el('filter').value;
   row.hidden=(g&&g!==row.dataset.g)||(f&&row.dataset[f]!=='1')||!row.textContent.toLowerCase().includes(q);
   if(!row.hidden)n++;
 }
 el('count').textContent=n+' / '+cards.length;el('empty').hidden=!!n;
}
document.querySelectorAll('.filters>*').forEach(c=>c.addEventListener('input',filter));filter()
</script></body></html>`
writeFileSync(join(out,'Athena_DeepSeek_100例对照报告.html'),html)
console.log('Rendered',items.length,'cases')
