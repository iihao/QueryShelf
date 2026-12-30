import {createLineageView} from './lineageView.js'
import {findRenameSource,setTableComment} from './tableComment.js'
import {tagSuggestions,isDDL} from './library.js'
import {createShelf} from './shelf.js'
import {tagEditor} from './tags.js'
import {renderMarkdown,renderHTML} from './preview.js'
import {checkSQL} from './sqlcheck.js'
import {inputForPaste,markdownTables} from './mdtables.js'
import {standards} from './standards.js'
import {enumEditor} from './enums.js'
import {studio} from './studio.js'
import {isDataset} from './retrieve.js'
import {selectedSources,updateSelection} from './sourceSelection.js'
import {createTeam} from './team.js'
import {trashPage as trashPageHTML,systemTrash} from './trash.js'
import {creatorLabel} from './teamCore.js'
import {analyze,catalog,dictionaryEntry,planSQLSplit,sqlStatementCount,lineageDirective} from './catalog.js'
import {explorer,exportContext,tablesPage} from './views.js'
const library='全部片段',aiPage='AI 写 SQL',trashPage='回收站',modes=['数据血缘','数据字典'],sections=[...modes,'数据表','标准口径','共享码表','回收站']
const teamPage='团队同步'
sections.push(teamPage)
let map=new Map(),catalogRows=[],edge='',lineage={},tableState={},explorerState={},tableIndexes=new Map(),dictionaryCount=0
let panel='links',deleteTarget=null
const trail=[]
function refresh(){
 catalogRows=team.mergedRows(rows)
 map=catalog(catalogRows,team.mergedLineage(lineage))
 const counts=new Map([...map.values()].map(e=>[e.name,new Set([...e.docs,...e.sql]).size]))
 tabs=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a))
 tableIndexes=new Map(tabs.map((name,i)=>[name.toLowerCase(),i]))
 dictionaryCount=[...map.values()].filter(e=>e.docs.size).length
 shelf.refresh(rows,map)
 notes.attach(map);ai.refreshReferences()
}
function remember(){
 trail.push({mode:filter,table,edge,id,original,q:$('#search').value,
  columns:filter==='数据字典'?{field:explorerState.field,fieldQuery:explorerState.fieldQuery,allFields:explorerState.allFields}:null,
  aiView:filter===aiPage?ai.view():null,
  graph:filter==='数据血缘'?diagram.snapshot():null,
  view:filter===library?shelf.snapshot():null,
  top:$('.explore')?.scrollTop||0,tree:$('article.objects')?.scrollTop||0})
 if(trail.length>30)trail.shift()
}
function goBack(){
 if(document.body.classList.contains('aiBusy'))return
 const prev=trail.pop()
 if(!prev)return
 if(prev.aiView){filter=aiPage;$('#studio').dataset.view=prev.aiView;$('#search').value=prev.q;render();return}
 filter=prev.mode;table=prev.table;edge=prev.edge;id=prev.id;original=prev.original
 if(prev.graph)diagram.restore(prev.graph)
 if(prev.view)shelf.restore(prev.view)
 $('#search').value=prev.q
 explorerState.reveal=true
 explorerState.restore=prev.columns
 render()
 if($('.explore'))$('.explore').scrollTop=prev.top
 if($('article.objects'))$('article.objects').scrollTop=prev.tree
 if(prev.view&&$('.resultsScroll'))$('.resultsScroll').scrollTop=prev.view.scroll
}
function showAI(view='write',push=false){
 if(push)remember();else trail.length=0
 filter=aiPage;table='';edge='';id='';original=false
 $('#search').value='';$('#search').blur()
 shelf.stopPicking();diagram.reset()
 $('#studio').dataset.view=view==='history'?'history':'write'
 render()
}
function leaveAI(){if(trail.length)goBack();else navigate(library)}
function addDatasets(selected){
 if(!selected.length)return toast('请选择含查询的 SQL 数据集')
 // A shared row may shadow the local version in the model's catalog.
 // Never pass a reference to a different query than the user selected.
 const available=new Map(catalogRows.map(row=>[row.id||row.name,row]))
 const datasets=[]
 for(const item of selected){
  const key=item.id||item.name,source=available.get(key)
  if(!source||(source.raw||source.body)!==(item.raw||item.body))
   return toast('「'+item.name+'」在当前资料库中的版本不同，请先核对团队同步')
  datasets.push(key)
 }
 return ai.addSources({datasets})
}
function navigate(mode,name='',push=false,q='',queryId='',field){
 if(push)remember();else trail.length=0
 filter=sections.includes(mode)?mode:library
 table=name;edge='';id='';original=false
 $('#search').value=q;$('#search').blur()
 if(filter===library)shelf.select(mode)
 else shelf.stopPicking()
 if(filter==='数据表')tableState={}
 if(filter==='数据血缘')diagram.reset(queryId,!!push&&document.body.classList.contains('fullLineage'))
 if(modes.includes(filter))explorerState.reveal=true
 explorerState.restore=field==null?null:{field:Number(field)}
 render()
 $('article .current')?.scrollIntoView({block:'nearest'})
 if(!push&&$('.tablesPage'))$('.tablesPage').scrollTop=0
}
import {processText,detect} from './process.js'
import {createIcons,Tag,Sparkles,Settings,X,History,Pencil,BookOpen,Workflow,Layers,Search,ClipboardPlus,Inbox,Star,Database,FileText,CodeXml,Braces,FolderOpen,Copy,Trash2,Table2,Lightbulb,ArrowRight,Check,ChevronRight,Hash,Download,Upload,Tags,Bookmark,ChevronDown,ChevronUp,ArrowDownWideNarrow,ListFilter,ArrowLeft,ListCollapse,List,FileCode2,PanelLeft,LocateFixed,Scan,Maximize2,Minimize2,Minus,Plus,Network,Users,Info} from 'lucide'
import hl from 'highlight.js/lib/core'
import sql from 'highlight.js/lib/languages/sql'
import json from 'highlight.js/lib/languages/json'
import xml from 'highlight.js/lib/languages/xml'
import markdown from 'highlight.js/lib/languages/markdown'
for(const [k,v] of Object.entries({SQL:sql,JSON:json,MD:markdown,HTML:xml}))hl.registerLanguage(k.toLowerCase(),v)
const icons=()=>createIcons({icons:{Tag,Sparkles,Settings,X,History,Pencil,BookOpen,Workflow,Layers,Search,ClipboardPlus,Inbox,Star,Database,FileText,CodeXml,Download,Braces,FolderOpen,Copy,Trash2,Table2,Lightbulb,ArrowRight,Check,ChevronRight,Hash,Upload,Tags,Bookmark,ChevronDown,ChevronUp,ArrowDownWideNarrow,ListFilter,ArrowLeft,ListCollapse,List,FileCode2,PanelLeft,LocateFixed,Scan,Maximize2,Minimize2,Minus,Plus,Network,Users,Info}})
const $=s=>document.querySelector(s)
const desktop=window.queryShelf
const send=(op,args={})=>desktop?desktop.send({op,...args}):window.webkit.messageHandlers.host.postMessage({op,...args})
const shortcut=desktop?'Ctrl+':'⌘ '
if(desktop){
 $('#generateKey').textContent='Ctrl ↵'
 $('header kbd').textContent=shortcut+'F'
 $('#paste small').textContent=shortcut+'V'
 $('label[for="remember"]').textContent='使用 Windows 加密保存'
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon=n=>'<i data-lucide="'+n+'"></i>'
const types={SQL:'database',MD:'file-text',HTML:'code-xml',JSON:'braces'}
function kindFromName(name){const ext=String(name||'').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];return {md:'MD',markdown:'MD',sql:'SQL',html:'HTML',htm:'HTML',json:'JSON'}[ext]||''}
const badge=k=>'<b class="'+k+'">'+k+'</b>'
let rows=[],trashRows=[],restoredTrashId='',filter='全部片段',table='',id='',original=false,showLines=true,timer,pending=false,queue=[],tabs=[],visible=[],active
const dateFormat=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const date=t=>dateFormat.format(t)
const diagram=createLineageView({$,esc,icon,icons,date,render,edit:openLineage,focusTable:name=>navigate('数据血缘',name,true)})
const shelf=createShelf({$,esc,icon,badge,toast,send})
function toast(msg){clearTimeout(timer);$('output').hidden=false;$('output').textContent=msg;timer=setTimeout(()=>$('output').hidden=true,3200)}
const team=createTeam({$,send,esc,toast,icon,editLineage:openLineage,localRows:()=>rows,personalLineage:()=>lineage,onChange:changed=>{if(changed)refresh();if(!editing)render()}})
function select(r){
 const entry=dictionaryEntry(map,r.analysis)
 if(entry)return navigate('数据字典',entry.name)
 trail.length=0;edge='';$('#search').blur();filter=library;table=''
 shelf.apply(isDDL(r)?{kind:'SQL',ddl:'include'}:{});id=r.id;original=false;render(true)
}
let inFlight=null,awaitingDelete=null
function splitGroupName(text,parts,fallback){
 const head=String(text||'').trim().match(/^--\s*(.+)/)?.[1]||String(text||'').trim().match(/^\/\*+\s*([^\n*]+)/)?.[1]
 const name=(head||fallback||parts[0].name.replace(/（\d+ 条）$/,'')+' 等 '+parts.length+' 组').trim()
 return name.slice(0,120)
}
function enqueueParts(parts,{groupName,tags,star,deleteId,manual,front}={}){
 const group=crypto.randomUUID()
 const batch={total:parts.length,remaining:parts.length,saved:0,skipped:0,failed:0,first:null,error:'',deleteId:deleteId||null,manual:!!manual}
 const jobs=parts.map((part,i)=>[part.text,'SQL','',{splitPart:true,name:part.name,group,groupName,groupIndex:i+1,groupTotal:parts.length,tags:tags?[...tags]:undefined,star:!!star,batch}])
 if(front)queue.unshift(...jobs);else queue.push(...jobs)
 pump()
 return batch
}
function batchSummary(batch,deleted){
 if(batch.saved&&!batch.failed)return '已拆分为 '+batch.saved+' 条归档'+(batch.skipped?'，'+batch.skipped+' 条已存在跳过':'')+(deleted?'，原片段已移入回收站':'')
 if(batch.saved||batch.skipped){
  if(batch.failed)return '已保存 '+batch.saved+' 条'+(batch.skipped?'，跳过 '+batch.skipped+' 条已存在':'')+'，'+batch.failed+' 条失败'+(batch.manual?'，原片段已保留，可重试':'')+(batch.error?'：'+batch.error:'')
  return '已找到相同片段，未重复保存（'+batch.skipped+' 条）'+(deleted?'，原片段已移入回收站':'')
 }
 return '拆分归档失败'+(batch.manual?'，原片段已保留，可重试':'')+(batch.error?'：'+batch.error:'')
}
function batchDone(batch,outcome,row,error){
 batch.remaining--
 if(outcome==='saved'){batch.saved++;batch.first??=row}
 else if(outcome==='skipped'){batch.skipped++;batch.first??=row}
 else{batch.failed++;if(error&&!batch.error)batch.error=String(error)}
 if(batch.remaining>0)return
 if(batch.deleteId&&!batch.failed&&(batch.saved||batch.skipped)){
  awaitingDelete={batch,summary:batchSummary(batch,true)}
  pending=true
  send('delete',{id:batch.deleteId})
  return
 }
 toast(batchSummary(batch,false))
 if(batch.first)select(batch.first)
}
async function pump(){
 if(pending||!queue.length)return
 pending=true
 const [text,k,converted,meta]=queue.shift()
 // 多条完整查询按组归档，保留拆分组标识。
 if(!meta?.splitPart&&(k==='SQL'||(!k&&detect(text)==='SQL'))){
  let parts=null
  try{parts=planSQLSplit(text)}catch{parts=null}
  if(parts&&parts.length>1){
   pending=false
   enqueueParts(parts,{groupName:splitGroupName(text,parts),front:true})
   return
  }
 }
 inFlight={meta,batch:meta?.batch}
 try{
  const row=await processText(text,k||detect(text),converted)
  if(row.kind==='SQL'){
   const a=analyze(text)
   if(a.defs.length){row.ddl=true;row.name=a.defs[0].action.toUpperCase()+' · '+a.defs[0].name+(a.defs.length>1?' 等 '+a.defs.length+' 个定义':'')}
   else if(a.datasets.length>1)row.name+=' 等 '+a.datasets.length+' 条语句'
  }
  if(meta?.splitPart){
   row.name=meta.name
   row.group=meta.group;row.groupName=meta.groupName;row.groupIndex=meta.groupIndex;row.groupTotal=meta.groupTotal
   if(meta.tags&&!isDDL(row))row.tags=[...meta.tags]
   if(meta.star)row.star=true
  }
  if(meta?.upload){
   const base=String(meta.name||'').replace(/\.[^.]+$/,'').trim()
   if(base)row.name=base.slice(0,60)
  }
  if(!row.createdBy){const creator=team.currentCreator();if(creator)row.createdBy=creator}
  const found=rows.find(r=>r.kind===row.kind&&(r.key===row.key||r.body===text||r.raw===text))
  if(found){
   const batch=inFlight.batch;inFlight=null;pending=false
   if(batch)batchDone(batch,'skipped',found)
   else{select(found);toast('已找到相同片段，未重复保存')}
   pump()
  }else send('save',{row})
 }catch(e){
  const batch=inFlight?.batch;inFlight=null;pending=false
  if(batch)batchDone(batch,'failed',null,e.message)
  else toast(e.message)
  pump()
 }
}
window.receive=(kind,data)=>{
 if(kind==='shelfPreferences'){shelf.preferences(data);return}
 if(kind==='trash'){
  trashRows=Array.isArray(data)?data:[]
  if(filter===trashPage&&!editing)render()
  else if($('nav')){sidebar();icons()}
  return
 }
 if(kind==='trashError'){toast(String(data));return}
 if(kind==='restoredTrash'){
  restoredTrashId=String(data||'')
  const found=rows.find(r=>r.id===restoredTrashId)
  if(found){restoredTrashId='';select(found)}
  return
 }
 if(team.receive(kind,data))return
 if(kind==='lineage'){
  lineage=(data&&typeof data.rows==='object'&&data.rows)||{}
  refresh();return
 }
 if(kind==='lineageSaved'){
  if(filter==='数据血缘')diagram.reset(diagram.queryId,diagram.wideOpen)
  lineage=(data&&typeof data.rows==='object'&&data.rows)||{}
  refresh();render()
  const reply=lineageReply;lineageReply=null
  if(reply)reply({ok:true});else toast('血缘关系已保存')
  return
 }
 if(kind==='lineageError'){
  const reply=lineageReply;lineageReply=null
  if(reply)reply({ok:false,error:String(data)});else toast(String(data))
  return
 }
 if(kind==='openTrash'){navigate(trashPage);return}
 if(kind==='openAI'){showAI('write');return}
 if(kind==='openChats'){showAI('history');return}
 if(kind==='openLineage'){navigate('数据血缘');return}
 if(kind==='openRules'){navigate('标准口径');return}
 if(standardsUI.receive(kind,data)){
  if(kind==='rules'||kind==='rulesSaved')ai.refreshReferences()
  return
 }
 if(kind==='openBooks'){navigate('共享码表');return}
 if(kind==='openDictionary'){navigate('数据字典');return}
 if(notes.receive(kind,data)||ai.receive(kind,data))return
 if(kind==='edited'||kind==='editError'){replyEdit({kind,data});return}
 if(kind==='tagError'){tagUI.finish(data);return}
 if(kind==='tagged'){
  const updates=new Map((Array.isArray(data?.rows)?data.rows:[data]).map(row=>[row.id,row]))
  rows=rows.map(r=>updates.get(r.id)||r)
  if(tagUI.finish())shelf.stopPicking()
  refresh()
  render();return
 }
 if(kind==='paste'){
  const payload=inputForPaste(typeof data==='string'?data:data.text,typeof data==='string'?'':data.html,$('header select').value)
  data=payload.text
  if(!data.trim())return toast('剪贴板中没有文本')
  queue.push([data,payload.kind,payload.converted]);pump()
 }else if(kind==='upload'){
  const files=Array.isArray(data)?data:[]
  let added=0
  for(const f of files){
   const text=typeof f?.text==='string'?f.text:''
   const name=String(f?.name||'')
   if(!text.trim()){toast('已跳过空文件：'+name);continue}
   queue.push([text,kindFromName(name),'',{upload:true,name}]);added++
  }
  if(added)pump()
 }else if(kind==='loaded'||kind==='changed'){
  rows=data.sort((a,b)=>b.time-a.time);refresh()
  if(kind==='changed'&&awaitingDelete){
   const {batch,summary}=awaitingDelete;awaitingDelete=null;pending=false
   const first=batch.first&&rows.find(r=>r.id===batch.first.id)
   if(first)select(first);else render()
   toast(summary);pump();return
  }
  const restored=restoredTrashId&&rows.find(r=>r.id===restoredTrashId)
  if(restored){restoredTrashId='';select(restored);return}
  render()
 }
 else if(kind==='saved'){
  rows.unshift(data);refresh()
  const batch=inFlight?.batch;inFlight=null;pending=false
  if(batch)batchDone(batch,'saved',data)
  else{select(data);toast(dictionaryEntry(map,data.analysis)?'已归档到数据字典':'已保存到 '+data.kind+' 文件夹')}
  pump()
 }
 else if(kind==='savedBatch'){
  const added=Array.isArray(data)?data.filter(r=>r&&r.id):[]
  if(!added.length){toast('没有保存新片段');return}
  rows=[...added,...rows].sort((a,b)=>(b.time||0)-(a.time||0))
  refresh();render()
  toast('已加入 '+added.length+' 条到我的片段')
 }
 else{
  if(kind==='error'&&awaitingDelete){
   const {batch}=awaitingDelete;awaitingDelete=null;pending=false
   toast('拆分已保存 '+batch.saved+' 条，但移入回收站失败，原片段已保留：'+data)
   const first=batch.first&&rows.find(r=>r.id===batch.first.id)
   if(first)select(first)
   pump();return
  }
  const batch=kind==='error'?inFlight?.batch:null
  if(kind==='error'){inFlight=null;pending=false}
  if(batch)batchDone(batch,'failed',null,data)
  else toast(data)
  if(kind==='error')pump()
 }
}
const splitCache=new WeakMap()
function splitInfo(r){
 if(r.kind!=='SQL')return null
 const cached=splitCache.get(r)
 if(cached&&cached.raw===r.raw)return cached.info
 const parts=planSQLSplit(r.raw)||[]
 const total=sqlStatementCount(r.raw)
 const info={total,parts,available:parts.length>=2,label:'拆分查询（'+parts.length+' 条）'}
 splitCache.set(r,{raw:r.raw,info})
 return info
}
function splitButton(r){
 const info=splitInfo(r)
 return info?.available?'<button id="splitSQL" title="按完整 SELECT / CTE 查询拆分，每个查询一条；DDL、COMMENT 等其他语句不单独拆">'+icon('layers')+info.label+'</button>':''
}
const demo='-- 每日订单收入\ninsert into ads.daily_revenue select o.dt, c.region, sum(o.amount) as revenue from dwd.orders o join dim.customers c on o.customer_id=c.id where o.status = \'paid\' group by o.dt, c.region;'
function sidebar(){
 const current=filter===library?shelf.key:filter
 const onAI=filter===aiPage,aiView=$('#studio').dataset.view==='history'?'history':'write'
 const nav=(key,n,count,label=key)=>'<button class="nav '+(current===key?'on':'')+'" data-filter="'+esc(key)+'" title="'+esc(label)+'">'+icon(n)+'<span>'+esc(label)+'</span><small>'+count+'</small></button>'
 const {pinned,tagList}=shelf.sidebar(nav)
 const oldNav=$('nav')?.scrollTop||0
 const regular=rows.filter(r=>!isDDL(r))
 const archive=nav(library,'inbox',regular.length)+nav('我的收藏','star',regular.filter(r=>r.star).length)+nav('未打标签','tags',regular.filter(r=>!r.tags?.length).length)+nav(trashPage,'trash-2',trashRows.length)
 const data=nav('数据血缘','workflow',tabs.length)+nav('数据表','table-2',tabs.length)+nav('数据字典','book-open',dictionaryCount)+nav('共享码表','layers',notes.count())+nav('标准口径','file-text',standardsUI.list().length)
 const teamNav=nav(teamPage,'users',team.count())
 $('aside').innerHTML='<strong><img class="brandMark" src="Brand.png" alt="">QueryShelf</strong>'+
  '<nav><button class="nav aiLaunch'+(onAI&&aiView==='write'?' on':'')+'" id="writeSQL"'+(onAI&&aiView==='write'?' aria-current="page"':'')+'>'+icon('sparkles')+'AI 写 SQL</button><button class="nav'+(onAI&&aiView==='history'?' on':'')+'" id="showChats"'+(onAI&&aiView==='history'?' aria-current="page"':'')+'>'+icon('history')+'历史会话</button>'+
  '<h5>资料库</h5>'+archive+pinned+'<h5>数据管理</h5>'+data+'<h5>团队协作</h5>'+teamNav+tagList+'</nav>'+
  '<div class="navFoot"><button class="nav" id="modelSettings">'+icon('settings')+'模型设置</button><button class="nav" id="history">'+icon('history')+'版本与恢复</button><button id="folder">'+icon('folder-open')+'打开本地目录</button></div>'
 $('nav').scrollTop=oldNav
}
function updateList(){
 if(!$('.shelf'))return render()
 const list=shelf.list(id)
 $('.shelf').outerHTML=list.html
 $('.resultsScroll').scrollTop=list.scroll
 icons()
}
function related(r,syntax){
 const sql=r.kind==='SQL'
 const option=(key,name,n)=>'<button data-panel="'+key+'" class="'+(panel===key?'open':'')+'" aria-expanded="'+(panel===key)+'">'+name+'<small>'+n+'</small></button>'
 const tabsHTML=(sql?option('links','关联表',r.refs.length)+option('syntax','语法检查',syntax.length||icon('check')):'')+option('tips','优化建议',r.tips.length)
 let content='',lineageControl=''
 if(sql){
  const spec=team.mergedLineage(lineage)[r.id]
  const mode=spec?'手动配置':lineageDirective(r.raw)?'注释指令':'自动解析'
  const graphButton=r.refs.length?'<button id="sqlDiagram" title="查看这条 SQL 的血缘图">'+icon('network')+'血缘图</button>':''
  lineageControl=graphButton+'<button data-lineage-edit="'+esc(r.id)+'" title="ETL 上下游 · '+mode+'">'+icon('workflow')+(mode==='自动解析'?'设置上下游':mode+' · 上下游')+'</button>'
  if(panel==='links'){
   const links=r.refs.map(ref=>{
    const idx=tableIndexes.get(ref.name.toLowerCase()),e=map.get(ref.name.toLowerCase())
    const name=e?.chineseName||e?.comment||''
    const label=(ref.definition?'定义':ref.write?'写入':'读取')+' · '+ref.name
    if(idx==null)return '<small>'+esc(label)+'</small>'
    return '<button data-table="'+idx+'" title="'+esc(name?name+' · ':'')+'查看血缘">'+esc(label)+'</button>'
   }).join('')
   const reset=spec?'<button data-lineage-clear="'+esc(r.id)+'">'+(team.hasLineage(r.id)?'移除团队手动血缘':'恢复自动识别')+'</button>':''
   content='<div class="tags">'+(links||'<small>未识别到数据表</small>')+reset+'</div>'
  }
  if(panel==='syntax')content=syntax.length?'<div class="issueList">'+syntax.map((x,i)=>'<button data-issue="'+i+'" title="点击定位">第 '+x.line+' 行 '+x.col+' 列 · '+esc(x.message)+'</button>').join('')+'</div>':'<p class="checkOk">未发现常见语法或格式问题。</p>'
 }
 if(panel==='tips')content=(r.tips.length?r.tips:['当前规则未发现明显问题。']).map(s=>'<p>'+esc(s)+'</p>').join('')
 return '<div class="metaBar">'+tabsHTML+lineageControl+'</div>'+(content?'<div class="meta">'+content+'</div>':'')
}
function render(reveal=false){
 diagram.off()
 const onAI=filter===aiPage
 $('main').classList.toggle('aiMode',onAI)
 $('#studio').hidden=!onAI
 $('section').hidden=onAI
 sidebar()
 const prev=trail.at(-1)
 $('#back').hidden=!prev
 $('#back').title='返回'+(prev?.mode||'')
 $('main').classList.toggle('aiHasBack',onAI&&!!prev)
 if(onAI){ai.enter();icons();return}
 const q=$('#search').value.toLowerCase().trim()
 $('#search').placeholder=modes.includes(filter)?'搜索表名、字段或注释':'搜索标题、标签、表名或正文'
 if(filter===teamPage){
  $('#search').placeholder='搜索当前页的片段、文件或提交'
  const pageTop=$('.teamPage')?.scrollTop||0,pickTop=$('.teamPickList')?.scrollTop||0,reviewTop=$('.reviewRows')?.scrollTop||0
  $('section').innerHTML=team.page(q);icons()
  $('.teamPage').scrollTop=pageTop
  if($('.teamPickList'))$('.teamPickList').scrollTop=pickTop
  if($('.reviewRows'))$('.reviewRows').scrollTop=reviewTop
  return
 }
 if(filter===trashPage){
  $('#search').placeholder='搜索回收站中的标题、文件名或正文'
  const offset=$('.trashPage')?.scrollTop||0
  $('section').innerHTML=trashPageHTML({rows:trashRows,q,esc,icon,date})
  if($('.trashPage'))$('.trashPage').scrollTop=offset
  icons();return
 }
 if(filter==='标准口径'){
  $('#search').placeholder='搜索口径、同义词或 SQL 条件'
  $('section').innerHTML=standardsUI.page(id,q);icons();return
 }
 if(filter==='共享码表'){
  $('#search').placeholder='搜索码表、编码或中文含义'
  $('section').innerHTML=notes.page(id,q);icons();return
 }
 if(filter==='数据表'){
  $('#search').placeholder='搜索表、字段、注释或码值'
  const offset=$('.tablesPage')?.scrollTop||0
  $('section').innerHTML=tablesPage({map,tabs,q,esc,icon,state:tableState})
  $('.tablesPage').scrollTop=offset
  icons();return
 }
 if(modes.includes(filter)){
  if(filter==='数据字典')$('#search').placeholder='搜索表、字段、注释或码值'
  const scroll=$('article.objects')?.scrollTop||0
  const mergedRows=team.mergedRows(rows),mergedLineage=team.mergedLineage(lineage)
  const visualize=diagram.simple?null:params=>diagram.graph({...params,tabs,map,rows:mergedRows,lineage:mergedLineage,q})
  let mount
  $('section').innerHTML=explorer({map,tabs,mode:filter,table,q,edge,esc,icon,date,rows:mergedRows,state:explorerState,visualize,
   onMount:fn=>{mount=fn}})
  if($('.lnPage')){table=diagram.name;diagram.mount()}
  if(filter==='数据字典'&&$('.catalogDetail'))table=explorerState.current
  if($('article'))$('article').scrollTop=scroll
  icons()
  mount?.($('.catalogDetail'))
  return
 }
 visible=shelf.prepare()
 active=visible.find(r=>r.id===id)||visible[0]
 const list=shelf.list(active?.id,reveal)
 if(!active){
  const untagged=shelf.key==='未打标签'&&Object.keys(shelf.filters).length===1
  const starred=shelf.key==='我的收藏'&&Object.keys(shelf.filters).length===1
  const hiddenDDL=shelf.hasHiddenDDL()
  const title=hiddenDDL?'匹配的片段都是 DDL':untagged?'所有片段都已打标签':starred?'还没有收藏':'没有匹配的片段'
  const hint=hiddenDDL?'DDL 默认隐藏，可在筛选中选择「包含 DDL」。':untagged?'新归档的未标记片段会出现在这里。':starred?'在片段详情点击星标，方便以后查找。':'可以调整关键词或筛选条件。'
  $('section').innerHTML=(rows.length?list.html:'')+'<div class="empty"><div class="hero">'+(rows.length?'<em>'+icon(untagged?'check':starred?'star':'search')+'</em>':'<img class="brandMark" src="Brand.png" alt="">')+'<h1>'+(rows.length?title:'把常用查询，放在手边')+'</h1><p>'+(rows.length?hint:'复制一段文本，按 '+shortcut+'V 自动识别、格式化并保存。')+'</p>'+(hiddenDDL?'<button data-shelf="includeDDL">包含 DDL</button>':rows.length?'<button data-filter="全部片段">查看全部片段</button>':'<div class="badges">'+Object.keys(types).map(badge).join('')+'</div><button id="demo">'+icon('database')+'归档一条示例 SQL '+icon('arrow-right')+'</button>')+'</div></div>'
 }else{
 id=active.id
 const r=active,body=original?r.raw:r.body
 const code=body.length>100000?esc(body):hl.highlight(body,{language:r.kind}).value
 const editingNow=editing&&current&&r.id===current.id
 const areaTag='<textarea id="editArea" spellcheck="false" autocorrect="off" autocapitalize="off" wrap="off" aria-label="编辑文件内容">'+esc(body)+'</textarea>'
 const editHTML='<div class="detail editing"><div class="inlineEditor" id="inlineEditor"><div class="editHead"><input id="editName" spellcheck="false" aria-label="文件名" value="'+esc(r.file.replace(/\.[^.]+$/,''))+'"><small id="editExt">.'+esc(r.kind.toLowerCase())+'</small><button id="editFinish" class="primary">完成</button></div>'+(r.kind==='SQL'||r.kind==='JSON'?'<div class="codeEdit"><pre id="editHL" class="hlLayer" aria-hidden="true"><code></code></pre>'+areaTag+'</div>':areaTag)+'<div class="editFoot"><small id="editStatus">修改后自动保存 · '+shortcut+'S 立即保存</small><button id="editDiscard" hidden>放弃未保存修改</button><button id="editBeautify">格式化</button></div></div></div>'
 const doc=r.kind==='MD'||r.kind==='HTML'
 const linesBtn=r.kind==='SQL'?'<button id="toggleLines" class="lineToggle'+(showLines?' on':'')+'" title="'+(showLines?'隐藏行号':'显示行号')+'" aria-label="显示或隐藏行号" aria-pressed="'+(showLines?'true':'false')+'">'+icon('hash')+'</button>':''
 const switches=doc?'<div><span class="chosen">预览</span></div>':'<div><button id="pretty" class="'+(!original?'chosen':'')+'">格式化</button><button id="raw" class="'+(original?'chosen':'')+'">原文</button></div>'+linesBtn
 const plainCode='<pre><code'+(r.kind==='SQL'?' id="sqlCode"':'')+'>'+code+'</code></pre>'
 const codeView=r.kind==='SQL'?'<div class="codeBlock" id="codeBlock">'+(showLines?'<div class="lineGutter" id="lineGutter" aria-hidden="true">'+Array.from({length:body.replace(/\r?\n$/,'').split('\n').length},(_,i)=>i+1).join('\n')+'</div>':'')+plainCode+'</div>':plainCode
 const view=doc?'<div class="docPreview '+(r.kind==='MD'?'mdPreview':'htmlPreview')+'">'+(r.kind==='MD'?renderMarkdown(body):renderHTML(body,esc))+'</div>':codeView
 const syntax=r.kind==='SQL'?checkSQL(body):[]
 const star='<button id="star" title="'+(r.star?'取消收藏':'收藏')+'" class="'+(r.star?'gold':'')+'">'+icon('star')+'</button>'
 const publishBtn=team.configured()?'<button id="teamPublish" title="加入共享清单，预览后再发布">'+icon('upload')+'发布到团队</button>':''
 const actions='<button id="edit" title="编辑内容与文件名">'+icon('pencil')+'编辑</button>'+(r.kind==='SQL'?'<button id="aiModify" title="调用 AI 按需求修改此 SQL">'+icon('sparkles')+'AI 修改</button>':'')+splitButton(r)+publishBtn
 const more='<button id="show" title="打开所在文件夹">'+icon('folder-open')+'</button><button id="delete" title="移除">'+icon('trash-2')+'</button>'
 const info='<div class="fileInfo"><span title="'+esc(r.file)+'">'+esc(r.file)+'</span> · '+body.split('\n').length+' 行'+(r.createdBy?'<span title="创建人"> · 创建人 '+esc(creatorLabel(r.createdBy))+'</span>':'')+(r.group&&r.groupTotal>1?'<span title="'+esc(r.groupName||'')+'"> · 同组 '+r.groupIndex+'/'+r.groupTotal+'</span>':'')+'</div>'
 const suggestions=tagSuggestions(r,map).map(({tag,count,name})=>'<button data-suggest="'+esc(tag)+'" title="'+esc('有 '+count+' 条关联片段使用此标签，关联表包括 '+name+'。点击后可确认。')+'">'+icon('tag')+esc(tag)+'</button>').join('')
 const fileTags=isDDL(r)?'':'<div class="fileTags"><button id="fileTags">'+icon('tag')+(r.tags?.length?'管理标签':'添加标签')+'</button>'+(r.tags||[]).map(t=>'<button data-filter="#'+esc(t)+'">#'+esc(t)+'</button>').join('')+(suggestions?'<small>同表建议</small>'+suggestions:'')+'</div>'
 const add=isDataset(r)?'<button id="addDataset" title="将此数据集加入当前 AI 会话，保留已有需求和 SQL">'+icon('plus')+'加入 AI</button>':''
 const top='<div class="heading"><h2 title="'+esc(r.name)+'">'+esc(r.name)+'</h2>'+add+star+more+'</div>'+info+fileTags
 const toolbar='<div class="tools">'+switches+actions+'<button id="copy">'+icon('copy')+'复制</button></div>'
 $('section').innerHTML=list.html+(editingNow?editHTML:'<div class="detail">'+top+toolbar+view+related(r,syntax)+'</div>')
 $('.resultsScroll').scrollTop=list.scroll
 if(reveal)$('.shelfRow.selected')?.scrollIntoView({block:'nearest'})
 if(editingNow){
  const a=$('#editArea'),n=$('#editName')
  a.oninput=()=>{dirty();paintEdit()}
  n.oninput=dirty
  if($('#editHL')){paintEdit();a.onscroll=()=>{const h=$('#editHL');h.scrollTop=a.scrollTop;h.scrollLeft=a.scrollLeft}}
 }else if(r.kind==='SQL'&&syntax.length&&$('#sqlCode'))markIssues($('#sqlCode'),syntax)
 if(r.kind==='SQL'&&!editingNow){
  const pre=$('#codeBlock')?.querySelector('pre'),gutter=$('#lineGutter')
  if(pre&&gutter){gutter.title='点击隐藏行号';gutter.onclick=()=>{showLines=false;render()};pre.onscroll=()=>{gutter.scrollTop=pre.scrollTop};gutter.scrollTop=pre.scrollTop}
 }
 }
 icons()
}
document.addEventListener('click',async e=>{
 const jump=e.target.closest('section [data-issue]')
 if(jump){const el=document.querySelector('.sqlIssue[data-issue="'+jump.dataset.issue+'"]');if(el){el.scrollIntoView({block:'center',inline:'nearest'});el.classList.remove('flash');void el.offsetWidth;el.classList.add('flash')}return}
 const link=e.target.closest('a[href]')
 if(link&&link.closest('.docPreview')){e.preventDefault();toast('预览模式不跳转链接：'+link.getAttribute('href'));return}
 const b=e.target.closest('button');if(!b)return
 if(document.body.classList.contains('aiBusy')&&!b.closest('#studio'))return
 const d=b.dataset
 if(d.trashAction){
  if(d.trashAction==='restore'){send('restoreTrash',{id:d.id});return}
  if(d.trashAction==='purge'){openTrashConfirm('purge',d.id);return}
  return
 }
 if(d.rename!=null){openRename(d.rename);return}
 if(d.lineageEdit!=null){openLineage(d.lineageEdit);return}
 if(d.lineageClear!=null){clearLineage(d.lineageClear);return}
 if(b.closest('#inlineEditor')){
  if(b.id==='editFinish')return finishInline()
  if(b.id==='editBeautify')return beautifyInline()
  if(b.id==='editDiscard'){if(!busy){editing=false;render()}return}
  return
 }
 if(editing){
  // A save can move the active file out of the filter or change its position.
  const dest=d.row!=null?visible[d.row]?.id:null
  const picker=d.shelf==='pick'?visible[d.index]?.id:null
  if(!await commitEdit())return
  render()
  if(dest){id=dest;original=false;render(true);return}
  if(picker){
   const i=visible.findIndex(r=>r.id===picker)
   if(i<0)return
   d.index=String(i)
  }
  if(d.shelf==='fold'||d.shelf==='pickGroup')return
 }
 if(d.team!=null||d.teamrow!=null||d.teampick!=null)return team.click(b)
 if(d.rule!=null||b.id.startsWith('rule'))return standardsUI.click(b)
 if(d.pickbook!=null){id=d.pickbook;render();return}
 if(d.newbook!=null)return notes.open()
 if(d.editbook!=null){
  if(team.bookIds().has(d.editbook))return toast('团队码表为只读，请在团队内容仓库维护')
  return notes.open(null,null,d.editbook)
 }
 if(d.bindbook!=null){
  if(team.bookIds().has(d.bindbook))return toast('团队码表绑定为只读，请在团队内容仓库维护')
  return notes.bind(null,null,d.bindbook)
 }
 if(d.writetable!=null)return ai.useTable(tabs[d.writetable])
 if(d.sourceAction!=null||d.addtable!=null){
  const selection=filter==='数据表'?tableState.selection:explorerState.selection
  if(d.sourceAction==='clear')return updateSelection($('section'),selection)
  if(d.addtable!=null&&(filter!=='数据字典'||!selection?.picked.size||selection.table!==tabs[d.addtable]))
   return ai.addSources({tables:[tabs[d.addtable]]})
  if(selection?.picked.size)return ai.addSources(selectedSources(selection))
  return
 }
 if(d.importbook!=null)return notes.fromTable(map.get(tabs[d.importbook].toLowerCase()))
 if(d.enum!=null){
  const e=map.get(tabs[d.focus].toLowerCase())
  if(e&&([...e.docs].some(r=>r.team)||team.hasTeamField(e.name,e.fields[d.enum]?.name)))return toast('团队字段和码表绑定为只读，请在团队内容仓库维护')
  return notes.bind(e,e.fields[d.enum])
 }
 if(b.id==='showDiagram'){diagram.reset();render();return}
 if(b.id==='sqlDiagram'){
  const ref=active.refs.find(a=>a.write&&tableIndexes.has(a.name.toLowerCase()))||active.refs.find(a=>tableIndexes.has(a.name.toLowerCase()))
  if(!ref)return toast('没有可展示的关联表')
  return navigate('数据血缘',map.get(ref.name.toLowerCase()).name,true,'',active.id)
 }
 if(d.explorerAction!=null){explorerState.act(d.explorerAction);render();return}
 if(d.tablePage!=null||d.tableReset!=null){
  if(d.tableReset!=null){tableState={selection:tableState.selection};$('#search').value=''}
  else tableState.page=Number(d.tablePage)
  $('.tablesPage').scrollTop=0;render();return
 }
 if(d.target!=null){
  if(b.closest('article.objects')&&d.view===filter){
   if(filter==='数据血缘'&&!diagram.simple)diagram.pick()
   table=tabs[d.target];edge='';render()
   $('article .current')?.scrollIntoView({block:'nearest'});return
  }
  const keepQuery=d.field!=null||filter==='数据血缘'&&d.view==='数据字典'&&tabs[d.target]===table
  return navigate(d.view,tabs[d.target],true,keepQuery?$('#search').value:'','',d.field)
 }
 if(d.edge!=null){table=tabs[d.focus];edge=edge===tabs[d.edge]?'':tabs[d.edge];render();return}
 if(b.id==='clearEdge'){edge='';render();return}
 if(b.id==='ai'){send('copy',{text:exportContext(map.get(tabs[d.focus].toLowerCase()))});return}
 if(d.docs!=null){
  remember()
  filter=library;table='';id='';original=false
  const ref=tabs[d.focus].toLowerCase()
  const include=d.docs==='sql'&&[...map.get(ref).sql].some(isDDL)
  shelf.apply({ref,role:d.docs,ddl:include?'include':undefined})
  render();return
 }
 if(d.suggest!=null)return tagUI.open(active,rows,d.suggest)
 if(d.doc!=null){
  const target=team.mergedRows(rows)[d.doc];if(!target)return
  if(target.team){team.viewRow(target.id);return}
  table=tabs[d.focus]
  remember()
  filter=library;table='';id=target.id;original=false;shelf.apply({kind:target.kind,ddl:isDDL(target)?'include':undefined})
  render(true);return
 }
 if(b.id==='back'||b.id==='studioBack')return goBack()
 if(d.table!=null)return navigate('数据血缘',tabs[d.table],true)
 if(d.filter)return navigate(d.filter,'',!!b.closest('.fileTags'))
 if(d.row!=null){id=visible[d.row].id;original=false;render();return}
 if(d.panel!=null){
  panel=panel===d.panel?'':d.panel
  $('.meta')?.remove()
  $('.metaBar').outerHTML=related(active,active.kind==='SQL'?checkSQL(original?active.raw:active.body):[])
  icons();return
 }
 if(b.closest('#shelfFilters')){
  if(shelf.confirm(b)){id='';original=false;render()}
  return
 }
 if(d.shelf!=null){
  if(d.shelf==='datasets')return addDatasets(shelf.selectedDatasets())
  const result=shelf.click(b,e.shiftKey,selected=>tagUI.openBatch(selected,rows))
  if(result==='filter'){id='';original=false;render()}
  if(result==='sidebar'){sidebar();icons()}
  if(result==='list'){
   updateList()
   if(d.shelf==='compact')$('.shelfRow.selected')?.scrollIntoView({block:'nearest'})
  }
  return
 }
 switch(b.id){
 case 'modelSettings':$('#setup').click();break

 case 'writeSQL':showAI('write');break
 case 'showChats':showAI('history');break
 case 'history':ai.history();break
 case 'fileTags':tagUI.open(active,rows);break
 case 'edit':startEdit();break
 case 'addDataset':return addDatasets([active])
 case 'aiModify':{
  const text=original?active.raw:active.body
  if(!text.trim())break
  if(!await ai.modify(text,'来自归档：'+(active.name||'SQL')))toast('请先完成生成或处理草稿保存问题')
  break
 }
 case 'splitSQL':openSplit(active);break
 case 'demo':queue.push([demo,'SQL']);pump();break
 case 'copy':send('copy',{text:original?active.raw:active.body});break
 case 'teamPublish':
  if(!team.configured())return toast('请先在左侧「团队同步」连接团队资料库')
  if(team.selectForReview(active)){navigate(teamPage,'',true);toast('已加入共享清单，点「预览同步」核对变更')}else toast('正在同步，请稍候')
  break
 case 'upload':send('upload');break
 case 'paste':case 'folder':case 'show':send(b.id,{id});break
 case 'star':send('star',{id,star:!active.star});break
 case 'delete':
  if(pending||queue.length)return toast('请等待归档完成')
  deleteTarget=active.id
  $('#deleteTitle').textContent='将「'+active.name+'」移入回收站？'
  $('#removeDialog').showModal();break
 case 'emptyTrash':openTrashConfirm('empty');break
 case 'trashCancel':trashPending=null;$('#trashDialog').close();break
 case 'trashConfirm':{
  const pending=trashPending;trashPending=null;$('#trashDialog').close()
  if(!pending)break
  if(pending.action==='empty')send('emptyTrash')
  else if(pending.id)send('purgeTrash',{id:pending.id})
  break
 }
 case 'confirm':{
  const target=deleteTarget
  $('#removeDialog').close();deleteTarget=null
  if(pending||!rows.some(r=>r.id===target))return toast('资料库已更新，请重新选择片段')
  send('delete',{id:target});break
 }
 case 'cancel':deleteTarget=null;$('#removeDialog').close();break
 case 'pretty':case 'raw':original=b.id==='raw';render();break
 case 'toggleLines':showLines=!showLines;render();break
 }
})
$('#search').oninput=async e=>{
 if(e?.isComposing)return
 if(editing&&!await commitEdit())return
 edge='';id='';original=false
 if(filter===library)shelf.input()
 if(filter==='数据表'){tableState.page=1;if($('.tablesPage'))$('.tablesPage').scrollTop=0}
 if(filter==='数据血缘'&&diagram.queryId)diagram.reset()
 if(modes.includes(filter)){table='';if($('article.objects'))$('article.objects').scrollTop=0}
 render()
}
$('#search').oncompositionend=()=>$('#search').oninput()
document.addEventListener('change',async e=>{
 const {tableOption,order,teamFilter,sourcePick}=e.target.dataset
 if(sourcePick!=null){
  const state=filter==='数据表'?tableState:explorerState
  return updateSelection($('section'),state.selection,e.target)
 }
 if(teamFilter){
  team.filterBy(teamFilter,e.target.value)
  if($('.teamPickList'))$('.teamPickList').scrollTop=0
  $('.teamFilters select[data-team-filter="'+teamFilter+'"]')?.focus({preventScroll:true})
  return
 }
 if(!order&&!tableOption)return
 if(editing&&!await commitEdit())return
 if(tableOption){
  tableState[tableOption]=e.target.value;tableState.page=1
  $('.tablesPage').scrollTop=0;render();return
 }
 shelf.order(order,e.target.value);id='';original=false;render()
})
document.addEventListener('keydown',e=>{
 if($('dialog[open]')||e.isComposing)return
 const command=desktop?e.ctrlKey:e.metaKey
 if(editing){
  if(command&&e.key==='s'){e.preventDefault();saveEdit();return}
  if(e.key==='Escape'){e.preventDefault();finishInline();return}
  return
 }
 if(filter===aiPage){
  if(command&&e.key==='f'){
   e.preventDefault()
   if(ai.view()==='history')$('#chatQuery').focus()
   else{ai.collapse();$('#request').focus()}
   return
  }
  if(e.key==='Escape'){
   e.preventDefault()
   if(document.body.classList.contains('aiBusy'))return
   if(ai.view()==='history'){$('#writeTab').click();return}
   if(ai.collapse())return
   if(trail.length)goBack();else navigate(library)
   return
  }
 }
 if(command&&e.key==='f'&&!$('dialog').open){e.preventDefault();$('#search').select();$('#search').focus()}
 if(e.target===$('#search')&&e.key==='Enter'&&e.target.value.trim()){
  if(filter==='数据表'){
   e.preventDefault()
   const first=$('.tableIndex tbody')
   if(first)(first.querySelector('.fieldHit')||first.querySelector('.dictLink')||first.querySelector('.tableLink'))?.click()
  }else if(filter==='数据字典'){
   e.preventDefault()
   $('.fieldSteps [data-field-step="'+(e.shiftKey?-1:1)+'"]')?.click()
  }
 }
 if(e.key==='Escape'){
  if(document.activeElement===$('#search')){
   if($('#search').value){e.preventDefault();$('#search').value='';$('#search').oninput()}
   else $('#search').blur()
  }else if(filter==='数据血缘'&&diagram.wideOpen)diagram.wide()
  else if(shelf.picking){shelf.stopPicking();updateList()}
  else if(trail.length)goBack()
 }
 if(e.key==='ArrowLeft'&&(desktop?e.altKey:command)&&trail.length&&!e.target.closest('input,textarea,select')){e.preventDefault();goBack()}
 if(filter===library&&visible.length&&['ArrowDown','ArrowUp'].includes(e.key)&&!e.altKey&&!command&&!e.shiftKey&&
    (e.target===$('#search')||e.target===document.body||e.target.closest('.shelfRow'))){
  const n=visible.indexOf(active)+(e.key==='ArrowDown'?1:-1)
  if(!visible[n])return
  e.preventDefault();id=visible[n].id;original=false;render(true)
 }

})
document.addEventListener('paste',e=>{
 const text=e.clipboardData.getData('text/plain'),html=e.clipboardData.getData('text/html')
 if(e.target.id==='editArea'&&editing&&current?.kind==='MD'){
  const area=e.target
  const payload=inputForPaste(text,html,'MD')
  const md=payload.converted||markdownTables(text)
  if(md!==text){
   e.preventDefault()
   const before=area.value.slice(0,area.selectionStart),after=area.value.slice(area.selectionEnd)
   const insert=(before?'\n'.repeat(Math.max(0,2-before.match(/\n*$/)[0].length)):'')+md.trim()+(after?'\n'.repeat(Math.max(0,2-after.match(/^\n*/)[0].length)):'')
   if(!document.execCommand('insertText',false,insert)){area.setRangeText(insert,area.selectionStart,area.selectionEnd,'end');dirty()}
  }
  return
 }
 if(e.target.tagName==='INPUT'||e.target.tagName==='TEXTAREA'||$('dialog[open]')||$('dialog').open)return
 if(filter===aiPage)return
 e.preventDefault();window.receive('paste',{text,html})
})

let current,waitSave,busy,replyEdit,editing=false
function startEdit(){
 if(pending)return toast('请等待归档完成')
 current=active;if(!current)return
 clearTimeout(waitSave);editing=true
 render()
 const a=$('#editArea');if(a){a.focus();a.setSelectionRange(0,0)}
}
function dirty(){
 clearTimeout(waitSave)
 const st=$('#editStatus');if(st)st.textContent='等待保存…'
 waitSave=setTimeout(saveEdit,550)
}
function paintEdit(){
 const a=$('#editArea'),layer=$('#editHL')
 if(!a||!layer||!current)return
 const code=layer.firstChild
 code.innerHTML=hl.highlight(a.value,{language:current.kind==='JSON'?'json':'sql'}).value+'\n'
 if(current.kind==='SQL'){const issues=checkSQL(a.value);if(issues.length)markIssues(code,issues)}
}
function markIssues(root,issues){
 issues.forEach((it,idx)=>{
  if(!(it.end>it.start))return
  const nodes=[];let total=0
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
  let n;while((n=walker.nextNode())){nodes.push(n);total+=n.nodeValue.length}
  const segs=[];let acc=0
  for(const nd of nodes){
   const len=nd.nodeValue.length,ns=acc,ne=acc+len
   if(ne>it.start&&ns<it.end)segs.push({nd,a:Math.max(0,it.start-ns),b:Math.min(len,it.end-ns)})
   acc=ne
   if(acc>=it.end)break
  }
  let first=true
  for(const s of segs){
   let target=s.nd
   if(s.b<target.nodeValue.length)target.splitText(s.b)
   if(s.a>0)target=target.splitText(s.a)
   const span=document.createElement('span')
   span.className='sqlIssue '+(it.severity||'error')
   span.title=it.message
   if(first){span.dataset.issue=idx;first=false}
   target.parentNode.insertBefore(span,target)
   span.appendChild(target)
  }
 })
}
function editFailed(message){
 const st=$('#editStatus');if(st)st.textContent=message
 const df=$('#editDiscard');if(df)df.hidden=false
}
async function persist(){
 const en=$('#editName'),ea=$('#editArea');if(!en||!ea)return true
 const ext='.'+current.kind.toLowerCase(),typed=en.value.trim(),name=typed.toLowerCase().endsWith(ext)?typed.slice(0,-ext.length):typed,file=name+ext,text=ea.value
 const changed=text!==(original?current.raw:current.body)
 if(!changed&&file===current.file){const st=$('#editStatus');if(st)st.textContent='已保存';const df=$('#editDiscard');if(df)df.hidden=true;return true}
 if(!name||/^[.]|[/:\x00-\x1f]/.test(name))throw Error('请填写有效文件名')
 if(!text.trim())throw Error('内容为空，暂未保存')
 const st=$('#editStatus');if(st)st.textContent='正在保存…'
 let row
 if(changed){
  row=await processText(text,current.kind)
  if(rows.some(r=>r.id!==current.id&&r.kind===row.kind&&(r.key===row.key||r.raw===text||r.body===text)))throw Error('已存在相同内容，未覆盖原文件')
  row.body=row.raw=text
  row.ddl=row.kind==='SQL'&&analyze(text).defs.length>0
 }else {row={...current};delete row.analysis}
 row.file=file;row.name=file===current.file?current.name:name
 row.modified=Date.now()
 if(current.teamSourceId)row.teamSourceId=current.teamSourceId
 if(current.createdBy)row.createdBy=current.createdBy
 const {kind,data}=await new Promise(resolve=>{replyEdit=resolve;send('edit',{id:current.id,row})})
 if(kind==='editError')throw Error(data)
 rows[rows.indexOf(current)]=data
 current=data
 if(active?.id===data.id)active=data
 visible=visible.map(v=>v.id===data.id?data:v)
 refresh()
 const s2=$('#editStatus');if(s2)s2.textContent='已自动保存'
 const d2=$('#editDiscard');if(d2)d2.hidden=true
 return true
}
async function saveEdit(){
 clearTimeout(waitSave)
 if(busy){await busy;return saveEdit()}
 busy=persist().catch(e=>{editFailed(e.message);return false})
 const ok=await busy;busy=null;return ok
}
async function commitEdit(){
 if(!editing)return true
 const ok=await saveEdit()
 if(ok)editing=false
 return ok
}
async function finishInline(){
 const ok=await saveEdit()
 if(ok){editing=false;render()}
}
async function beautifyInline(){
 const a=$('#editArea');if(!a)return
 const text=a.value
 const row=await processText(text,current.kind)
 if(editing&&$('#editArea')===a&&a.value===text){a.value=row.body;dirty();paintEdit()}
}
window.finishEditing=async()=>{
 if(editing&&!await commitEdit())return false
 if($('#shelfFilters').open||$('#lineageEditor').open||$('#tableRename').open||renameBusy||lineageBusy)return false
 if(!team.canClose()||!tagUI.canClose()||!standardsUI.canClose()||!notes.canClose())return false
 if(!await ai.flush())return false
 return !pending&&!queue.length&&!awaitingDelete
}
document.addEventListener('dblclick',e=>{
 if(editing||$('dialog[open]')||filter===aiPage||$('#versions').open)return
 if(e.target.closest('.detail pre,.detail .docPreview'))startEdit()
})
let renameTable='',renameBusy=false
function openRename(table){
 const e=map.get(table.toLowerCase());if(!e)return
 if([...e.docs].some(r=>r.team))return toast('团队数据字典为共享只读，请在团队内容仓库维护')
 renameTable=e.name
 $('#renameTarget').textContent=e.name+'　当前中文名：'+(e.chineseName||e.comment||'无')
 $('#renameInput').value=e.comment||e.chineseName||''
 $('#renameMsg').textContent=''
 const dlg=$('#tableRename')
 if(!dlg.open)dlg.showModal()
 $('#renameInput').focus();$('#renameInput').select()
}
async function saveRename(){
 if(renameBusy)return
 const name=$('#renameInput').value.trim()
 if(!name){$('#renameMsg').textContent='请输入中文名。';return}
 const e=map.get(renameTable.toLowerCase())
 if(!e)return
 try{
  const src=findRenameSource(e)
  if(!src){$('#renameMsg').textContent='未找到可安全修改的定义，请查看 DDL 原文。';return}
  const base=src.body||src.raw||''
  const text=setTableComment(base,e.name,name)
  if(text===base){$('#tableRename').close();return}
  renameBusy=true;$('#renameSave').disabled=true;$('#renameCancel').disabled=true
  const parsed=await processText(text,'SQL')
  const row={...src,...parsed,id:src.id,kind:'SQL',file:src.file,name:src.name,time:src.time,modified:Date.now(),star:src.star,body:text,raw:text,ddl:analyze(text).defs.length>0}
  delete row.analysis
  const {kind,data}=await new Promise(resolve=>{replyEdit=resolve;send('edit',{id:src.id,row})})
  if(kind==='editError')throw Error(data)
  const at=rows.findIndex(r=>r.id===src.id)
  if(at>=0)rows[at]=data
  refresh();render()
  $('#tableRename').close()
  toast('已更新中文名并同步 DDL')
 }catch(err){$('#renameMsg').textContent=err.message||String(err)}
 finally{renameBusy=false;$('#renameSave').disabled=false;$('#renameCancel').disabled=false}
}
let splitTarget=null,splitParts=null
function openSplit(r){
 if(!r)return
 if(pending||queue.length)return toast('请等待当前归档完成')
 const info=splitInfo(r)
 if(!info?.available)return
 splitTarget=r;splitParts=info.parts
 $('#splitInfo').textContent='将把「'+r.name+'」中的 '+info.parts.length+' 条完整 SELECT/CTE 查询各存为一条片段（共 '+info.total+' 条语句；CTE 整体算一条，嵌套子查询不拆；DDL、COMMENT、INSERT 等其他语句不单独拆，并入相邻查询片段）：'+info.parts.slice(0,6).map(p=>p.name).join('、')+(info.parts.length>6?' 等':'')+'。拆出的片段同属一组，新片段继承收藏。非 DDL 片段可继承标签并同步同组标签。'
 $('#splitDelete').checked=true
 const dlg=$('#splitDialog')
 if(!dlg.open)dlg.showModal()
}
$('#splitCancel').onclick=()=>$('#splitDialog').close()
$('#splitConfirm').onclick=()=>{
 if(!splitTarget||!splitParts)return
 if(pending||queue.length){toast('请等待当前归档完成');return}
 const target=splitTarget,parts=splitParts
 $('#splitDialog').close()
 splitTarget=null;splitParts=null
 enqueueParts(parts,{groupName:splitGroupName(target.raw,parts,target.name),tags:isDDL(target)?undefined:target.tags,star:target.star,deleteId:$('#splitDelete').checked?target.id:null,manual:true})
}
$('#renameCancel').onclick=()=>{if(!renameBusy)$('#tableRename').close()}
$('#renameSave').onclick=saveRename
$('#renameInput').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();saveRename()}})
let lineageReply=null,lineageEditing='',lineageBusy=false
function parseTableList(v){
 return [...new Set(String(v||'').split(/[\n,，;；、]+/).map(s=>s.trim().replace(/^[`"'\[]|[`"'\]]$/g,'')).filter(Boolean))]
}
function lineageSummary(r){
 const ds=r.analysis?.datasets||[]
 return {reads:[...new Set(ds.flatMap(d=>d.reads||[]))],writes:[...new Set(ds.flatMap(d=>d.writes||[]))]}
}
function submitLineage(next){
 return new Promise(resolve=>{lineageReply=resolve;send('saveLineage',{lineage:{version:1,rows:next}})})
}
function openLineage(id){
 const r=team.mergedRows(rows).find(x=>x.id===id);if(!r)return
 lineageEditing=id
 const spec=team.mergedLineage(lineage)[id],cur=lineageSummary(r)
 $('#lineageTitle').textContent=r.name
 $('#lineageUp').value=(spec?spec.upstream||[]:cur.reads).join('\n')
 $('#lineageDown').value=(spec?spec.downstream||[]:cur.writes).join('\n')
 $('#lineageReset').hidden=!spec
 $('#lineageSave').textContent=team.hasRow(id)?'保存并推送':'保存血缘'
 $('#lineageReset').textContent=team.hasLineage(id)?'移除团队手动血缘':'恢复自动识别'
 $('#lineageMsg').textContent=''
 const dlg=$('#lineageEditor');if(!dlg.open)dlg.showModal()
 $('#lineageUp').focus()
}
function lineageSpec(ups,downs){return {schemaVersion:1,rowId:lineageEditing,upstream:ups,downstream:downs}}
async function saveLineageDialog(){
 if(lineageBusy)return
 const ups=parseTableList($('#lineageUp').value),downs=parseTableList($('#lineageDown').value)
 const bad=[...ups,...downs].find(n=>n.length>200||/\s/.test(n))
 if(bad){$('#lineageMsg').textContent='表名格式无效：'+bad;return}
 if(ups.length>200||downs.length>200){$('#lineageMsg').textContent='单侧最多 200 张表。';return}
 lineageBusy=true;$('#lineageSave').disabled=true;$('#lineageCancel').disabled=true;$('#lineageReset').disabled=true
 try{
  if(team.hasRow(lineageEditing)){
   const res=await team.write({['lineage/'+lineageEditing+'.json']:lineageSpec(ups,downs)},'Update team lineage')
   if(res.ok){$('#lineageEditor').close();toast(res.message||'团队血缘已更新')}
   else $('#lineageMsg').textContent=res.message||res.error||'保存失败'
  }else{
   const next={...lineage,[lineageEditing]:{upstream:ups,downstream:downs}}
   const res=await submitLineage(next)
   if(res.ok){$('#lineageEditor').close();toast('血缘关系已保存')}
   else $('#lineageMsg').textContent=res.error||'保存失败'
  }
 }finally{lineageBusy=false;$('#lineageSave').disabled=false;$('#lineageCancel').disabled=false;$('#lineageReset').disabled=false}
}
async function removeLineageFor(id){
 const personal=Object.prototype.hasOwnProperty.call(lineage,id)
 if(team.hasLineage(id)){
  const res=await team.write({['lineage/'+id+'.json']:null},'Remove team lineage')
  if(!res.ok)return {ok:false,error:res.message||res.error||'移除团队血缘失败'}
  return {ok:true,message:personal?'已移除团队手动血缘，保留本机设置。':'已移除团队手动血缘，恢复自动识别。'}
 }
 if(personal){
  const next={...lineage};delete next[id]
  const saved=await submitLineage(next)
  return saved.ok?{ok:true,message:'已恢复自动识别'}:{ok:false,error:saved.error||'保存失败'}
 }
 return {ok:true,message:'已恢复自动识别'}
}
async function clearLineage(id){
 if(lineageBusy)return
 lineageBusy=true
 try{
  const res=await removeLineageFor(id)
  toast(res.ok?(res.message||'已恢复自动识别'):(res.error||'操作失败'))
 }finally{lineageBusy=false}
}
$('#lineageCancel').onclick=()=>{if(!lineageBusy)$('#lineageEditor').close()}
$('#lineageSave').onclick=saveLineageDialog
$('#lineageReset').onclick=async()=>{
 if(lineageBusy||!lineageEditing)return
 lineageBusy=true;$('#lineageReset').disabled=true
 try{
  const res=await removeLineageFor(lineageEditing)
  if(res.ok){$('#lineageEditor').close();toast(res.message||'已恢复自动识别')}
  else $('#lineageMsg').textContent=res.error||'保存失败'
 }finally{lineageBusy=false;$('#lineageReset').disabled=false}
}
let trashPending=null
function openTrashConfirm(action,id=''){
 if(action==='empty'&&!trashRows.length)return
 const target=action==='purge'?trashRows.find(r=>r.id===id):null
 trashPending={action,id}
 $('#trashDialogTitle').textContent=action==='empty'?'清空回收站？':'彻底删除「'+(target?.name||'')+'」？'
 $('#trashDialogText').textContent=action==='empty'
  ?'将把回收站内 '+trashRows.length+' 项移入'+systemTrash+'并从应用内移除，之后不能在应用内恢复。'
  :'该条目将移入'+systemTrash+'并从回收站移除，之后不能在应用内恢复。'
 $('#trashConfirm').textContent=action==='empty'?'清空并删除':'彻底删除'
 const dlg=$('#trashDialog');if(!dlg.open)dlg.showModal()
}
const tagUI=tagEditor({$,send,esc,toast})
const notes=enumEditor({$,send,refresh,render,toast,esc,team:()=>team.codebookData(),focusBook:bookID=>{if(filter==='共享码表'){id=bookID;$('#search').value=''}},library:()=>({map,rows:team.mergedRows(rows)})})
const standardsUI=standards({$,send,esc,toast,teamRules:()=>team.rules(),teamWrite:team.write,teamConfigured:team.configured,useRule:id=>ai.useRule(id),focus:(key,clear)=>{if(clear)$('#search').value='';id=key;render()}})
const ai=studio({$,send,esc,toast,highlight:text=>hl.highlight(text,{language:'sql'}).value,library:()=>({map,rows:catalogRows,rules:standardsUI.list()}),archive:text=>{queue.push([text,'SQL']);pump()},restored:r=>{rows.unshift(r);refresh();navigate('全部片段');select(r)},
 showPage:(view,push)=>showAI(view,push),leave:leaveAI,isPage:()=>filter===aiPage})
team.bind()
desktop?.onMessage((kind,data)=>window.receive(kind,structuredClone(data)))
send('load')
