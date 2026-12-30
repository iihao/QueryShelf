import {conversations} from './conversations.js'
import {ruleReferences,fieldsOf,checkRules} from './standards.js'
import {checkSQL} from './sqlcheck.js'
import {checkCompositeJoins,resolveTable} from './joinEvidence.js'
import {checkGrounding} from './sqlGrounding.js'
import {reviewQuery} from './sqlReview.js'
import {checkTask,describeTask,fieldList,intentFrom,taskSources} from './sqlTask.js'
import {taskView} from './taskView.js'
import {checkSources,requestedSources,restoreSource,turnSources} from './sqlSources.js'
import {draftHints,namedTables,planReferences,modelPrompt} from './sqlContext.js'
import {modelSettings} from './modelSettings.js'
import {draftEditor} from './draftEditor.js'
import {progress} from './progress.js'
import {snapshotRetriever,isDataset,manualReference,REFERENCE_TOKEN_WARN,recordFeedback,emptyFeedback} from './retrieve.js'
import {processText} from './process.js'

const datasetRef=it=>it.type==='历史 SQL'
const datasetKey=id=>'历史 SQL:'+id

function sourceDiff(it,i,esc){
 const {original,found,line}=it
 let prefix=0,suffix=0
 const shorter=Math.min(original.length,found.length)
 while(prefix<shorter&&original[prefix]===found[prefix])prefix++
 while(suffix<shorter-prefix&&original.at(-1-suffix)===found.at(-1-suffix))suffix++
 function mark(name){
  const end=name.length-suffix
  const delta=prefix===end?'':'<mark>'+esc(name.slice(prefix,end))+'</mark>'
  return '<code>'+esc(name.slice(0,prefix))+delta+esc(name.slice(end))+'</code>'
 }
 const locate='<button data-issue="'+i+'" title="定位到草稿"><span>指定表</span>'+mark(original)+'<span>'+(it.comment?'说明 ':'第 ')+line+' 行</span>'+mark(found)+'</button>'
 const fix=it.edits?.length?'<button data-issue="'+i+'" data-restore="true" title="仅还原此表名和说明中的同名引用，保留生成原版">还原表名</button>':''
 return '<div class="sourceDiff">'+locate+fix+'</div>'
}

export function studio({$,send,esc,highlight,library,archive,restored,toast,showPage,leave,isPage}){
 const dialog=$('#studio'),versions=$('#versions'),sql=$('#sql'),request=$('#request'),dialect=$('#dialect')
 const val=id=>$('#'+id).value.trim()
 let settings={},items=[],groups=[],running=false,revision=crypto.randomUUID(),seq=0,confirmed=0,failure=false,waiters=[],off=new Set(),preserve=false
 const flow=progress($),editor=draftEditor($,highlight)
 function updateDraft(){
  editor.render()
  const disable=running||!sql.value.trim()
  for(const id of ['#copyAI','#archiveAI','#formatAI'])$(id).disabled=disable
 }
 let usedRules=[],usedJoins=[],pendingEvidence=null,issues=[],checkedSQL='',checkedMap=null
 let draftSQL='',draftMap=null,hints,specified=[],plan=planReferences([],{map:new Map()})
 const compact=$('#compactContext'),focusOnly=$('#focusOnly')
 let token=0,submitted=false
 const manual=new Set(),pinnedRules=new Set(),pinnedDatasets=new Set()
 const ruleKey=id=>'rule:'+id
 let pickPool={},retrieve=null
 let feedback=emptyFeedback(),feedbackWarned=false,searchTimer=0,draftTimer=0
 function persistFeedback(event){
  if(!event.added?.length&&!event.removed?.length&&!event.kept?.length)return
  feedback=recordFeedback(feedback,{query:request.value,...event})
  send('saveFeedback',{feedback})
 }
 function keyOf(it){
  if(it.rule)return ruleKey(it.rule.id)
  if(datasetRef(it))return datasetKey(it.sourceId)
  if(it.type==='表结构')return it.name.toLowerCase()
  if(it.type==='表血缘')return 'lineage'
  return it.type+':'+(it.sourceId||it.name)
 }
 function isFocus(it){
  if(it.rule)return pinnedRules.has(it.rule.id)
  if(datasetRef(it))return pinnedDatasets.has(it.sourceId)
  return it.type==='表结构'&&manual.has(keyOf(it))
 }
 const isActive=it=>isFocus(it)||(!off.has(keyOf(it))&&(!it.rule||!it.cached))
 let task
 const board=taskView({$,esc,send,toast,editor,payload,change:taskChanged,pin,insertQuery,
  remove(it){
   const key=keyOf(it)
   if(datasetRef(it))pinnedDatasets.delete(it.sourceId)
   else manual.delete(key)
   off.add(key);taskChanged()
  }
 })
 function pin(it){
  off.delete(keyOf(it))
  if(it.rule)pinnedRules.add(it.rule.id)
  else if(datasetRef(it))pinnedDatasets.add(it.sourceId)
  else manual.add(keyOf(it))
 }
 function taskChanged(debounce=false){
  queueDraft()
  if(debounce)scheduleSearch(150)
  else search()
 }
 function workspace(){
  return {tables:[...manual],datasets:[...pinnedDatasets],rules:[...pinnedRules],excluded:[...off],
   compact:compact.checked,focusOnly:focusOnly.checked,criteria:board.criteria(),...structuredClone(board.selection())}
 }
 function payload(){
  if(searchTimer||!retrieve)search()
  return modelPrompt(chat.context(),request.value,dialect.value,plan.refs,specified,task.design)
 }
 function insertQuery(ref){
  const row=library().rows.find(r=>(r.id||r.name)===ref.sourceId)
  const text=row?.raw||row?.body
  if(!text||running)return
  if(!request.value.includes(text)){
   request.value=[request.value,'「'+row.name+'」原始 SQL\n```sql\n'+text+'\n```'].filter(Boolean).join('\n\n')
   request.oninput()
  }
  if(dialog.dataset.expanded!=='request')$('#expandRequest').click()
  toast('原始 SQL 已加入需求，生成前请检查常量和敏感信息。')
 }
 function reset(state={}){
  editor.collapse();flow.reset();clearChecks()
  usedRules=[];usedJoins=[]
  for(const [set,keys] of [[off,state.excluded],[manual,state.tables],[pinnedRules,state.rules],[pinnedDatasets,state.datasets]]){
   set.clear()
   for(const key of keys||[])set.add(key)
  }
  compact.checked=state.compact!==false
  focusOnly.checked=!!state.focusOnly
  board.restore(state)
  revision=crypto.randomUUID();preserve=true
  $('#state').textContent=$('#answer').textContent=''
  $('#references').replaceChildren()
 }
 const chat=conversations({$,esc,flush,save,search,archive,running:()=>running,reset,workspace,send,toast})
 $('#roundInfo').onclick=()=>$('#chatHistory').click()
 function info(){
  const {refs,tokens,original,omitted,joins,tables,sent,limited}=plan
  const budget=Number(settings.refBudget)||0
  const missing=items.filter(it=>isFocus(it)&&!sent.has(it))
  const match=$('#match')
  const savings=original>tokens?Math.floor((1-tokens/original)*100):0
  match.textContent='约 '+tokens+' token'+(savings?' · 省 '+savings+'%':'')
  match.title='参考正文估算，原检索约 '+original+' token'+(budget?'，上限 '+budget+' token':'')+'。不含需求、当前 SQL 和系统提示。'
  const count=refs.filter(r=>r.rule).length,datasets=refs.filter(datasetRef).length
  $('#cacheStatus').textContent=[
   specified.length&&'指定 '+specified.length+' 表',datasets&&datasets+' 数据集',tables.length&&tables.length+' 表结构',count&&count+' 口径',
   joins.length&&joins.length+' 组关联',omitted&&'省略 '+omitted+' 项',limited.size&&limited.size+' 项受上限影响'
  ].filter(Boolean).join(' · ')||'已选 '+refs.length+' 项'
  $('#cacheStatus').title=specified.join('\n')
  const notice=settings.url?'生成时向 '+new URL(settings.url).host+' 发送需求、取数方案、方言和参考'+(sql.value.trim()?'、当前 SQL 和最近最多 6 轮需求':'')+'。':'检索在本机完成。首次生成需配置模型。'
  let prefix=''
  if(missing.length)prefix='有 '+missing.length+' 项重点'+(missing.every(it=>limited.has(it))?
   '超出上限，建议提高参考上限。':'未发送，请核对排除项和参考上限。')
  else if(limited.size)prefix='部分内容超出参考上限，可在模型设置中调整。'
  else if(tokens>=REFERENCE_TOKEN_WARN)prefix='参考较长，可能超出模型限制。'
  else if(!datasets&&!tables.length&&val('request'))prefix=specified.length?'保留指定表名，未匹配到数据集或表结构。':'暂无数据集或表结构，可添加重点参考。'
  else if(!datasets&&compact.checked&&tables.length>1&&!joins.length&&!task?.design?.指定等值关联&&!sql.value.trim()&&!/\bjoin\b/i.test(request.value))prefix='如需跨表，建议补充关联条件。'
  $('#notice').textContent=prefix+notice
  $('#notice').classList.toggle('needsReview',!!prefix)
 }
 function referenceRow(it,i){
  const focus=isFocus(it),excluded=!focus&&off.has(keyOf(it)),active=isActive(it)
  const ref=plan.sent.get(it),display=ref||it
  const kind=it.rule?(it.suggested&&!focus?'口径 · 建议':'标准口径'):datasetRef(display)?'数据集':display.type
  let status=''
  if(excluded)status='已排除'
  else if(plan.limited.has(it))status=ref?'已缩减':'超出上限'
  else if(ref?.summarized)status='结构摘要'
  else if(!ref)status=focus&&datasetRef(it)?'未发送，请核对排除的表':'未发送'
  const preview=display.usedJoins?.length&&display.type==='历史关联条件'?display.text:display.preview
  const action=(name,label,title)=>'<button data-ref-act="'+name+'" data-i="'+i+'" title="'+title+'">'+label+'</button>'
  const pin=it.rule||it.type==='表结构'||datasetRef(it)
  let actions=''
  if(focus)actions=action('unfocus','取消重点','取消重点关注')
  else if(excluded)actions=action('include','恢复','恢复此参考的自动匹配')
  else{
   if(pin)actions+=it.datasetMatch?action('focus','固定','固定为本次会话的重点参考'):action('focus','重点','优先使用此项')
   if(active&&ref)actions+=action('exclude','排除','仅排除此参考，需求和草稿中的内容仍会发送')
  }
  return '<div class="reference'+(focus?' isPinned':excluded?' isExcluded':'')+(datasetRef(it)?' datasetRef':'')+'" data-i="'+i+'">'+
   '<details data-key="'+esc(keyOf(it))+'"><summary title="'+esc(it.name)+'"><small>'+esc(kind)+'</small><span class="refName">'+esc(it.name)+'</span></summary></details>'+
   '<div class="refActions">'+actions+'</div>'+
   '<span class="previewMatch">'+esc([status,preview].filter(Boolean).join(' · '))+'</span><pre hidden></pre></div>'
 }
 function renderReferences(){
  const list=$('#references')
  if(!items.length){
   const empty=val('request')
   list.innerHTML='<div class="refEmpty"><strong>'+(empty?'没有匹配的本地资料':'按需求自动匹配')+'</strong>'+
    (empty?'通过「＋ 重点参考」选择已有数据集或表。':'输入需求后，这里会列出相关数据集、表结构和业务口径。')+'</div>'
   return
  }
  const opened=new Set([...list.querySelectorAll('details[open]')].map(el=>el.dataset.key))
  const top=list.scrollTop
  let index=0
  list.innerHTML=groups.map(g=>{
   const rows=g.list.map(it=>referenceRow(it,index++)).join('')
   return g.optional
    ?'<details class="refMore" data-key="'+esc(g.title)+'"><summary>'+esc(g.title)+' <small>'+g.list.length+'</small></summary>'+rows+'</details>'
    :'<div class="refGroup '+g.key+'"><h5>'+esc(g.title)+' <small>'+g.list.length+'</small></h5>'+rows+'</div>'
  }).join('')
  list.querySelectorAll('details').forEach(el=>{
   const row=el.closest('.reference')
   if(row){
    const it=items[Number(row.dataset.i)],pre=row.querySelector('pre')
    el.ontoggle=()=>{
     pre.hidden=!el.open
     if(el.open)pre.textContent=plan.sent.get(it)?.text??('未发送 · 原始参考\n'+it.text)
    }
   }
   if(opened.has(el.dataset.key))el.open=true
  })
  list.scrollTop=top
 }
 function search(){
  clearTimeout(searchTimer);searchTimer=0
  const {map,rows,rules}=library()
  if(!retrieve||draftMap!==map)retrieve=snapshotRetriever(map,rows)
  if(draftMap!==map||draftSQL!==sql.value){
   hints=draftHints(sql.value,map);draftMap=map;draftSQL=sql.value
  }
  const prior=sql.value.trim()?chat.prior().reverse():[]
  const criteria=board.criteria()
  const topic=[request.value,criteria.grain,...prior].filter(Boolean).join(' ').trim()
  const named=namedTables(request.value,map)
  inspectDraft(map)
  // Don't promote a previous model typo to a source on the next round.
  const base=chat.base()
  const inherited=issues.some(it=>it.source&&!it.comment&&(base?.sql===sql.value||it.found&&base?.sql.includes(it.found)))?turnSources(base):hints.sources
  specified=requestedSources(request.value,inherited,named)
  const names=new Set(specified.map(name=>name.toLowerCase()))
  for(const key of manual){
   const e=map.get(key)
   if(e&&!e.dropped&&!names.has(key)){specified.push(e.name);names.add(key)}
  }
  const selectedTables=new Set(names)
  for(const key of names){
   if(key.includes('.'))continue
   const entry=resolveTable(map,key)
   if(entry)selectedTables.add(entry.name.toLowerCase())
  }
  const anchors=new Set([...selectedTables,...named,...hints.tables,...manual])
  const standards=ruleReferences(topic,rules)
  const fields=standards.filter(isActive).flatMap(it=>fieldsOf(it.rule.sql))
  const query=[topic,...anchors].join(' ').trim()
  const auto=retrieve(query,fields,feedback,{pinnedDatasets,request:request.value,prior})
  // A manually selected dataset may use tables beyond the ranker's top N.
  for(const it of auto)if(datasetRef(it)&&isFocus(it)){
   for(const source of it.reads||[]){
    const e=resolveTable(map,source.toLowerCase())
    if(e){anchors.add(e.name.toLowerCase());selectedTables.add(e.name.toLowerCase())}
   }
  }
  const autoTables=new Map(auto.filter(it=>it.type==='表结构').map(it=>[it.name.toLowerCase(),it]))
  const focusTables=[],priority=[]
  for(const key of anchors){
   const e=map.get(key);if(!e||e.dropped)continue
   const existing=autoTables.get(key)
   const it={...(existing||manualReference(e)),manual:manual.has(key),focus:manual.has(key),draft:hints.tables.has(key)}
   if(it.focus)focusTables.push(it)
   else priority.push(it)
   autoTables.delete(key)
  }
  const focusRules=standards.filter(it=>pinnedRules.has(it.rule.id)).map(it=>({...it,focus:true}))
  const autoRules=standards.filter(it=>!it.cached&&!pinnedRules.has(it.rule.id))
  const suggested=standards.filter(it=>it.suggested&&it.cached&&!pinnedRules.has(it.rule.id))
  const optional=standards.filter(it=>it.cached&&!it.suggested&&!pinnedRules.has(it.rule.id))
  const focusDatasets=auto.filter(it=>datasetRef(it)&&isFocus(it))
  const autoRest=auto.filter(it=>it.type==='表结构'?autoTables.has(it.name.toLowerCase()):!isFocus(it))
  const focus=[...focusDatasets,...focusTables,...focusRules],automatic=[...autoRules,...priority,...autoRest]
  $('#focusOnlyWrap').hidden=!focusOnly.checked&&!specified.length&&!pinnedDatasets.size
  const active=[...focus,...automatic].filter(it=>isActive(it)&&(!focusOnly.checked||isFocus(it)||
   it.type==='表结构'&&selectedTables.has(keyOf(it))))
  plan=planReferences(active,{map,topic,request:request.value,draft:hints,specified,
   compact:compact.checked,budget:Number(settings.refBudget)||0,excluded:off,selectedFields:board.selected()})
  task=describeTask({request:request.value,criteria,sources:taskSources(plan,map),specified,map,...board.selection()})
  if(focusOnly.checked){
   const allowed=new Set(specified)
   for(const r of plan.refs){
    if(datasetRef(r))for(const name of r.reads||[])allowed.add(name)
    if(r.type==='表结构')allowed.add(r.name)
   }
   task.allowed=[...allowed]
   task.design={...task.design,来源范围:'只使用已指定的表、数据集和用户原始 SQL，不另选表。',允许读取:task.allowed}
  }
  board.render(task,plan,settings.url?new URL(settings.url).host:'')
  items=[];groups=[]
  const add=(key,title,list,optional)=>{if(!list.length)return;groups.push({key,title,list,optional:!!optional});items.push(...list)}
  add('refFocus','重点关注',focus)
  const selected=automatic.filter(it=>plan.sent.has(it))
  const matched=it=>it.datasetMatch&&datasetRef(it)
  add('refDatasets','相关数据集 · 优先引用',selected.filter(matched))
  add('refAuto','自动选用',selected.filter(it=>!matched(it)))
  add('refOptional','未发送的参考',automatic.filter(it=>!plan.sent.has(it)),true)
  add('refSuggest','相关口径 · 待确认',suggested)
  add('refOptional','其他已启用口径',optional,true)
  renderReferences()
  info();updateDraft()
 }
 compact.onchange=focusOnly.onchange=()=>taskChanged()
 function actRef(action,it){
  const key=keyOf(it),table=it.type==='表结构',rule=it.rule
  if(action==='focus'){
   pin(it)
   if(table)persistFeedback({added:[key]})
  }else if(action==='unfocus'){
   board.forget(key)
   if(rule)pinnedRules.delete(rule.id)
   else if(datasetRef(it))pinnedDatasets.delete(it.sourceId)
   else if(table)manual.delete(key)
  }else if(action==='exclude'){
   if(isFocus(it))return
   off.add(key)
   if(table)persistFeedback({removed:[key]})
  }else if(action==='include'){
   off.delete(key)
   if(table)persistFeedback({added:[key]})
  }
  taskChanged()
 }
 $('#references').onclick=e=>{
  const b=e.target.closest('[data-ref-act]');if(!b)return
  const it=items[Number(b.dataset.i)];if(it)actRef(b.dataset.refAct,it)
 }
 const picker=$('#refPicker'),pickList=$('#refList'),pickSearch=$('#refSearch')
 let pickTab,picks
 function refreshPicker(){
  pickPool={}
  if(!pinnedDatasets.size&&!manual.size&&!picker.open)return
  const {map,rows}=library()
  const available=new Set(rows.filter(isDataset).map(r=>r.id||r.name))
  function prune({tables,datasets}){
   for(const key of tables)if(!map.has(key)||map.get(key).dropped)tables.delete(key)
   for(const id of datasets)if(!available.has(id))datasets.delete(id)
  }
  prune({tables:manual,datasets:pinnedDatasets})
  if(picker.open){prune(picks);drawPicker()}
 }
 function refCount(){
  $('#refCount').textContent='已选 '+picks.datasets.size+' 个数据集 · '+picks.tables.size+' 张表'
 }
 function pickerEntries(){
  if(pickPool[pickTab])return pickPool[pickTab]
  const {map,rows}=library()
  if(pickTab==='datasets'){
   return pickPool.datasets=rows.filter(isDataset).map(row=>{
    const tags=(row.tags||[]).join(' · '),names=row.analysis?.queries||[]
    return {key:row.id||row.name,name:row.name,hint:tags||names.join('、'),detail:names.length?names.length+' 张表':'SQL',
     label:[row.name,tags].join(' ').toLowerCase(),sql:row.raw||row.body||''}
   })
  }
  const tables=[]
  for(const e of map.values()){
   if(e.dropped)continue
   const label=[e.name,e.comment,e.chineseName,...e.fields.map(f=>[f.name,f.comment,f.chineseName].join(' '))].join('\n').toLowerCase()
   tables.push({key:e.name.toLowerCase(),name:e.name,label,hint:e.comment||e.chineseName,fields:e.fields.length,
    detail:e.fields.length?e.fields.length+' 字段':'无字段'})
  }
  return pickPool.tables=tables.sort((a,b)=>(b.fields>0)-(a.fields>0)||a.name.localeCompare(b.name))
 }
 function drawPicker(){
  const q=pickSearch.value.trim().toLowerCase(),pool=pickerEntries(),chosen=picks[pickTab]
  const matches=q?pool.filter(x=>{
   if(x.label.includes(q))return true
   if(!x.sql)return false
   x.searchSQL??=x.sql.toLowerCase()
   return x.searchSQL.includes(q)
  }):pool
  const picked=matches.filter(x=>chosen.has(x.key)),rest=matches.filter(x=>!chosen.has(x.key))
  const rows=[...picked,...rest.slice(0,Math.max(0,80-picked.length))]
  pickList.innerHTML=rows.map(({key,name,hint,detail})=>
   '<label class="refItem"><input type="checkbox" data-ref="'+esc(key)+'"'+(chosen.has(key)?' checked':'')+'>'+
   '<span title="'+esc(name)+'">'+esc(name)+(hint?'<small>'+esc(hint)+'</small>':'')+'</span><small>'+detail+'</small></label>'
  ).join('')+(matches.length>rows.length?'<p class="refMoreHint">共 '+matches.length+' 项，仅显示前 '+rows.length+' 项，继续输入可缩小范围。</p>':'')||'<p>没有匹配的'+(pickTab==='datasets'?'数据集':'表')+'</p>'
  pickList.scrollTop=0
  refCount()
 }
 function selectPickerTab(tab){
  pickTab=tab
  const datasets=tab==='datasets'
  $('#refDatasets').setAttribute('aria-pressed',String(datasets))
  $('#refTables').setAttribute('aria-pressed',String(!datasets))
  pickSearch.value=''
  pickSearch.placeholder=datasets?'搜索数据集名称、标签或 SQL':'搜索表名、字段或中文注释'
  drawPicker()
  pickSearch.focus()
 }
 $('#addRef').onclick=()=>{
  picks={tables:new Set(manual),datasets:new Set(pinnedDatasets)}
  picker.showModal()
  const datasets=pinnedDatasets.size||(!manual.size&&library().rows.some(isDataset))
  selectPickerTab(datasets?'datasets':'tables')
 }
 $('#refDatasets').onclick=()=>selectPickerTab('datasets')
 $('#refTables').onclick=()=>selectPickerTab('tables')
 pickSearch.oninput=drawPicker
 pickList.onchange=e=>{
  const key=e.target.dataset.ref
  if(!key)return
  if(e.target.checked)picks[pickTab].add(key)
  else picks[pickTab].delete(key)
  refCount()
 }
 $('#refCancel').onclick=()=>picker.close()
 $('#refClose').onclick=()=>picker.close()
 $('#refSave').onclick=()=>{
  const added=[...picks.tables].filter(key=>!manual.has(key)),removed=[...manual].filter(key=>!picks.tables.has(key))
  for(const key of removed)board.forget(key)
  for(const id of pinnedDatasets)if(!picks.datasets.has(id))board.forget(datasetKey(id))
  manual.clear();pinnedDatasets.clear()
  for(const key of picks.tables){manual.add(key);off.delete(key)}
  for(const id of picks.datasets){pinnedDatasets.add(id);off.delete(datasetKey(id))}
  persistFeedback({added,removed})
  picker.close();taskChanged();board.show(true)
 }
 // Coalesce rapid edits, and drain the latest snapshot before generating,
 // switching conversations, opening an archive for revision, or quitting.
 function queueDraft(){
  if(failure)return
  chat.badge()
  $('#state').textContent='保存中'
  if(!draftTimer)draftTimer=setTimeout(save,200)
 }
 function save(){
  clearTimeout(draftTimer);draftTimer=0
  if(failure)return
  $('#state').textContent='保存中'
  send('draft',{seq:++seq,value:chat.snapshot(revision)})
 }
 function flush(){
  if(draftTimer)save()
  if(failure){editor.collapse();dialog.dataset.view='write';return false}
  return seq===confirmed?true:new Promise(resolve=>waiters.push(resolve))
 }
 $('#retryDraft').onclick=()=>{failure=false;save()}
 $('#ignoreDraft').onclick=()=>{failure=false;confirmed=seq;$('#state').textContent='未写入';$('#saveRecovery').hidden=true;leave()}
 function scheduleSearch(delay){
  clearTimeout(searchTimer)
  searchTimer=setTimeout(search,delay)
 }
 request.oninput=()=>{flow.reset();queueDraft();scheduleSearch(120)}
 sql.oninput=()=>{
  if(sql.value)board.show(false)
  flow.reset();clearChecks();updateDraft()
  if(preserve){revision=crypto.randomUUID();preserve=false}
  queueDraft();scheduleSearch(250)
 }
 dialect.onchange=()=>{flow.reset();updateDraft();save()}
 request.onkeydown=e=>{
  if(!e.isComposing&&!running&&!e.repeat&&e.key==='Enter'&&(e.metaKey||e.ctrlKey)){
   e.preventDefault();$('#generate').click()
  }
 }
 function clearChecks(){
  issues=[];checkedSQL='';checkedMap=null;$('#sqlReview').hidden=true
 }
 function inspectDraft(map){
  const text=sql.value
  if(!text.trim()){clearChecks();return}
  if(checkedSQL===text&&checkedMap===map)return
  const missing=(usedRules.length?checkRules(text,usedRules):[]).filter(x=>!x.ok).map(x=>({message:'核对「'+x.name+'」的完整 IN 条件'}))
  const base=chat.base(),changed=checkSources(text,turnSources(base),base?.allowedSources)
  const original=base&&!base.manual?base.request:''
  const decisions=base&&!base.manual?checkTask(text,map,base.workspace):[]
  const checks=reviewQuery(text,{request:original,...intentFrom(original),...Object.fromEntries(
   Object.entries(base?.workspace?.criteria||{}).filter(([,value])=>value))})
  issues=[...changed,...checkSQL(text),...checks,...decisions,...checkGrounding(text,map),...checkCompositeJoins(text,map,usedJoins),...missing]
  checkedSQL=text;checkedMap=map
  $('#sqlReview').hidden=!issues.length
  const label=changed.some(it=>!it.comment)?'来源表不一致':changed.length?'说明中的表名不一致':'本地检查'
  $('#issueCount').textContent=label+' · '+issues.length+' 处待核对'
  $('#sqlIssues').innerHTML=issues.slice(0,30).map((it,i)=>{
   if(it.found)return sourceDiff(it,i,esc)
   if(!it.line)return '<div>'+esc(it.message)+'</div>'
   return '<button data-issue="'+i+'" title="定位到草稿">'+esc('第 '+it.line+' 行 · '+it.message)+'</button>'
  }).join('')
  $('#sqlReview').scrollTop=0
 }
 $('#sqlIssues').onclick=e=>{
  const b=e.target.closest('[data-issue]')
  if(!b||running)return
  const it=issues[Number(b.dataset.issue)]
  if(!it||sql.value!==checkedSQL)return
  if(b.dataset.restore&&it.edits?.length){
   sql.value=restoreSource(checkedSQL,it.edits)
   sql.oninput();search()
   $('#answer').textContent='已还原为 '+it.original+'。生成原版保留在历史会话中。'
   sql.focus();editor.sync()
   return
  }
  sql.focus();sql.setSelectionRange(it.start,it.end)
  const height=parseFloat(getComputedStyle(sql).lineHeight)
  if(height)sql.scrollTop=Math.max(0,(it.line-1)*height-sql.clientHeight/2)
 }
 $('#fixIssues').onclick=()=>{
  if(running||!issues.length||sql.value!==checkedSQL)return
  const list=issues.slice(0,8).map(it=>(it.line?'第 '+it.line+' 行 ':'')+(it.original?'使用 '+it.original:it.unexpected?'移除未指定的来源表':it.message)).join('；')
  const instruction=(issues.some(it=>it.source)?'请按指定来源表原名修正，不要沿用草稿的错误表名。':'请对照字典和口径核对并修正以下问题，')+'保留其余逻辑。'+list
  if(!request.value.includes(instruction)){
   request.value=[request.value.trim(),instruction].filter(Boolean).join('\n')
   request.oninput()
  }
  editor.collapse();request.focus()
 }
 const models=modelSettings({$,send,running:()=>running,changed(value,saved){
  settings=value
  if(isPage()&&!running)search()
  else info()
  if(saved){
   if(isPage())$('#answer').textContent='模型设置已更新。'
   else toast('模型设置已保存')
  }
 }})
 function lock(on){
  running=on;chat.setRunning(on);document.body.classList.toggle('aiBusy',on)
  $('#state').hidden=on;sql.readOnly=on;$('#generate').classList.toggle('stopButton',on);$('#modelSettings').disabled=on
  for(const el of [request,dialect,compact,$('#studioBack'),$('#expandSQL'),$('#expandRequest'),$('#writeTab'),$('#fixIssues'),$('#newChat'),$('#roundInfo'),$('#stream'),$('#setup'),$('#addRef'),$('#chatHistory')])el.disabled=on
  $('#references').inert=on
  $('#sqlReview').inert=on
  $('aside').inert=on
  $('#showPlan').disabled=on
  focusOnly.disabled=on
  if(on){editor.collapse();board.show(false)}
  updateDraft()
  if(on)$('#generate span').textContent='停止生成';else chat.badge()
 }
 function fail(text,cancel=false){
  if(pendingEvidence){
   chat.attempt(pendingEvidence.question,pendingEvidence.model,cancel?'已停止':'生成失败',pendingEvidence.workspace)
   save()
  }
  pendingEvidence=null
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
  if(failure){editor.collapse();$('#answer').textContent='请先重试保存草稿，或复制需要保留的内容。';return}
  if(!settings.url)return models.open()
  if(!val('request')){editor.collapse();$('#answer').textContent='请先填写查询需求。';request.focus();return}
  // Flush the debounced search before snapshotting the evidence for this round.
  if(searchTimer||!retrieve)search()
  const {refs,sent,joins}=plan
  // 记录自动匹配表最终保留情况，作为后续排序反馈。
  const autoTables=items.filter(x=>x.type==='表结构'&&!isFocus(x)&&isActive(x))
  persistFeedback({kept:autoTables.filter(x=>sent.has(x)).map(keyOf)})
  const id=++token
  const question=request.value,sources=specified,model=settings.model,allowed=task.allowed
  const prompt=payload(),state=workspace()
  const rules=refs.filter(x=>x.rule).map(x=>x.rule)
  submitted=false;lock(true);flow.begin(refs,dialect.value,settings.model)
  $('#answer').textContent=sql.value?'基于右侧 SQL 继续修改，结果将保存为新版本。':'生成过程中可以随时停止。'
  try{
   const ready=await flush()
   if(id!==token)return
   if(!ready){fail('草稿未保存，请先重试保存。');return}
   pendingEvidence={rules,joins,question,sources,model,workspace:state,allowed}
   submitted=true
   send('generate',{url:settings.url,model,prompt,token:id,stream:$('#stream').checked})
  }catch(e){fail(e.message)}
 }
 $('#drafts').onclick=()=>send('draftFolder')
 $('#copyAI').onclick=()=>{if(sql.value){send('copy',{text:sql.value});$('#answer').textContent='已复制草稿'}}
 $('#formatAI').onclick=async()=>{
  const text=sql.value,current=revision
  if(!text)return
  const r=await processText(text,'SQL')
  if(!running&&current===revision&&sql.value===text){
   if(r.body===text){$('#answer').textContent='已是当前格式。';return}
   flow.reset();revision=crypto.randomUUID();sql.value=r.body;save();search()
   $('#answer').textContent='已格式化草稿。'
  }
 }
 $('#archiveAI').onclick=async()=>{
  if(!val('sql'))return sql.focus()
  const current=revision,text=sql.value
  if(!await flush()||running||current!==revision||sql.value!==text||!isPage())return
  archive(text);leave()
 }
 $('#export').onclick=()=>send('export')
 $('#backups').onclick=()=>send('backups')
 $('#closeVersions').onclick=()=>versions.close()
 $('#versionList').onclick=e=>{
  const b=e.target.closest('[data-recover]')
  if(b){b.disabled=true;send('restore',{i:Number(b.dataset.recover)})}
 }
 function receive(kind,data){
  if(models.receive(kind,data))return true
  switch(kind){
   case 'generation':
    if(!running||data.token!==token)break
    if(data.kind==='phase')flow.network(data.value)
    else if(data.kind==='preview')flow.preview(data.value.replace(/^```[^\n]*\n?/,'').replace(/```\s*$/,''))
    else return receive(data.kind,data.value)
    break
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
   case 'draft':request.value=data.request||'';sql.value=data.sql||'';dialect.value=data.dialect||'Vertica';reset(data.workspace);$('#state').textContent='已载入本地草稿';search();break
   case 'draftSaved':
    confirmed=Math.max(confirmed,data)
    if(confirmed===seq&&!draftTimer){failure=false;$('#saveRecovery').hidden=true;$('#state').textContent='已保存到本机';waiters.splice(0).forEach(f=>f(true))}
    break
   case 'draftError':
    editor.collapse();failure=true;$('#saveRecovery').hidden=false;$('#state').textContent='保存失败';$('#answer').textContent=data+' 请先复制草稿。';waiters.splice(0).forEach(f=>f(false));break
   case 'generated':
    const generated=(data.match(/```[^\n]*\n([\s\S]*?)```/)?.[1]??data).trim()
    if(!generated){fail('未收到 SQL，已保留原草稿。');break}
    lock(false);revision=crypto.randomUUID();preserve=true
    const evidence=pendingEvidence
    usedRules=evidence?.rules||[];usedJoins=evidence?.joins||[];pendingEvidence=null
    clearChecks();chat.completed(generated,evidence?.model||settings.model,evidence?.question,evidence?.sources,evidence?.workspace,evidence?.allowed);save()
    const changed=issues.some(it=>it.source)
    flow.complete(sql.value,changed);sql.scrollTop=sql.scrollLeft=0;editor.sync()
    $('#answer').textContent=/\b(delete|drop|insert|update|alter|truncate|merge|create)\b/i.test(sql.value)?'包含潜在写操作，请仔细核对。应用不会执行。':'请核对表名、字段和统计口径。未连接数据库。'
    if(!issues.length&&usedRules.length){
     const matched=checkRules(sql.value,usedRules).filter(x=>x.ok)
     if(matched.length)$('#answer').textContent='已核对 '+matched.length+' 条 IN 口径。'+$('#answer').textContent
    }
    if(!isPage())toast(changed?'生成的 SQL 来源表与输入不一致，请核对':'SQL 已生成，可在 AI 写 SQL 中查看')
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
 function addSources({tables=[],datasets=[],fields=[]}){
  if(running){toast('请等待当前生成结束');return}
  const {map,rows}=library(),choices=board.selection().fields
  const available=new Set(rows.filter(isDataset).map(r=>r.id||r.name))
  for(const name of tables){
   const key=name.toLowerCase(),e=map.get(key)
   if(e&&!e.dropped){manual.add(key);off.delete(key)}
  }
  for(const id of datasets)if(available.has(id)){
   pinnedDatasets.add(id);off.delete(datasetKey(id))
  }
  for(const {table,name} of fields){
   const key=table.toLowerCase(),e=map.get(key)
   if(!e||e.dropped)continue
   const matched=fieldList(e,map).find(f=>f.name.toLowerCase()===name.toLowerCase())
   if(!matched)continue
   manual.add(key);off.delete(key)
   if(!choices.some(f=>f.table===e.name&&f.name===matched.name))choices.push({table:e.name,name:matched.name})
  }
  editor.collapse();board.show(true);queueDraft();showPage('write',true)
 }
 return {receive,flush,collapse:editor.collapse,addSources,
  async useTable(name){
   if(running){toast('请等待当前生成结束');return}
   const current=revision
   if(!await flush()||running||current!==revision)return
   chat.start('','');addSources({tables:[name]})
  },
  useRule(id){
   off.delete(ruleKey(id));pinnedRules.add(id)
   queueDraft();showPage('write',true)
  },
  refreshReferences(){
   refreshPicker();retrieve=null;draftMap=null;checkedMap=null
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
  async modify(text,label){
   if(running)return false
   const current=revision
   if(!await flush()||running||current!==revision)return false
   chat.start(text,label);showPage('write',true);return true
  },
  history(){versions.showModal();send('history')}}
}
