import {checkSources,turnSources} from './sqlSources.js'

export function ancestry(chat){
 const rounds=[]
 let i=chat.parent
 while(Number.isInteger(i)&&i>=0&&i<chat.turns.length){
  const t=chat.turns[i]
  rounds.unshift(t)
  if(!(t.parent<i))break
  i=t.parent
 }
 return rounds
}
export function revisionContext(chat,sql){
 if(!sql.trim())return {}
 return {当前SQL:sql,前序需求:ancestry(chat).filter(x=>!x.manual).slice(-6).map(x=>x.request)}
}
// The Mac host writes sorted JSON keys. Key order must not turn an
// unchanged workspace into a separate draft after restarting the app.
function sameWorkspace(a,b){
 if(a===b)return true
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
 const keys=Object.keys(a)
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&sameWorkspace(a[k],b[k]))
}
function changedDraft(c,t){
 return c.sql!==t?.sql||c.dialect!==t?.dialect||!sameWorkspace(c.workspace,t?.workspace)
}
export function conversations({$,esc,flush,save,search,archive,reset,running,send,toast,workspace}){
 const studio=$('#studio'),sql=$('#sql'),request=$('#request'),dialect=$('#dialect')
 let all=[],active=fresh(),preview,round,skipped=0
 const markView=()=>{
  const history=studio.dataset.view==='history'
  for(const [id,on] of [['#writeSQL',!history],['#showChats',history]]){
   const el=$(id);if(!el)continue
   el.classList.toggle('on',on)
   if(on)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current')
  }
 }
 const setView=view=>{studio.dataset.view=view;markView()}
 const showWrite=()=>{setView('write');if(!running())search();request.focus()}
 const date=t=>new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
 const initial=request.placeholder
 function fresh(){return {id:crypto.randomUUID(),time:Date.now(),turns:[],parent:-1,request:'',sql:'',dialect:'Vertica'}}
 const base=()=>active.turns[active.parent]
 const title=c=>c.turns.find(t=>!t.manual)?.request||c.request||c.attempts?.[0]?.request||c.turns[0]?.request||c.sql||'新会话'
 function badge(){
  const n=active.parent+1
  $('#roundInfo').textContent=n?'基于第 '+n+' 版 · '+(active.turns[n-1]?.request||''):''
  $('#roundInfo').hidden=!n
  $('#requestLabel').textContent=sql.value.trim()?'修改要求':'查询需求'
  request.placeholder=sql.value.trim()?'例如，保留原有口径，改为按学院分组，再增加占比。':initial
  if(!running())$('#generate span').textContent=sql.value.trim()?'继续修改':'生成 SQL'
  $('#chatHistory').textContent='历史会话'+(all.length?' · '+all.length:'')
 }
 function use(c){
  active=c;request.value=c.request;sql.value=c.sql;request.scrollTop=sql.scrollTop=0;dialect.value=c.dialect||'Vertica'
  reset(structuredClone(c.workspace));badge();search()
 }
 function load(data){
  all=[...data.sessions,...data.legacy].sort((a,b)=>b.time-a.time);skipped=data.skipped
  const last=all.find(c=>!c.legacy)
  if(last)use(last)
  else badge()
 }
 function snapshot(revision){
  if(!all.includes(active))all.unshift(active)
  Object.assign(active,{request:request.value,sql:sql.value,dialect:dialect.value,revision,time:Date.now()})
  if(workspace)active.workspace=workspace()
  badge()
  return active
 }
 function entry(question,model,state){
  const item={request:question,dialect:dialect.value,model,time:Date.now(),parent:active.parent}
  if(state!==undefined)item.workspace=structuredClone(state)
  return item
 }
 function append(text,question,model,manual=false,sources,state=workspace?.()){
  const turn={...entry(question,model,state),sql:text,manual}
  if(sources?.length)turn.sources=[...sources]
  active.turns.push(turn)
  active.parent=active.turns.length-1
 }
 function completed(text,model,question=request.value,sources,state=workspace?.(),allowed){
  if(!sql.value.trim())active.parent=-1
  else if(sql.value!==base()?.sql)append(sql.value,'手动编辑的 SQL','',true,undefined,state)
  append(text,question,model,false,sources,state)
  if(allowed)base().allowedSources=[...allowed]
  sql.value=text;request.value='';badge();search()
 }
 // Unfinished requests are searchable but never enter the SQL revision chain.
 function attempt(question,model,status,state=workspace?.()){
  const item={...entry(question,model,state),status}
  if(sql.value!==(base()?.sql||''))item.inputSQL=sql.value
  active.attempts??=[]
  active.attempts.push(item)
 }
 const query=()=>$('#chatQuery').value.trim().toLowerCase()
 const includes=(text,q)=>!!text&&text.toLowerCase().includes(q)
 const matches=(t,q)=>includes(t.request,q)||includes(t.sql,q)
 function marked(text,q){
  const i=q?text.toLowerCase().indexOf(q):-1
  if(i<0)return esc(text)
  return esc(text.slice(0,i))+'<mark>'+esc(text.slice(i,i+q.length))+'</mark>'+esc(text.slice(i+q.length))
 }
 function draw(){
  const q=query(),hit=t=>matches(t,q)
  const rows=all.map((c,index)=>({c,index}))
   .filter(({c})=>!q||hit(c)||c.turns.some(hit)||c.attempts?.some(hit))
   .sort((a,b)=>b.c.time-a.c.time)
  if(!rows.some(({c})=>c===preview))preview=rows[0]?.c
  $('#chatRows').innerHTML=rows.map(({c,index})=>{
   const summary=c.legacy?'旧版草稿':c.turns.length?c.turns.length+' 版':c.attempts?.length?'未完成':'草稿'
   return '<button class="card '+(c===preview?'current':'')+'" data-session="'+index+'"><span>'+marked(title(c).slice(0,80),q)+'</span><small>'+summary+' · '+date(c.time)+'</small></button>'
  }).join('')||'<p>暂无匹配会话</p>'
  $('#chatCount').textContent=rows.length+' 条'+(skipped?' · '+skipped+' 份文件未能读取':'')
  round=null;detail()
 }
 function versionsOf(c){
  const versions=c.turns.map((t,index)=>({...t,index,label:'第 '+(index+1)+' 版'+(t.manual?' · 手改':'')}))
  for(const [i,t] of (c.attempts||[]).entries()){
   versions.push({...t,index:-2-i,label:t.status,attempt:true})
  }
  // A saved draft may still contain the exact request from the last round.
  // Show that round once while leaving the draft itself intact.
  const current=c.turns[c.parent],last=versions.at(-1)
  let selected=c.parent
  if(!current||changedDraft(c,current)||(c.request&&c.request!==current.request)){
   if(last?.attempt&&last.parent===c.parent&&last.request===c.request&&last.dialect===c.dialect&&
      (last.inputSQL??current?.sql??'')===c.sql&&sameWorkspace(c.workspace,last.workspace))selected=last.index
   else{
    selected=-1
    versions.push({...c,index:-1,label:c.legacy?'旧版草稿':'当前草稿'})
   }
  }
  return {versions:versions.sort((a,b)=>a.time-b.time),selected}
 }
 function detail(){
  const c=preview,q=query(),target=$('#chatDetail')
  if(!c){
   target._version=null
   target.innerHTML=q?'<p>尝试搜索其他提示词或 SQL。</p>':'<p>输入需求后，会话会自动保存在本机。</p>'
   return
  }
  const {versions,selected}=versionsOf(c)
  if(q&&round===null){
   const recent=[...versions].reverse()
   round=(recent.find(v=>!v.manual&&includes(v.request,q))||recent.find(v=>matches(v,q)))?.index
  }
  const t=versions.find(x=>x.index===(round??selected))||versions.at(-1)
  round=t.index;target._version=t
  const meta=[t.dialect,t.model,date(t.time),t.parent>=0?'基于第 '+(t.parent+1)+' 版':''].filter(Boolean).join(' · ')
  const tabs=versions.map(v=>{
   const selected=v===t,hit=q&&matches(v,q)
   return '<button data-turn="'+v.index+'" class="'+(selected?'activeTurn':'')+(hit?' hitTurn':'')+'" aria-pressed="'+selected+'" title="'+esc((v.request||'').slice(0,120))+'">'+esc(v.label)+'</button>'
  }).join('')
  const hasSQL=!!t.sql?.trim(),hasPrompt=!t.manual&&!!t.request
  const prompt=hasPrompt?'<div class="turnHead"><strong>'+(round===-1?'草稿提示词':'我的提示词')+'</strong>'+
   (hasSQL?'<button id="expandPrompt" aria-controls="promptText" aria-expanded="false">展开</button>':'')+
   '<button id="copyPrompt">复制提示词</button><button id="reusePrompt" title="在新会话中还原本轮提示词和输入 SQL">复用提示词</button></div>'+
   '<p id="promptText" tabindex="0">'+marked(t.request,q)+'</p>':''
  const label=t.manual?t.request||'手动编辑的 SQL':round===-1?'SQL 草稿':'生成的 SQL'
  const mismatch=hasSQL&&round>=0&&checkSources(t.sql,turnSources(t),t.allowedSources).length>0
  const warning=mismatch?'<small class="turnWarning" title="从此版继续可定位表名差异">来源表待核对</small>':''
  const result=hasSQL?'<div class="turnHead"><strong>'+marked(label,q)+'</strong>'+warning+'</div><pre tabindex="0">'+marked(t.sql,q)+'</pre>':''
  const actions=t.attempt?'':'<footer><button id="archiveTurn" '+(hasSQL?'':'disabled')+'>归档此版</button><button id="continueTurn" class="primary">'+(round>=0?'从此版继续':'打开草稿')+'</button></footer>'
  target.innerHTML='<h4>'+esc(title(c).slice(0,90))+'</h4><div id="turns">'+tabs+'</div><small>'+esc(meta)+'</small>'+prompt+result+actions
  setRunning(running())
  target.querySelector('.activeTurn')?.scrollIntoView({block:'nearest',inline:'nearest'})
  target.querySelector('mark')?.scrollIntoView({block:'nearest',inline:'nearest'})
 }
 function setRunning(on){
  const next=$('#continueTurn'),reuse=$('#reusePrompt'),arch=$('#archiveTurn')
  if(next){
   next.disabled=on
   next.textContent=on?'生成中，暂不可切换':round>=0?'从此版继续':'打开草稿'
  }
  if(reuse)reuse.disabled=on
  if(arch)arch.disabled=on||!$('#chatDetail')._version?.sql?.trim()
 }
 $('#chatQuery').oninput=draw
 $('#chatRows').onclick=e=>{
  const b=e.target.closest('[data-session]');if(!b)return
  preview=all[Number(b.dataset.session)];draw()
 }
 $('#chatDetail').onclick=e=>{
  const b=e.target.closest('button');if(!b)return
  if(b.dataset.turn!=null){round=Number(b.dataset.turn);detail();return}
  const c=preview,t=$('#chatDetail')._version
  if(!t)return
  if(b.id==='expandPrompt'){
   const expand=b.getAttribute('aria-expanded')!=='true'
   b.setAttribute('aria-expanded',String(expand));b.textContent=expand?'收起':'展开'
   return
  }
  if(b.id==='copyPrompt'){
   send('copy',{text:t.request});toast('已复制提示词')
   return
  }
  if(running())return
  if(b.id==='archiveTurn'){
   if(t.sql?.trim())archive(t.sql)
   return
  }
  if(b.id==='reusePrompt'){
   // Restore the original inputs, never the answer to this request.
   const parent=t.parent??-1
   const sql=round===-1?t.sql:(t.inputSQL??c.turns[parent]?.sql??'')
   setView('write')
   use({...fresh(),turns:c.turns.slice(0,parent+1),parent,sql,request:t.request,dialect:t.dialect,workspace:t.workspace})
   save();request.focus()
   $('#answer').textContent='已在新会话还原提示词'+(t.workspace?'和本轮设置':'')+'，可编辑后再生成。'
   return
  }
  if(b.id!=='continueTurn')return
  setView('write')
  if(c.legacy){
   use({...fresh(),sql:t.sql,request:t.request,dialect:t.dialect,workspace:t.workspace})
   if(t.sql)append(t.sql,'旧版草稿','',true)
   save()
  }else if(round>=0){
   const fork=c.request||changedDraft(c,c.turns[c.parent])
   const next=fork?{...fresh(),turns:c.turns.slice(0,round+1)}:c
   Object.assign(next,{parent:round,sql:t.sql,request:'',dialect:t.dialect,workspace:t.workspace})
   use(next);save()
   if(fork)$('#answer').textContent='已另开会话，原会话中的草稿仍保留。'
  }else use(c)
  request.focus()
 }
 $('#chatHistory').onclick=async()=>{
  setView('history')
  // Previously rendered actions must not be usable until the draft is safe.
  const view=$('#chatView')
  view.inert=true
  const saved=await flush()
  view.inert=false
  if(!saved||running()){setView('write');return}
  if(studio.dataset.view!=='history')return
  $('#chatQuery').value='';preview=all.includes(active)?active:null;round=null;draw();$('#chatQuery').focus()
 }
 $('#writeTab').onclick=()=>showWrite()
 $('#newChat').onclick=async()=>{
  const previous=active
  if(running()||!await flush()||running()||previous!==active)return
  setView('write');use(fresh());request.focus()
 }
 function start(text,label){
  use({...fresh(),sql:text})
  if(text){append(text,label||'已归档 SQL','',true);badge();save()}
 }
 return {load,snapshot,base,attempt,completed,badge,start,setRunning,
  context:()=>revisionContext(active,sql.value),prior:()=>ancestry(active).filter(t=>!t.manual).map(t=>t.request).slice(-6)}
}
