import {conversations} from './conversations.js'
import {ruleReferences,fieldsOf,checkRules} from './standards.js'
import {checkSQL} from './sqlcheck.js'
import {progress} from './progress.js'
import {retrieve,manualReference,REFERENCE_TOKEN_WARN,referenceChars,referenceTokens,selectWithinBudget,recordFeedback,emptyFeedback} from './retrieve.js'
import {processText} from './process.js'
export function studio({$,send,esc,library,archive,restored,toast,showPage,leave,isPage}){
 const dialog=$('#studio'),config=$('#config'),versions=$('#versions'),sql=$('#sql'),request=$('#request'),dialect=$('#dialect')
 const val=id=>$('#'+id).value.trim()
 let settings={},items=[],groups=[],running=false,revision=crypto.randomUUID(),seq=0,confirmed=0,failure=false,waiters=[],off=new Set(),preserve=false
 const flow=progress($)
 let usedRules=[]
 let token=0,submitted=false
 const manual=new Set(),pinnedRules=new Set()
 const ruleKey=id=>'rule:'+id
 let pickPool=null
 let feedback=emptyFeedback(),feedbackWarned=false,searchTimer=0
 function persistFeedback(event){
  if(!event.added?.length&&!event.removed?.length&&!event.kept?.length)return
  feedback=recordFeedback(feedback,{query:request.value,...event})
  send('saveFeedback',{feedback})
 }
 const keyOf=it=>it.rule?ruleKey(it.rule.id):it.type==='表结构'?it.name.toLowerCase():it.type+':'+it.text
 const isFocus=it=>it.rule?pinnedRules.has(it.rule.id):it.type==='表结构'&&manual.has(it.name.toLowerCase())
 const isActive=it=>isFocus(it)||(!off.has(keyOf(it))&&(!it.rule||!it.cached))
 const chat=conversations({$,esc,flush,save,search,archive,running:()=>running,reset:()=>{flow.reset();off.clear();manual.clear();pinnedRules.clear();revision=crypto.randomUUID();preserve=true;$('#state').textContent='';$('#answer').textContent=''}})
 $('#roundInfo').onclick=()=>$('#chatHistory').click()
 function chosen(){
  const active=items.filter(isActive),budget=Number(settings.refBudget)||0
  return budget>0?selectWithinBudget(active,{tokenBudget:budget}):active
 }
 function info(){
  const focus=items.filter(isFocus),active=items.filter(it=>!isFocus(it)&&isActive(it)),refs=chosen()
  const chars=referenceChars(refs),tokens=referenceTokens(refs),budget=Number(settings.refBudget)||0
  const omitted=items.filter(isActive).length-refs.length,missFocus=focus.filter(it=>!refs.includes(it)).length
  const match=$('#match')
  match.textContent='将发送 '+refs.length+' 项 · '+chars+' 字符 · 约 '+tokens+' token'+(budget>0?'（上限 '+budget+' token'+(omitted?'，已省略 '+omitted+' 项':'')+'）':'')
  const level=missFocus?'error':omitted||tokens>=REFERENCE_TOKEN_WARN?'warn':''
  match.style.color=level==='error'?'#b4542f':level==='warn'?'#9a6515':''
  match.style.fontWeight=level?'600':''
  $('#cacheStatus').textContent='自动检索 '+active.length+' 项 · 重点关注 '+focus.length+' 项'+(omitted?' · 按上限省略 '+omitted+' 项':'')+' · 点击「添加重点表」可手动指定'
  const notice=settings.url?'生成时向 '+new URL(settings.url).host+' 发送需求、方言、参考内容'+(sql.value.trim()?'、当前 SQL 和最近最多 6 轮需求':'')+'。':'配置模型后才能发送。检索在本机完成。'
  let prefix=''
  if(missFocus)prefix='部分重点关注超出模型设置的参考上限（约 '+budget+' token），已按上限省略，请提高上限或减少重点关注。'
  else if(omitted)prefix='参考已按模型设置的参考上限（约 '+budget+' token）自动省略 '+omitted+' 项，重点关注优先保留；可调高上限或减少参考。'
  else if(tokens>=REFERENCE_TOKEN_WARN)prefix='参考约 '+tokens+' token，上下文较长，可能超出部分模型上下文上限或增加费用；可在「模型设置 → 参考上限」中限制。'
  $('#notice').textContent=prefix+notice
  $('#notice').style.color=prefix?(missFocus?'#c0392b':'#9a6515'):''
 }
 function referenceRow(it,i){
  const focus=isFocus(it),excluded=!focus&&off.has(keyOf(it)),active=isActive(it)
  const kind=it.rule?(it.suggested&&!focus?'口径 · 建议':'标准口径'):it.type
  let actions=''
  if(focus)actions+='<button data-ref-act="unfocus" data-i="'+i+'" title="取消重点关注">取消重点</button>'
  else if(excluded){
   actions+='<button data-ref-act="include" data-i="'+i+'" title="恢复发送此参考">恢复</button>'
   if(it.rule||it.type==='表结构')actions+='<button data-ref-act="focus" data-i="'+i+'" title="设为重点关注">重点</button>'
  }else if(!active)actions='<button data-ref-act="focus" data-i="'+i+'" title="设为重点关注并发送">设为重点</button>'
  else{
   if(it.rule||it.type==='表结构')actions+='<button data-ref-act="focus" data-i="'+i+'" title="设为重点关注">重点</button>'
   actions+='<button data-ref-act="exclude" data-i="'+i+'" title="本次不发送此参考">排除</button>'
  }
  return '<div class="reference'+(focus?' focus':excluded?' excluded':'')+'" data-i="'+i+'"><details><summary><small>'+esc(kind)+'</small> '+esc(it.name)+(it.preview?'<span class="previewMatch">'+esc(it.preview)+'</span>':'')+'</summary><pre></pre></details><span class="refActions">'+actions+'</span></div>'
 }
 function renderReferences(){
  const list=$('#references')
  if(!items.length){
   list.innerHTML='<p>'+(val('request')?'未匹配到本地参考，可点击「添加重点表」手动指定。':'输入需求后系统会自动检索合适的参考，也可以「添加重点表」手动指定重点关注。')+'</p>'
   return
  }
  list.innerHTML=groups.map(g=>{
   const rows=g.list.map(it=>referenceRow(it,items.indexOf(it))).join('')
   return g.optional
    ?'<details class="refMore"><summary>'+esc(g.title)+' <small>'+g.list.length+'</small></summary>'+rows+'</details>'
    :'<div class="refGroup'+(g.key?' '+g.key:'')+'"><h5>'+esc(g.title)+' <small>'+g.list.length+'</small></h5>'+rows+'</div>'
  }).join('')
  list.querySelectorAll('.reference details').forEach(el=>{
   const it=items[Number(el.closest('.reference').dataset.i)]
   el.ontoggle=()=>{if(el.open)el.querySelector('pre').textContent=it.text}
  })
  list.scrollTop=0
 }
 function search(){
  clearTimeout(searchTimer);searchTimer=0
  const {map,rows,rules}=library()
  const topic=[...(sql.value.trim()?chat.prior():[]),request.value].join(' ')
  const standards=ruleReferences(topic,rules)
  const fields=standards.filter(it=>pinnedRules.has(it.rule.id)||!it.cached).flatMap(it=>fieldsOf(it.rule.sql))
  const auto=retrieve(topic,map,rows,fields,feedback)
  const autoTables=new Map(auto.filter(it=>it.type==='表结构').map(it=>[it.name.toLowerCase(),it]))
  const focusTables=[]
  for(const key of manual){
   const e=map.get(key);if(!e||e.dropped)continue
   const existing=autoTables.get(key)
   focusTables.push(existing?{...existing,manual:true,focus:true}:{...manualReference(e),focus:true})
   autoTables.delete(key)
  }
  const focusRules=standards.filter(it=>pinnedRules.has(it.rule.id)).map(it=>({...it,focus:true}))
  const autoRules=standards.filter(it=>!it.cached&&!pinnedRules.has(it.rule.id))
  const suggested=standards.filter(it=>it.suggested&&it.cached&&!pinnedRules.has(it.rule.id))
  const optional=standards.filter(it=>it.cached&&!it.suggested&&!pinnedRules.has(it.rule.id))
  const autoRest=auto.filter(it=>it.type!=='表结构'||!manual.has(it.name.toLowerCase()))
  items=[];groups=[]
  const add=(key,title,list,optional)=>{if(!list.length)return;groups.push({key,title,list,optional:!!optional});items.push(...list)}
  add('refFocus','重点关注',[...focusTables,...focusRules])
  add('refAuto','自动检索',[...autoRules,...autoRest])
  add('refSuggest','相关口径 · 待确认',suggested)
  add('refOptional','其他已启用口径',optional,true)
  renderReferences()
  info()
 }
 function actRef(action,it){
  const key=keyOf(it),table=it.type==='表结构',rule=it.rule
  if(action==='focus'){
   off.delete(key)
   if(rule)pinnedRules.add(rule.id)
   else if(table){manual.add(key);persistFeedback({added:[key]})}
  }else if(action==='unfocus'){
   if(rule)pinnedRules.delete(rule.id)
   else if(table)manual.delete(key)
  }else if(action==='exclude'){
   if(isFocus(it))return
   off.add(key)
   if(table)persistFeedback({removed:[key]})
  }else if(action==='include'){
   off.delete(key)
   if(table)persistFeedback({added:[key]})
  }
  search()
 }
 $('#references').onclick=e=>{
  const b=e.target.closest('[data-ref-act]');if(!b)return
  const it=items[Number(b.dataset.i)];if(it)actRef(b.dataset.refAct,it)
 }
 const picker=$('#refPicker'),pickList=$('#refList')
 let pickSet=new Set()
 function refCount(){ $('#refCount').textContent=pickSet.size+' 张已选' }
 function pickerEntries(){
  if(pickPool)return pickPool
  const {map}=library(),rows=[]
  for(const e of map.values()){
   if(e.dropped)continue
   const hay=(e.name+'\n'+(e.comment||'')+'\n'+(e.chineseName||'')+'\n'+e.fields.map(f=>[f.name,f.comment||'',f.chineseName||''].join(' ')).join('\n')).toLowerCase()
   rows.push({e,key:e.name.toLowerCase(),hay})
  }
  rows.sort((a,b)=>(b.e.fields.length>0)-(a.e.fields.length>0)||a.e.name.localeCompare(b.e.name))
  return pickPool=rows
 }
 function drawPicker(){
  const q=$('#refSearch').value.trim().toLowerCase(),pool=pickerEntries(),limit=80
  let rows=[];let total=0
  if(q){
   const matches=pool.filter(x=>x.hay.includes(q));total=matches.length;rows=matches.slice(0,limit)
  }else{
   total=pool.length
   const picked=pool.filter(x=>pickSet.has(x.key)),rest=pool.filter(x=>!pickSet.has(x.key))
   rows=[...picked,...rest.slice(0,Math.max(0,limit-picked.length))]
  }
  pickList.innerHTML=rows.map(({e,key})=>{
   const hint=e.comment||e.chineseName||''
   return '<label class="refItem"><input type="checkbox" data-ref="'+esc(key)+'"'+(pickSet.has(key)?' checked':'')+'><span>'+esc(e.name)+(hint?'<small>'+esc(hint)+'</small>':'')+'</span><small>'+(e.fields.length?e.fields.length+' 字段':'无字段')+'</small></label>'
  }).join('')+(total>rows.length?'<p class="refMoreHint">共 '+total+' 张表，仅显示前 '+rows.length+' 个；继续输入可缩小范围。</p>':'')||'<p>没有匹配的数据表</p>'
  refCount()
 }
 $('#addRef').onclick=()=>{pickSet=new Set(manual);$('#refSearch').value='';drawPicker();picker.showModal();$('#refSearch').focus()}
 $('#refSearch').oninput=drawPicker
 pickList.onchange=e=>{const k=e.target.dataset.ref;if(!k)return;if(e.target.checked)pickSet.add(k);else pickSet.delete(k);refCount()}
 $('#refCancel').onclick=()=>picker.close()
 $('#refClose').onclick=()=>picker.close()
 $('#refSave').onclick=()=>{
  const before=new Set(manual)
  const added=[...pickSet].filter(key=>!before.has(key)),removed=[...before].filter(key=>!pickSet.has(key))
  manual.clear();for(const key of pickSet)manual.add(key)
  for(const key of added)off.delete(key)
  persistFeedback({added,removed})
  picker.close();search()
 }
 function save(){
  if(failure)return
  $('#state').textContent='保存中'
  send('draft',{seq:++seq,value:chat.snapshot(revision)})
 }
 function flush(){if(failure){dialog.dataset.view='write';return false}return seq===confirmed?true:new Promise(resolve=>waiters.push(resolve))}
 $('#retryDraft').onclick=()=>{failure=false;save()}
 $('#ignoreDraft').onclick=()=>{failure=false;confirmed=seq;$('#state').textContent='未写入';$('#retryDraft').hidden=$('#ignoreDraft').hidden=true;leave()}
 request.oninput=()=>{flow.reset();save();clearTimeout(searchTimer);searchTimer=setTimeout(search,120)}
 sql.oninput=()=>{flow.reset();info();if(preserve){revision=crypto.randomUUID();preserve=false}save()};dialect.onchange=()=>{flow.reset();save()}
 let probeToken=0,probing=false
 const modelSelect=$('#models'),configMsg=$('#configMsg')
 function message(text,state=''){
  configMsg.textContent=text
  configMsg.dataset.state=state
 }
 function resetList(){
  modelSelect.replaceChildren();modelSelect.hidden=true
 }
 function busyProbe(busy){
  probing=busy
  for(const selector of ['#url','#secret','#model','#remember','#forget','#saveConfig','#getModels','#models','#refBudget'])$(selector).disabled=busy
  $('#testAPI').textContent=busy?'停止请求':'测试连接'
 }
 function cancelProbe(){
  if(probing){probeToken++;send('cancelProbe');busyProbe(false);message('已取消请求。')}
 }
 function probe(action){
  if(probing)return cancelProbe()
  if(!val('url')){message('请先输入 API 地址。','error');$('#url').focus();return}
  if(action==='models'||!val('model'))message('正在获取可用模型…')
  else message('正在测试模型对话…')
  busyProbe(true)
  send('probe',{token:++probeToken,action,url:val('url'),model:val('model'),key:val('secret')})
 }
 function result(data){
  if(data.token!==probeToken||!config.open)return
  busyProbe(false)
  if(data.error){message(data.error,'error');return}
  if(data.models){
   resetList()
   modelSelect.add(new Option('从 '+data.models.length+' 个模型中选择',''))
   for(const id of data.models)modelSelect.add(new Option(id,id))
   modelSelect.hidden=false
   if(data.models.includes(val('model')))modelSelect.value=val('model')
  }
  message(data.message,'ok')
 }
 $('#getModels').onclick=()=>probe('models')
 $('#testAPI').onclick=()=>probe('chat')
 modelSelect.onchange=()=>{
  if(modelSelect.value){$('#model').value=modelSelect.value;message('点击「测试连接」验证所选模型。')}
 }
 $('#model').oninput=()=>{modelSelect.value='';message('可测试当前模型，也可直接保存。')}
 $('#url').oninput=()=>{resetList();message('请确认服务地址和对应密钥。')}
 $('#secret').oninput=()=>{resetList();message('仅向上方服务地址发送请求。')}
 function startSettings(){
  resetList();message("")
  $('#url').value=settings.url||'';$('#model').value=settings.model||'';$('#secret').value='';$('#remember').checked=!!settings.remember
  const budget=Number(settings.refBudget)||0
  if(!Array.from($('#refBudget').options).some(o=>Number(o.value)===budget))$('#refBudget').add(new Option('约 '+budget+' token','' + budget))
  $('#refBudget').value=String(budget)
  $('#configMsg').textContent='未勾选时仅本次会话使用。已保存的密钥请用「清除密钥」删除。'
  config.showModal()
 }
 $('#setup').onclick=startSettings
 config.onclose=()=>{cancelProbe();$('#secret').value=''}
 $('#cancelConfig').onclick=()=>config.close()
 const configure=forget=>send('settings',{url:val('url'),model:val('model'),key:val('secret'),remember:$('#remember').checked,refBudget:Number($('#refBudget').value)||0,forget})
 $('#saveConfig').onclick=()=>configure(false)
 $('#forget').onclick=()=>{if(val('url')===settings.url)configure(true);else $('#configMsg').textContent='请先保存目标地址，再清除对应密钥。'}
 function lock(on){
  running=on;chat.setRunning(on);document.body.classList.toggle('aiBusy',on)
  $('#state').hidden=on;sql.readOnly=on;$('#generate').classList.toggle('stopButton',on);$('#modelSettings').disabled=on
  for(const el of [request,dialect,$('#newChat'),$('#roundInfo'),$('#stream'),$('#copyAI'),$('#setup'),$('#archiveAI'),$('#formatAI'),$('#addRef'),$('#chatHistory')])el.disabled=on
  $('#references').inert=on
  if(on)$('#generate span').textContent='停止生成';else chat.badge()
 }
 function fail(text,cancel=false){
  lock(false);flow.end(false,cancel?'已停止生成':'未完成生成','保留原草稿，可再次生成。')
  $('#answer').textContent=text
  if(!isPage())toast(text)
 }
 $('#generate').onclick=async()=>{
  if(running){
   token++
   if(submitted)send('stop')
   fail('已停止，原草稿未更改。',true);return
  }
  if(!settings.url)return startSettings()
  if(!val('request')){$('#answer').textContent='请先填写查询需求。';request.focus();return}
  const refs=chosen()
  // 记录自动匹配表最终保留情况，作为后续排序反馈。
  const autoTables=items.filter(x=>x.type==='表结构'&&!isFocus(x)&&isActive(x))
  persistFeedback({kept:autoTables.filter(x=>refs.includes(x)).map(keyOf)})
  const id=++token
  usedRules=refs.filter(x=>x.rule).map(x=>x.rule)
  submitted=false;lock(true);flow.begin(refs,dialect.value,settings.model)
  $('#answer').textContent=sql.value?'基于右侧 SQL 继续修改，结果将保存为新版本。':'生成过程中可以随时停止。'
  try{
   const ready=await flush()
   if(id!==token)return
   if(!ready){fail('草稿未保存，请先重试保存。');return}
   const prompt=JSON.stringify({...chat.context(),需求:request.value,方言:dialect.value,参考资料:refs.map(x=>({类别:x.type,内容:x.text,...(isFocus(x)?{重点关注:true}:{})}))})
   submitted=true
   send('generate',{url:settings.url,model:settings.model,prompt,token:id,stream:$('#stream').checked})
  }catch(e){fail(e.message)}
 }
 $('#drafts').onclick=()=>send('draftFolder')
 $('#copyAI').onclick=()=>{if(sql.value){send('copy',{text:sql.value});$('#answer').textContent='已复制草稿'}}
 $('#formatAI').onclick=async()=>{
  const text=sql.value
  if(!text)return
  const r=await processText(text,'SQL')
  if(!running&&sql.value===text){flow.reset();revision=crypto.randomUUID();sql.value=r.body;save()}
 }
 $('#archiveAI').onclick=async()=>{
  if(!val('sql'))return sql.focus()
  if(!await flush())return
  archive(sql.value);leave()
 }
 $('#export').onclick=()=>send('export')
 $('#backups').onclick=()=>send('backups')
 $('#closeVersions').onclick=()=>versions.close()
 $('#versionList').onclick=e=>{
  const b=e.target.closest('[data-recover]')
  if(b){b.disabled=true;send('restore',{i:Number(b.dataset.recover)})}
 }
 function receive(kind,data){
  switch(kind){
   case 'generation':
    if(!running||data.token!==token)break
    if(data.kind==='phase')flow.network(data.value)
    else if(data.kind==='preview')flow.preview(data.value.replace(/^```[^\n]*\n?/,'').replace(/```\s*$/,''))
    else return receive(data.kind,data.value)
    break
   case 'probeResult':result(data);break
   case 'settings':case 'configured':
    settings=data;$('#modelTag').textContent=settings.model||'配置模型';info()
    if(config.open){config.close();if(isPage())$('#answer').textContent='模型设置已更新。';else toast('模型设置已保存')}
    break
   case 'settingsError':message(data,'error');break
   case 'feedback':
    if(data&&typeof data==='object')feedback={version:1,tables:data.tables||{},terms:data.terms||{}}
    if(isPage()&&!running)search()
    break
   case 'feedbackSaved':
    if(data&&typeof data==='object'&&data.tables)feedback={version:1,tables:data.tables,terms:data.terms||{}}
    break
   case 'feedbackError':
    // 反馈保存失败不阻断生成，保留内存中的反馈，仅提示一次。
    if(!feedbackWarned){feedbackWarned=true;toast('检索反馈未能保存到本机，本次会话内仍会生效。')}
    break
   case 'chats':chat.load(data);break
   case 'draft':request.value=data.request||'';sql.value=data.sql||'';dialect.value=data.dialect||'Vertica';revision=crypto.randomUUID();$('#state').textContent='已载入本地草稿';search();break
   case 'draftSaved':
    confirmed=Math.max(confirmed,data)
    if(confirmed===seq){$('#retryDraft').hidden=$('#ignoreDraft').hidden=true;$('#state').textContent='已保存到本机';waiters.splice(0).forEach(f=>f(true))}
    break
   case 'draftError':
    failure=true;$('#retryDraft').hidden=$('#ignoreDraft').hidden=false;$('#state').textContent='保存失败';$('#answer').textContent=data+' 请先复制草稿。';waiters.splice(0).forEach(f=>f(false));break
   case 'generated':
    lock(false);revision=crypto.randomUUID();preserve=true
    const generated=(data.match(/```[^\n]*\n([\s\S]*?)```/)?.[1]||data).trim()
    if(!generated){fail('未收到 SQL，已保留原草稿。');break}
    chat.completed(generated,settings.model);save();flow.complete(sql.value);sql.scrollTop=0
    $('#answer').textContent=/\b(delete|drop|insert|update|alter|truncate|merge|create)\b/i.test(sql.value)?'包含潜在写操作，请仔细核对。应用不会执行。':'请核对表名、字段和统计口径。未连接数据库。'
    const syntax=checkSQL(sql.value)
    if(syntax.length)$('#answer').textContent='发现 '+syntax.length+' 处语法/格式问题：'+syntax.slice(0,3).map(x=>'第 '+x.line+' 行 '+x.message).join('；')+(syntax.length>3?' 等':'')+'。'+$('#answer').textContent
    const checks=checkRules(sql.value,usedRules)
    const missing=checks.filter(x=>!x.ok)
    if(missing.length)$('#answer').textContent='未匹配到完整 IN 条件，请核对「'+missing.map(x=>x.name).join('、')+'」。'+$('#answer').textContent
    else if(checks.length)$('#answer').textContent=checks.map(x=>'「'+x.name+'」'+x.count+' 个取值匹配').join(' · ')+'。'+$('#answer').textContent
    if(!isPage())toast('SQL 已生成，可在 AI 写 SQL 中查看')
    break
   case 'aiError':fail(data);break
   case 'history':
    $('#versionMsg').textContent=''
    $('#versionList').innerHTML=data.map(v=>'<div class="snapshot"><small>'+new Date(v.time).toLocaleString('zh-CN')+' · '+esc(v.reason)+'</small><span>'+esc(v.file)+'</span><button data-recover="'+v.i+'">恢复副本</button></div>').join('')||'<p>暂无版本。归档、修改或删除文件时会保留快照。</p>'
    break
   case 'restored':versions.close();restored(data);toast('已恢复为独立副本');break
   case 'versionError':$('#versionMsg').textContent=data;break
   case 'loadError':$('main').innerHTML='<div class="empty">资料库无法加载。'+esc(data)+'<button id="rescue">打开备份目录</button></div>';$('#rescue').onclick=()=>send('backups');break
   default:return false
  }
  return true
 }
 return {receive,flush,
  useRule(id){
   off.delete(ruleKey(id));pinnedRules.add(id)
   showPage('write',true)
  },
  refreshReferences(){
   pickPool=null
   if(isPage()&&!running&&dialog.dataset.view!=='history')search()
  },
  enter(){
   if(running)return
   if(dialog.dataset.view==='history')$('#chatHistory').click()
   else{search();request.focus()}
  },
  view:()=>dialog.dataset.view==='history'?'history':'write',
  setView(view){dialog.dataset.view=view==='history'?'history':'write'},
  open(view='write'){showPage(view,false)},
  openHistory(){showPage('history',false)},
  modify(text,label){if(running)return false;chat.start(text,label);showPage('write',true);return true},
  history(){versions.showModal();send('history')}}
}
