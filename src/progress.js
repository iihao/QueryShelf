import {analyze} from './catalog.js'
import {tokens} from './process.js'

export function describeSQL(text){
 const facts=[]
 const analysis=analyze(text),refs=analysis.refs
 if(analysis.datasets.length>1){
  const writes=new Set(analysis.datasets.flatMap(d=>d.writes.map(x=>x.toLowerCase()))).size
  const reads=new Set(analysis.datasets.flatMap(d=>d.reads.map(x=>x.toLowerCase()))).size
  facts.push(['数据集',analysis.datasets.length+' 条语句 · 写入 '+writes+' 张表 · 读取 '+reads+' 张表'])
 }
 for(const [flag,title] of [[false,'读取表'],[true,'写入表']]){
  const names=[...new Set(refs.filter(r=>r.write===flag).map(r=>r.name))]
  if(names.length)facts.push([title,names.slice(0,20).join('、')+(names.length>20?' 等 '+names.length+' 张':'')])
 }
 const t=tokens(text).filter(s=>!/^--|^\/\*|^#/.test(s))
 for(let i=0;i<t.length&&facts.length<10;i++){
  const word=t[i].toLowerCase()
  const name=({where:'筛选条件',having:'聚合筛选',group:'分组字段',order:'排序方式',limit:'行数限制',on:'关联条件'})[word]
  if(typeof name!=='string')continue
  const by=word==='group'||word==='order'
  if(by&&t[i+1]?.toLowerCase()!=='by')continue
  const parts=[]
  let depth=0
  for(let j=i+(by?2:1);j<t.length;j++){
   const v=t[j]
   if(!depth&&/^(where|having|group|order|limit|offset|fetch|qualify|union|intersect|except|left|right|inner|full|cross|join|;|\))$/i.test(v))break
   if(v==='(')depth++
   if(v===')')depth--
   parts.push(v)
  }
  if(parts.length)facts.push([name,parts.join(' ').replace(/ \. /g,'.').replace(/ ,/g,', ')])
 }
 return facts
}
export function progress($){
 const panel=$('#progress'),log=$('#activity'),live=$('#liveSQL'),details=$('#processLog'),steps=[...document.querySelectorAll('#stages span')]
 let start=0,timer,last,level,started=false
 const elapsed=()=>((performance.now()-start)/1000).toFixed(1)+' 秒'
 function tick(){
  $('#elapsed').textContent=elapsed()
  const seconds=Math.floor((performance.now()-last)/1000)
  $('#latency').textContent=seconds>=10?'已等待 '+seconds+' 秒没有新内容，可继续等待或停止。':''
 }
 function line(title,text,evidence){
  const dt=document.createElement('dt'),dd=document.createElement('dd')
  dt.textContent=title
  if(evidence){
   const detail=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre')
   summary.textContent=text
   detail.ontoggle=()=>{if(detail.open)pre.textContent=evidence}
   detail.append(summary,pre);dd.append(detail)
  }else dd.textContent=text
  log.append(dt,dd)
 }
 function phase(n,title,hint){
  level=n;last=performance.now()
  $('#phase').textContent=title;$('#phaseInfo').textContent=hint
  steps.forEach((el,i)=>el.className=i<n?'passed':i===n?'currentStep':'')
  tick()
 }
 function begin(refs,dialect,model){
  start=performance.now();started=true;clearInterval(timer)
  panel.hidden=false;panel.dataset.mode='active';log.replaceChildren();details.open=false
  live.textContent='';live.hidden=true;$('#sql').hidden=false
  line('生成配置',dialect+' · '+model)
  const kind=r=>r.type==='历史 SQL'?'已有数据集':r.type
  const types=[...new Set(refs.map(kind))]
  const summary=types.map(k=>k+' '+refs.filter(x=>kind(x)===k).length+' 项').join(' · ')||'无本地参考'
  line('选中参考',summary)
  for(const r of refs)line(kind(r),r.name+(r.preview?'　'+r.preview:''),r.text)
  $('#processLog summary').textContent='查看参考与进度'
  phase(0,'正在准备请求',summary)
  timer=setInterval(tick,200)
 }
 function network(state){
  if(!started)return
  if(state==='sent'){
   line('发起请求',elapsed());phase(1,'请求已发出，等待响应','等待模型服务返回首个响应。')
  }else if(state==='connected'){
   line('服务响应',elapsed());phase(1,'服务已响应，等待 SQL','已建立连接，尚未收到 SQL 正文。')
  }else if(state==='processing'){
   line('模型处理',elapsed());phase(1,'模型正在处理请求','服务正在返回处理信号，等待 SQL 正文。')
  }
 }
 function preview(text){
  if(!started||!text)return
  if(live.hidden)line('首段 SQL',elapsed())
  const follow=live.hidden||live.scrollHeight-live.scrollTop-live.clientHeight<45
  live.hidden=false;$('#sql').hidden=true
  live.textContent=text
  if(follow)live.scrollTop=live.scrollHeight
  phase(2,'正在生成 SQL',text.split('\n').length+' 行 · '+text.length+' 字符　实时预览，尚未覆盖草稿')
 }
 function end(ok,title,hint){
  clearInterval(timer);started=false
  panel.dataset.mode=ok?'done':'failed'
  live.hidden=true;live.textContent='';$('#sql').hidden=false
  phase(ok?4:level,title,hint);line(title,elapsed())
  $('#latency').textContent=''
  $('#processLog summary').textContent=ok?'查看生成依据与 SQL 结构':'查看请求记录'
 }
 function complete(sql,changed=false){
  let facts=[]
  try{facts=describeSQL(sql)}catch{line('结构解析','未能解析，请核对 SQL 原文。')}
  for(const [title,text] of facts)line(title,text)
  const tables=facts.filter(([t])=>t.endsWith('表')).map(x=>x[1]).join('、')
  const outline=facts.filter(([t])=>!t.endsWith('表')).map(x=>x[0]).filter((v,i,a)=>i===a.indexOf(v)).join('、')
  end(true,changed?'请核对来源表':'SQL 已生成',sql.split('\n').length+' 行'+(tables?' · '+tables:'')+(outline?' · '+outline:''))
  if(changed)panel.dataset.mode='review'
 }
 return {begin,network,preview,complete,end,reset(){if(!started)panel.hidden=true}}
}
