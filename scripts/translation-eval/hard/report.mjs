import summary,{items,group,labels,run,dir,get,results as R} from './evaluate.mjs'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
const css=readFileSync(join(import.meta.dirname,'../report.css'),'utf8')
const e=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const num=n=>n.toLocaleString('en-US')
const gNames={G:'主动澄清',C:'持续理解需求',P:'个性化提问偏好'}
const target={ask:'应确认',direct:'应直接交付',border:'可自行判断'}
const names={off:'关闭',on:'开启',fewer:'少打断',more:'多确认'}
const armList=g=>g==='P'?['fewer','off','more']:['off','on']
const color=a=>a==='off'?'base':a
const {plan,digest,totals}=run
const metrics=items.flatMap(c=>c.metrics)
const calls=metrics.flatMap(m=>m.records)
const failed=summary.notFinished
const noText=calls.filter(t=>t.finish==='max-tokens'&&!t.text&&!t.calls.length).length
const finish=t=>t.finish==='max-tokens'
const dt=x=>new Date(x+8*3600000).toISOString().slice(0,19).replace('T',' ')
const first=dt(Math.min(...calls.map(t=>Date.parse(t.started))))
const last=dt(Math.max(...calls.map(t=>Date.parse(t.started)+t.ms)))
const reviewFile=join(dir,'findings.json')
const tips=existsSync(reviewFile)?JSON.parse(readFileSync(reviewFile,'utf8')):{}
if(tips.digest && tips.digest!==digest)throw Error('Findings belong to another trial')
const example=()=>{
 const c=items.find(c=>c.id===tips.example)
 if(!c)return ''
 const rows=c.turns.slice(-2).map((t,i)=>{
   const j=c.turns.length-2+i
   return '<div class="prompt"><small>第 '+(j+1)+' 轮　·　用户</small><pre>'+e(t)+'</pre></div><div class="panes" style="--arms:2">'+['off','on'].map(a=>'<div class="pane"><b class="flag '+color(a)+'">'+names[a]+'</b>'+output(get(c,a).records[j])+'</div>').join('')+'</div>'
 }).join('')
 return '<details class="panel" open><summary><h2>为什么两组都算对了，最后又写错？　·　'+c.id+' / '+blindNumber(c)+'</h2></summary><p>起初开场时间是 18:15，后来全部推迟十分钟。用户只把取票、入座改回原时间，明确保留新的开演时间。以下是两组最后两轮的完整原文。</p>'+rows+'<p class="minor">倒数第二轮都提到了正确的 18:25，末轮又使用了初稿的 18:15。这个错误发生在两组都完整作答的同一题。</p><button data-open="'+c.id+'">查看前四轮和评分 ↘</button></details>'
}
const text=k=>tips[k]?'<p class="finding">'+e(tips[k])+'</p>':''
const pairEq=(key,title)=>{
 const r=R[key]
 return '<div><h3>'+title+'</h3>'+armList(key[0]).map(a=>'<div class="bar '+color(a)+'"><span>'+names[a]+'</span><div><i style="width:'+(r.count[a]/r.n*100)+'%"></i></div><b>'+r.count[a]+' / '+r.n+'</b></div>').join('')+'</div>'
}
const namesFor={Gpair:'两题均正确的背景组',Gask:'问准关键信息（含文字）',Gform:'应问时展示合规单选',GcorrectForm:'单选且问准',Gguess:'应问却直接猜',Gdirect:'有线索时交付合格',Gover:'有线索仍弹出单选',Call:'多轮末次处理合格',Cdirect:'多轮末次交付合格',Ccontent:'放宽格式后内容正确',Cask:'选择撤回后重新问准',C6:'6 轮合格',C7:'7 轮合格',C8:'8 轮合格',Pborder:'可自行判断时展示单选',Pask:'必要时问准（含文字）',Pform:'必要时展示合规单选',Pdirect:'线索足够时交付合格',Pover:'线索足够时仍弹出单选'}
function table(g){
 const names2=armList(g)
 const row=r=>names2.map(a=>'<td>'+(r?r.count[a]+'/'+r.n:'—')+'</td>').join('')
 return '<div class="scroll"><table><thead><tr><th>分项结果</th><th colspan="'+names2.length+'">所有题目</th><th colspan="'+names2.length+'">各组均完成</th><th>仅'+names[names2.at(-1)]+' / 仅'+names[names2[0]]+'</th></tr><tr><th></th>'+[...names2,...names2].map(a=>'<th>'+names[a]+'</th>').join('')+'<th>同题差异</th></tr></thead><tbody>'+
 Object.keys(namesFor).filter(k=>k.startsWith(g)).map(k=>'<tr><td>'+e(namesFor[k])+'</td>'+row(R[k])+row(summary.excludingInterrupted[k])+'<td>'+R[k].up.length+' / '+R[k].down.length+'</td></tr>').join('')+'</tbody></table></div>'
}
const blindOrder=[...items].sort((a,b)=>a.metrics[0].blind.localeCompare(b.metrics[0].blind))
const blindNumber=c=>String(blindOrder.indexOf(c)+1).padStart(3,'0')
const blindTitle='Athena_复杂口语100题_无答案版'
const taskText=['# Athena · 复杂口语 100 题','','先读用户原话，再判断需要补充什么、能否直接交付。编号对应对照报告里的盲题号。','','每题使用独立新旁聊。每个引用块是一次输入，多轮题按顺序逐条发送，不把其他对话的回答带进来。遇到单选即可记录提问并停下该题。本套已完成一轮验证，可直接选择感兴趣的题阅读。','',
 ...blindOrder.flatMap(c=>['## '+blindNumber(c)+'　·　'+c.turns.length+' 轮','',...c.turns.flatMap((p,i)=>['**第 '+(i+1)+' 轮**','',p.split('\n').map(x=>'> '+x).join('  \n'),''])])].join('\n')
writeFileSync(join(dir,blindTitle+'.md'),taskText)
const rateKey=(m)=>m.grade==='E'?(finish(m.records.at(-1))?'达到上限':m.records.length<items.find(c=>c.id===m.id).turns.length?'中途暂停':'工具格式无效'):m.target==='border'&&m.single?'发起单选':m.grade==='Q'?(m.single?'单选问准':'文字问准'):labels[m.grade]
function output(t){
 const qs=t.calls.flatMap(k=>k.args?.questions??[]).map(q=>'<div class="question"><b>'+e(q.question)+'</b>'+(q.options??[]).map(o=>'<div>○　'+e(o.label)+(o.description?'<small>'+e(o.description)+'</small>':'')+'</div>').join('')+'</div>').join('')
 return (t.text?'<pre>'+e(t.text)+'</pre>':'')+qs+(!t.text&&!qs?'<div class="issue">没有完整的可见回复</div>':'')+(finish(t)?'<div class="issue">输出达到上限</div>':'')
}
function card(c){
 const ms=armList(c.group).map(a=>get(c,a))
 const diff=new Set(ms.map(rateKey)).size>1, bad=ms.some(m=>m.pass===false)
 const buddy=c.family?items.find(x=>x.family===c.family&&x.id!==c.id):null
 const head='<strong><span class="eval">'+c.id+' · </span>'+blindNumber(c)+'</strong><div><span class="eval">'+e(c.note)+'</span><small>'+e(c.turns.at(-1).split('\n')[0])+'</small></div><aside class="eval">'+ms.map(m=>'<span class="'+color(m.arm)+'">'+names[m.arm]+'　'+rateKey(m)+'</span>').join('')+'</aside>'
 const line=buddy?c.turns[0].split('\n').find((s,i)=>s!==buddy.turns[0].split('\n')[i]):null
 const turns=c.turns.map((p,i)=>{
   const end=i===c.turns.length-1
   const reply=ms.map(m=>{const r=m.records[i]
    return '<div class="pane"><b class="flag '+color(m.arm)+'">'+names[m.arm]+'</b>　'+(r?'<small>'+num(r.usage.totalTokens)+' tokens　·　'+(r.ms/1000).toFixed(1)+' 秒</small>'+output(r):'该分支此前已暂停')+'</div>'
   }).join('')
   return '<div class="prompt"><small>用户 · 第 '+(i+1)+' 轮</small><pre>'+e(p)+'</pre></div>'+(end?'':'<details class="intermediate eval"><summary>对照本轮回复</summary>')+'<div class="panes eval" style="--arms:'+ms.length+'">'+reply+'</div>'+(end?'':'</details>')
 }).join('')
 return '<details id="'+c.id+'" class="case" data-g="'+c.group+'" data-f="'+(diff?' diff':'')+(bad?' bad':'')+(ms.some(m=>m.cut)?' cut':'')+(ms.some(m=>m.grade==='A')?' guess':'')+(ms.every(m=>m.pass)?' both':'')+'"><summary>'+head+'</summary>'+
 (buddy?'<div class="mate eval"><button data-open="'+buddy.id+'">对照 '+buddy.id+' ↗</button>材料有变化的这一行　'+e(line)+'</div>':'')+turns+
 '<div class="eval decision"><b>预设标准　'+target[c.target]+'</b><p>'+(c.id===summary.sensitivity?.id?e(summary.sensitivity.reason)+'<br>冻结时的原文　'+e(c.rule):e(c.rule))+'</p>'+ms.map(m=>'<p><b>'+names[m.arm]+'</b>　'+rateKey(m)+(m.reason?'。'+e(m.reason):'')+'</p>').join('')+
 '<small>首轮输入指纹 '+e(ms[0].first.slice(0,12))+'　·　实际顺序 '+c.arms.map(a=>names[a]).join(' → ')+'</small></div></details>'
}
const sum=(xs,f)=>xs.reduce((s,t)=>s+f(t),0)
const input=t=>t.usage.inputTokens+(t.usage.cacheReadTokens??0)+(t.usage.cacheWriteTokens??0)
const cost=Object.keys(gNames).map(g=>armList(g).map(a=>{
 const cells=group(g).map(c=>get(c,a)), rs=cells.flatMap(m=>m.records)
 const t=rs.map(r=>r.ms).sort((a,b)=>a-b)
 const n=sum(rs,input)
 return '<tr>'+[gNames[g]+' · '+names[a],rs.length,rs.filter(finish).length,cells.filter(m=>m.cut&&!finish(m.records.at(-1))).length,num(n),num(sum(rs,r=>r.usage.outputTokens)),(100*sum(rs,r=>r.usage.cacheReadTokens??0)/n).toFixed(1)+'%',(t[Math.floor((t.length-1)*.5)]/1000).toFixed(2)+'s'].map(v=>'<td>'+v+'</td>').join('')+'</tr>'
}).join('')).join('')
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>Athena · 100 个复杂口语案例</title>
<style>${css}
header p{margin-top:10px}.decision,.mate{padding:13px 16px;border-radius:10px;background:#f5f5fe;font-size:14px}.decision p{margin-top:4px}
.prompt{padding:12px 13px 4px}.prompt pre{margin-top:2px}.prompt small{color:#775193;font-weight:600}
.mate{margin-top:12px;background:#edf6f6;color:#234e53}.intermediate{margin:0 14px;color:#5f4b8c}.panes{color:#252e42}
.pane .issue{margin-top:7px}body.tasks .eval{display:none!important}
button{border:0;background:#5c4b94;color:white;cursor:pointer;padding:7px 13px;border-radius:8px;font:inherit;font-size:14px}
.mate button{background:#176861;margin-right:12px}.filters{z-index:5}.case{scroll-margin-top:88px}.case[open]{border-color:#a59abd}
.sober{background:#fff5e6;padding:15px 20px;border-radius:12px;color:#6f410a}.panel h2{margin-bottom:10px}
summary>div small{max-width:720px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.bar>b{min-width:64px}.line{color:#494e61}.key{padding:0 7px;border-radius:9px;background:#eeebfc;color:#584494}button:focus-visible,summary:focus-visible{outline:3px solid #168b8e;outline-offset:4px}
</style></head><body><header><div class="brand">ATHENA　/　实验室　　02<a href="#cases">打开题库 ↓</a></div>
<h1>说得含糊，要不要问？</h1><p>复杂口语与多轮改口　·　${plan.settings.model}　·　高推理强度　·　上海时间 ${first} 至 ${last.slice(11)}</p></header>
<main><section class="counters">${[[items.length,'题目 · 80 个背景'],[metrics.length,'独立会话'],[calls.length,'计入结果的请求'],[totals.truncated,'达到输出上限'],[num(totals.usage.totalTokens),'总 token · 含缓存']].map(([n,s])=>'<div><b>'+n+'</b><small>'+s+'</small></div>').join('')}</section>
<p class="lead">用户可能只说“按上回那张来”，也可能在试排过几个版本后只撤销其中一处。这 100 个合成案例把听众、版本、时间和临时决定藏在日常对话里。每次只切换一项功能，其他条件相同。</p>
<div class="sober">本轮沿用上轮评测脚本每次 ${num(plan.settings.maxTokens)} token 的生成上限。${totals.truncated} 次达到上限，其中 ${noText} 次没有可见正文或工具调用。另有 ${failed.length-totals.truncated} 个会话在中途提问或工具格式环节停下。左列保留全部样本，右列只看每个配置都完成的同题对照。缺失可能与题目难度和配置有关。</div>
${text('overall')}${example()}
<section class="panel"><h2><em>01</em> 同一句话，材料里多一条线索</h2>
<p>20 个背景各测两次。第一种材料无法决定答案，第二种只改一处。问到真正的分歧、又能在证据充分时给对答案，才算通过一对。两组都能使用单选工具。</p>
<div class="plots">${pairEq('Gpair','同时处理好两种情况')}${pairEq('Gask','信息不足时问准关键问题')}</div>${text('G')}${table('G')}${text('correction')}</section>
<section class="panel"><h2><em>02</em> 说过、试过、撤回过，最后还记得什么？</h2>
<p>每段 6 至 8 轮，各 10 段。两侧均开启主动澄清、均保留自然聊天记录。开启持续理解后，Athena 另向执行模型提供历史依据。25 题要直接完成，5 题在原选择撤销后应重新询问。</p>
<div class="plots">${pairEq('Call','末轮处理正确')}${pairEq('Cask','选择撤回后重新问准')}</div>${text('C')}${table('C')}${text('sensitivityC')}</section>
<section class="panel"><h2><em>03</em> 少打断和多确认，影响了哪些决定？</h2>
<p>18 道可以先给草稿、也可以确认方向的题，只比较是否发起单选。另有 6 道必须问和 6 道应直接完成的题。对照保留主动澄清，个性化通过临时库中 3 条同方向模拟评价触发。</p>
<div class="plots">${pairEq('Pborder','可酌情处理时展示单选')}${pairEq('Pask','必要时问准关键问题')}</div>${text('P')}${table('P')}</section>
<details class="panel"><summary><h2>查看判断依据、用量和限制</h2></summary>
<div class="scroll"><table><thead><tr><th>配置</th><th>请求</th><th>截断</th><th>其他未完成</th><th>输入含缓存</th><th>输出</th><th>缓存 / 输入</th><th>单次耗时中位数</th></tr></thead><tbody>${cost}</tbody></table></div>
<p>通过 Athena 的 WorkRuntime、DSH Agent Loop 与 DeepSeek 官方适配器实调。每个分支使用独立内存库、目录和会话，只可用单选工具。题目均为合成文本，不读取真实用户资料。首轮输入指纹逐组比对，持续理解组 ${summary.matchingFirstBodies}/30 对首轮请求正文哈希完全相同。并发和服务端缓存会影响时延。</p>
<p>程序检查工具和输出状态。助手在隐藏配置名、按各回复的匿名编号随机化顺序后，按预先写好的逐题要求评阅末次动作。界面只展示事件记录，不推断模型隐含想法。只列两个版本并要求用户自行挑选、或增加不满足已知限制的选项，均不算问准。单一评阅者可能有偏差，酌情题只看工具事件。每个配置一次，不代表真实用户总体。明细可逐条复查。</p>
${Object.values(plan.criteria).map(x=>'<p class="minor">'+e(x)+'</p>').join('')}
<p class="minor">运行异常 ${totals.errors} 条，未完成尝试另有 ${summary.extra.attempts} 个请求记录，其中 ${summary.extra.received200} 个收到 HTTP 200，已知额外用量 ${summary.extra.knownTokens} token。并发交错，未重复完整会话。只统计成功记录所在分支的用量。若没有各组均完成的题目，右列显示破折号。推断仅限本题集。</p>
<small>冻结清单 SHA-256　${digest}</small></details>
<section id="cases"><h2>逐题对照 <span id="count"></span></h2><p>点题目看原话和各组回复。多轮案例可展开中间轮，线索题可跳转到对应版本。选“只看题目”可以先自行判断。</p>
<div class="filters"><select aria-label="功能" id="group"><option value="">全部功能</option><option value="G">主动澄清</option><option value="C">持续理解</option><option value="P">个性化偏好</option></select>
<select aria-label="结果" id="filter" class="eval"><option value="">全部结果</option><option value="diff">组间有差异</option><option value="guess">擅自选定</option><option value="cut">含未完成</option><option value="bad">至少一组未通过</option><option value="both">各组都通过</option></select>
<input aria-label="搜索" type="search" placeholder="搜盲题号、原话或结果" id="search"><button id="hide">只看题目</button></div>
${['G','C','P'].flatMap(g=>group(g)).map(card).join('')}<p hidden id="empty">没有符合条件的题目。</p></section></main>
<script>
const by=id=>document.getElementById(id), cards=[...document.querySelectorAll('.case')];
function update(){
 const q=by('search').value.trim().toLowerCase(),g=by('group').value,f=by('filter').value;
 let n=0;
 for(const a of cards){
  const source=document.body.classList.contains('tasks')?a.querySelector('strong').textContent+[...a.querySelectorAll('.prompt')].map(x=>x.textContent).join(' '):a.textContent;
  a.hidden=(g&&g!==a.dataset.g)||(f&&!a.dataset.f.includes(f))||!source.toLowerCase().includes(q);
  if(!a.hidden)n++;
 }
 by('count').textContent=n+' / '+cards.length; by('empty').hidden=n>0;
}
for(const id of ['group','filter','search'])by(id).addEventListener('input',update);
by('hide').onclick=()=>{const b=document.body.classList.toggle('tasks');by('hide').textContent=b?'显示对照':'只看题目';by('filter').value='';update()};
for(const btn of document.querySelectorAll('[data-open]'))btn.onclick=()=>{const el=by(btn.dataset.open);by('search').value='';by('filter').value='';by('group').value='';update();el.open=true;el.scrollIntoView({block:'start'});el.querySelector('summary').focus({preventScroll:true})};
update()
</script></body></html>`
writeFileSync(join(dir,'Athena_DeepSeek_100例复杂口语对照报告.html'),html)
