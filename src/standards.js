import {tokens} from './process.js'
const clean=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
const lex=s=>tokens(s).filter(x=>!/^--|^\/\*|^#/.test(x))
const ident=s=>/^[a-z_][\w$]*$/i.test(s||'')
export function fieldsOf(sql){
 const t=lex(sql)
 const fields=[]
 t.forEach((x,i)=>{
  if(ident(x)&&(t[i-1]==='.'||/^(in|not|like|is|between|=|>|<|!)$/i.test(t[i+1])))fields.push(x.toLowerCase())
 })
 return [...new Set(fields)]
}
export function ruleMatches(q,rules){
 const query=clean(q)
 return rules.filter(r=>r.enabled&&[r.name,...r.aliases].some(s=>clean(s)&&query.includes(clean(s))))
}
export function asReference(r){
 const text=['口径名称：'+r.name,'SQL 条件：'+r.sql,r.note?'说明：'+r.note:''].filter(Boolean).join('\n')
 return {type:'标准口径',name:r.name,text,preview:r.sql,rule:r}
}
// Short forms are suggestions only. They may describe a broader population.
export function ruleReferences(topic,rules){
 const enabled=rules.filter(r=>r.enabled)
 const exact=new Set(ruleMatches(topic,enabled))
 const query=clean(topic)
 return enabled.map(r=>{
  const suggested=!exact.has(r)&&[r.name,...r.aliases].some(s=>{
   const word=clean(s)
   return word.length>3&&query.includes(word.slice(-3))
  })
  return {...asReference(r),cached:!exact.has(r),suggested}
 }).sort((a,b)=>Number(a.cached)-Number(b.cached)||Number(b.suggested)-Number(a.suggested))
}
export function checkRules(sql,rules){
 const t=lex(sql)
 const lower=x=>x.replace(/^"|"$/g,'').toLowerCase()
 const parse=(a,i)=>{
  if(!/^in$/i.test(a[i+1])||a[i+2]!=='(')return
  const values=[]
  for(let j=i+3;j<a.length;j+=2){
   if(!/^(?:'(?:[^']|'')*'|\d+)$/.test(a[j]))return
   values.push(a[j])
   if(a[j+1]===')')return {values:[...new Set(values)].sort(),end:j+1}
   if(a[j+1]!==',')return
  }
 }
 return rules.flatMap(r=>{
  const a=lex(r.sql),i=a[1]==='.'?2:0
  const expected=parse(a,i)
  if(!expected||expected.end!==a.length-1)return []
  const ok=t.some((x,j)=>lower(x)===lower(a[i])&&JSON.stringify(parse(t,j)?.values)===JSON.stringify(expected.values))
  return [{ok,name:r.name,count:expected.values.length}]
 })
}
export function standards({$,send,esc,toast,focus,useRule,teamRules=()=>[]}){
 let rows=[],active,blocked='',busy=false
 const dialog=$('#ruleEditor'),msg=$('#ruleMsg')
 const allRules=()=>{
  const shared=teamRules()||[],ids=new Set(shared.map(r=>r.id))
  return [...shared,...rows.filter(r=>!ids.has(r.id))]
 }
 function page(id,q){
  const visible=allRules().filter(r=>[r.name,r.sql,r.note,...r.aliases].some(s=>clean(s).includes(clean(q))))
  active=visible.find(r=>r.id===id)||visible[0]
  const sidebar='<article class="objects"><button class="newBook" id="ruleNew">＋ 新建口径</button>'+visible.map(r=>'<button class="card '+(active===r?'current':'')+'" data-rule="'+esc(r.id)+'"><span>'+esc(r.name)+'</span><small>'+(r.enabled?'已启用':'已停用')+' · '+esc(fieldsOf(r.sql).join('、')||'SQL 条件')+'</small></button>').join('')+'</article>'
  if(blocked)return sidebar+'<p>'+esc(blocked)+'</p>'
  if(!active)return sidebar+'<div class="empty"><h2>'+(q?'没有匹配的口径':'新建你的第一条标准口径')+'</h2><p>保存业务名称和 SQL 条件，供 AI 写 SQL 时引用。</p></div>'
  const r=active,shared=!!r.team
  const heading=shared?'<h2>'+esc(r.name)+'</h2><small class="teamReadonly">团队共享 · 只读</small><button id="ruleCopy">复制条件</button>':'<h2>'+esc(r.name)+'</h2><button id="ruleEdit">编辑</button><button id="ruleCopy">复制条件</button>'
  const footer=shared?'<footer>'+(r.enabled?'<button class="primary" id="ruleUse">用此口径写 SQL</button>':'')+'</footer>':'<footer><button id="ruleRemove">删除</button><button id="ruleToggle">'+(r.enabled?'停用':'启用')+'</button>'+(r.enabled?'<button class="primary" id="ruleUse">用此口径写 SQL</button>':'')+'</footer>'
  return sidebar+'<div class="explore bookDetail rules"><div class="heading">'+heading+'</div><p>'+(r.enabled?(shared?'团队已启用 · 可供 AI 参考':'已启用 · 提及名称或同义词时自动匹配'):'已停用 · 不参与 AI 匹配')+'</p><h4>SQL 条件</h4><pre>'+esc(r.sql)+'</pre><h4>同义词</h4><p>'+esc(r.aliases.join('、')||'未设置')+'</p><h4>业务说明</h4><p>'+esc(r.note||'未填写')+'</p>'+footer+'</div>'
 }
 let editing,removing=false,desired=''
 function edit(r,remove=false){
  editing=r;removing=remove
  $('#ruleHeading').textContent=remove?'删除「'+r.name+'」？':r?'编辑标准口径':'新建标准口径'
  $('#ruleForm').hidden=remove
  $('#ruleSave').textContent=remove?'确认删除':'保存口径'
  $('#ruleName').value=r?.name||''
  $('#ruleAliases').value=r?.aliases.join('、')||''
  $('#ruleSQL').value=r?.sql||''
  $('#ruleNote').value=r?.note||''
  msg.textContent=remove?'删除不会修改已归档的 SQL，旧口径保留在本机备份中。':''
  dialog.showModal()
 }
 function save(next,id){
  if(busy||blocked)return
  desired=id;busy=true;dialog.inert=true
  send('saveRules',{rows:next})
 }
 $('#ruleCancel').onclick=()=>dialog.close()
 dialog.oncancel=e=>{e.preventDefault();msg.textContent='请保存，或点击取消放弃本次编辑。'}
 $('#ruleSave').onclick=()=>{
  if(removing)return save(rows.filter(x=>x.id!==editing.id),'')
  const name=$('#ruleName').value.trim(),sql=$('#ruleSQL').value.trim().replace(/;\s*$/,'').replace(/^where\s+/i,'').trim()
  const aliases=[...new Set($('#ruleAliases').value.split(/[,，、;；\n]/).map(x=>x.trim()).filter(x=>x&&x!==name))]
  if(!name||!sql){msg.textContent='请填写名称和 SQL 条件。';return}
  if(lex(sql).includes(';')){msg.textContent='请填写一个 SQL 条件表达式，可以使用 AND 或 OR 组合。';return}
  const keys=[name,...aliases].map(clean)
  const conflict=rows.find(x=>x.id!==editing?.id&&[x.name,...x.aliases].some(n=>keys.includes(clean(n))))
  if(conflict){msg.textContent='名称或同义词已用于「'+conflict.name+'」。';return}
  const r={id:editing?.id||crypto.randomUUID(),name,sql,aliases,note:$('#ruleNote').value.trim(),enabled:editing?.enabled??true}
  save([r,...rows.filter(x=>x.id!==r.id)],r.id)
 }
 function click(b){
  if(busy||blocked)return
  if(b.dataset.rule!=null)return focus(b.dataset.rule,false)
  if(b.id==='ruleNew')return edit(null)
  if(!active)return
  if(active.team&&['ruleEdit','ruleRemove','ruleToggle'].includes(b.id))return toast('团队口径为只读，请在团队内容仓库维护')
  if(b.id==='ruleEdit')edit(active)
  if(b.id==='ruleRemove')edit(active,true)
  if(b.id==='ruleCopy')send('copy',{text:active.sql})
  if(b.id==='ruleToggle')save(rows.map(r=>r===active?{...r,enabled:!r.enabled}:r),active.id)
  if(b.id==='ruleUse'){
   const request=$('#request')
   if(request.disabled)return toast('请等待当前生成结束')
   if(!request.value.includes(active.name)){
    request.value+=(request.value.trim()?'\n':'')+'按「'+active.name+'」口径，'
    request.dispatchEvent(new Event('input'))
   }
   useRule(active.id)
  }
 }
 function receive(kind,data){
  if(!['rules','rulesSaved','rulesError'].includes(kind))return false
  busy=false;dialog.inert=false
  if(kind==='rulesError'){
   if(dialog.open)msg.textContent=data
   else toast(data)
   return true
  }
  rows=data
  if(kind==='rulesSaved'){dialog.close();focus(desired,true);toast('标准口径已更新')}
  return true
 }
 return {page,click,receive,list:allRules,canClose(){if(dialog.open)msg.textContent='退出前请先保存或取消。';return !busy&&!dialog.open}}
}
