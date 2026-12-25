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
export function conversations({$,esc,flush,save,search,archive,reset,running}){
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
 const title=c=>c.turns.find(t=>!t.manual)?.request||c.request||c.turns[0]?.request||c.sql||'新会话'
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
  active=c;request.value=c.request;sql.value=c.sql;sql.scrollTop=0;dialect.value=c.dialect||'Vertica'
  reset();badge();search()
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
  badge()
  return active
 }
 function append(text,question,model,manual=false){
  active.turns.push({request:question,sql:text,dialect:dialect.value,model,time:Date.now(),parent:active.parent,manual})
  active.parent=active.turns.length-1
 }
 function completed(text,model){
  if(sql.value.trim()&&sql.value!==active.turns[active.parent]?.sql)append(sql.value,'手动编辑的 SQL','',true)
  append(text,request.value,model)
  sql.value=text;request.value='';badge();search()
 }
 function draw(){
  const q=$('#chatQuery').value.trim().toLowerCase()
  const rows=all.filter(c=>[c.request,c.sql,...c.turns.flatMap(t=>[t.request,t.sql])].some(s=>s.toLowerCase().includes(q))).sort((a,b)=>b.time-a.time)
  if(!rows.includes(preview)){preview=rows[0];round=null}
  $('#chatRows').innerHTML=rows.map(c=>'<button class="card '+(c===preview?'current':'')+'" data-session="'+all.indexOf(c)+'"><span>'+esc(title(c).slice(0,80))+'</span><small>'+(c.legacy?'旧版草稿':c.turns.length+' 版')+' · '+date(c.time)+'</small></button>').join('')||'<p>暂无匹配会话</p>'
  $('#chatCount').textContent=rows.length+' 条'+(skipped?' · '+skipped+' 份文件未能读取':'')
  detail()
 }
 function detail(){
  const c=preview,target=$('#chatDetail')
  if(!c){target.innerHTML='<p>输入需求后，会话会自动保存在本机。</p>';return}
  const pending=c.request||c.sql!==c.turns[c.parent]?.sql||!c.turns.length
  const versions=c.turns.map((t,i)=>({...t,index:i}))
  if(pending)versions.push({...c,index:-1})
  if(round===null)round=pending?-1:c.parent
  const t=versions.find(x=>x.index===round)||versions.at(-1)
  round=t.index
  target._version={...t}
  const hasSQL=!!t.sql.trim()
  target.innerHTML='<h4>'+esc(title(c).slice(0,90))+'</h4><div id="turns">'+versions.map(x=>'<button data-turn="'+x.index+'" class="'+(x.index===round?'activeTurn':'')+'" title="'+esc(x.request)+'">'+(x.index<0?(c.legacy?'旧版草稿':'当前草稿'):'第 '+(x.index+1)+' 版'+(x.manual?' · 手改':''))+'</button>').join('')+'</div><small>'+esc([t.dialect,t.model,date(t.time),t.parent>=0?'基于第 '+(t.parent+1)+' 版':''].filter(Boolean).join(' · '))+'</small><p>'+esc(t.request||'手动编辑的草稿')+'</p><pre>'+esc(t.sql||'尚未生成 SQL')+'</pre><footer><button id="archiveTurn" '+(hasSQL?'':'disabled')+'>归档此版</button><button id="continueTurn" class="primary">'+(round>=0?'从此版继续':'打开草稿')+'</button></footer>'
  $('#continueTurn').disabled=running()
  $('#archiveTurn').disabled=!hasSQL||running()
  if(running())$('#continueTurn').textContent='生成中，暂不可切换'
  target.querySelector('.activeTurn')?.scrollIntoView({block:'nearest',inline:'nearest'})
 }
 $('#chatQuery').oninput=draw
 $('#chatRows').onclick=e=>{
  const b=e.target.closest('[data-session]');if(!b)return
  preview=all[Number(b.dataset.session)];round=null;draw()
 }
 $('#chatDetail').onclick=async e=>{
  const b=e.target.closest('button');if(!b)return
  if(b.dataset.turn!=null){round=Number(b.dataset.turn);detail();return}
  const c=preview,t=$('#chatDetail')._version
  if(b.id==='archiveTurn'){
   archive(t.sql);return
  }
  if(b.id!=='continueTurn'||running())return
  setView('write')
  if(c.legacy){
   const draft=fresh()
   Object.assign(draft,{sql:t.sql,request:t.sql?'':t.request,dialect:t.dialect})
   use(draft)
   if(t.sql)append(t.sql,t.request||'旧版草稿','',true)
   save()
  }else if(round>=0){
   if(c.request||c.sql!==c.turns[c.parent]?.sql){
    const fork=fresh()
    Object.assign(fork,{turns:c.turns.slice(0,round+1),sql:t.sql,dialect:t.dialect,parent:round})
    use(fork);save()
    $('#answer').textContent='已另开会话，原会话中的草稿仍保留。'
   }else{
    c.parent=round;c.sql=t.sql;c.request='';c.dialect=t.dialect;use(c);save()
   }
  }else if(t.sql!==c.sql||t.request!==c.request){use({...fresh(),sql:t.sql,request:t.request,dialect:t.dialect});save()}else use(c)
  request.focus()
 }
 $('#chatHistory').onclick=async()=>{
  setView('history')
  if(!await flush()){setView('write');return}
  $('#chatQuery').value='';preview=all.includes(active)?active:null;round=null;draw();$('#chatQuery').focus()
 }
 $('#writeTab').onclick=()=>showWrite()
 $('#newChat').onclick=async()=>{
  if(running()||!await flush())return
  setView('write');use(fresh());request.focus()
 }
 function start(text,label){
  const draft=fresh()
  use(draft)
  if(text){append(text,label||'已归档 SQL','',true);badge();save()}
 }
 return {load,snapshot,completed,badge,start,setRunning(on){
  if($('#continueTurn')){
   $('#continueTurn').disabled=on
   $('#continueTurn').textContent=on?'生成中，暂不可切换':round>=0?'从此版继续':'打开草稿'
  }
  const arch=$('#archiveTurn')
  if(arch)arch.disabled=on||!$('#chatDetail')._version?.sql?.trim()
 },context:()=>revisionContext(active,sql.value),prior:()=>ancestry(active).filter(t=>!t.manual).map(t=>t.request).slice(-6)}
}
