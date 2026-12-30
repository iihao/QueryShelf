import {catalogSearch} from './catalogSearch.js'
import {dictionaryFields} from './dictionaryFields.js'
import {sourceSelection} from './sourceSelection.js'

const pageSize=60
const annotation=x=>x.comment||((x.chineseName!==x.name&&x.chineseName)||'')

// The handler outlives this render. Keep only schema names, not a second
// catalog and all its documents, after switching to another view.
function actions(state,keys,expanded){
 return action=>{
  if(action==='all'){state.open=new Set(expanded?[]:keys);return}
  if(action==='fields'){state.allFields=!state.allFields;return}
  const [command,index]=action.split('-')
  const key=keys[index]
  if(key==null)return
  if(command==='toggle'){
   if(state.open.has(key))state.open.delete(key)
   else state.open.add(key)
  }else if(command==='prev'||command==='next'){
   const page=state.pages.get(key)||0
   state.pages.set(key,page+(command==='next'?1:-1))
  }
 }
}

function directory({groups,count,mode,q,current,state,esc,icon,go,search}){
 const list=[...groups.values()]
 const active=groups.get(current.key)
 // Group order follows the existing usage ranking. Avoid rendering thousands
 // of table buttons when the user first opens a large catalog.
 const reset=state.mode!==mode||state.query!==q
 if(reset){
  state.mode=mode
  state.query=q
  state.pages=new Map()
  state.open=new Set(count<=(q?120:30)?groups.keys():[])
 }
 if(reset||state.reveal||state.current!==current.entry.name||state.position!==current.position){
  state.current=current.entry.name
  state.position=current.position
  state.open.add(current.key)
  state.pages.set(current.key,Math.floor(current.position/pageSize))
  state.reveal=false
  state.allFields=false
  state.fieldQuery=''
  state.field=undefined
 }
 const expanded=list.every(g=>state.open.has(g.key))
 state.act=actions(state,[...groups.keys()],expanded)
 function card(item){
  const {entry:x,short,hits,fields,observed}=item
  const info=mode==='数据字典'?fields.length+' 个字段':x.up.size+' 上游 · '+x.down.size+' 下游 · '+x.sql.size+' SQL'
  const sub=hits.length?search.fieldHint(fields[hits[0]])+(hits.length>1?' 等 '+hits.length+' 个字段':''):annotation(x)||info
  const title=[x.name,annotation(x),hits.length?sub:'',info].filter(Boolean).join('\n')
  const attrs=item===current?'class="card current" aria-current="true"':'class="card"'
  return '<button '+attrs+go(x)+' title="'+esc(title)+'"><span>'+search.mark(short,esc)+'</span><small'+(hits.length?' class="treeMatch"':'')+'>'+(observed?'<b>SQL</b>':'')+search.mark(sub,esc)+'</small></button>'
 }
 function groupSection(group,index){
  const {key,name,items}=group
  const open=state.open.has(key)
  const header='<button class="treeGroup'+(group===active?' active':'')+'" data-explorer-action="toggle-'+index+'" aria-expanded="'+open+'" title="'+esc(name)+'">'+icon('chevron-right')+'<span>'+esc(name)+'</span><small>'+items.length+'</small></button>'
  if(!open)return header
  const pages=Math.ceil(items.length/pageSize)
  const page=Math.max(0,Math.min(pages-1,state.pages.get(key)||0))
  state.pages.set(key,page)
  const pager=pages<2?'':'<div class="treePages"><button data-explorer-action="prev-'+index+'" '+(!page?'disabled':'')+'>上一页</button><small>'+(page+1)+' / '+pages+'</small><button data-explorer-action="next-'+index+'" '+(page+1===pages?'disabled':'')+'>下一页</button></div>'
  return header+pager+items.slice(page*pageSize,(page+1)*pageSize).map(card).join('')
 }
 const toggle='<button data-explorer-action="all" title="'+(expanded?'收起全部分组':'展开全部分组')+'">'+(expanded?'全部收起':'全部展开')+'</button>'
 return '<article class="objects tableTree"><h4>'+mode+' <small>'+count+'</small>'+toggle+'</h4>'+list.map(groupSection).join('')+'</article>'
}

export function explorer({map,tabs,mode,table='',q='',edge='',esc,icon,date,rows,state={},visualize,onMount}){
 const dict=mode==='数据字典'
 const search=catalogSearch(q,map),groups=new Map(),indexes=new Map(),results=[]
 let current
 tabs.forEach((name,index)=>{
  const entry=map.get(name.toLowerCase())
  indexes.set(entry,index)
  if(dict&&!entry.docs.size&&!q)return
  const match=search.match(entry)
  if(!match||dict&&!entry.docs.size&&!match.observed)return
  results.push({entry,...match})
 })
 if(q)results.sort((a,b)=>b.rank-a.rank)
 for(const item of results){
  const {entry}=item,name=entry.name
  const dot=name.lastIndexOf('.')
  const schema=dot<0?'':name.slice(0,dot),key=schema.toLowerCase()
  if(!groups.has(key))groups.set(key,{key,name:schema||'未指定库',items:[]})
  const group=groups.get(key)
  Object.assign(item,{key,short:name.slice(dot+1),position:group.items.length})
  group.items.push(item)
  if(!current||name===table||(!table&&!dict&&!q&&entry.up.size+entry.down.size>current.entry.up.size+current.entry.down.size))current=item
 }
 if(!current){
  state.reveal=true;state.restore=null
  return '<div class="empty"><div class="hero"><em>'+icon(dict?'book-open':'workflow')+'</em><h1>'+(q?'没有匹配的结果':dict?'从一条建表语句开始':'从一条 SQL 开始')+'</h1><p>'+(q?'试试字段名、注释、码值或 表名.字段名':dict?'可搜索已有 SQL 引用的字段，或粘贴 CREATE TABLE 整理字段和注释。':'粘贴 INSERT INTO … SELECT，自动连接来源表与目标表。')+'</p></div></div>'
 }
 const {entry:e,hits,fields,observed}=current
 const idx=x=>indexes.get(x)
 const go=(x,view=mode)=>' data-view="'+view+'" data-target="'+idx(x)+'"'
 const tree=directory({groups,count:results.length,mode,q,current,state,esc,icon,go,search})
 if(state.restore){
  Object.assign(state,state.restore)
  delete state.restore
 }
 const match=hits.length?'<p class="fieldHits">'+(observed?'SQL 引用字段':'匹配字段')+' · '+esc(hits.slice(0,4).map(i=>search.fieldHint(fields[i])).join('、'))+(hits.length>4?' 等 '+hits.length+' 个字段':'')+'</p>':''
 if(!dict&&visualize)return visualize({tree,entry:e,match})
 const rowIndex=new Map()
 rows.forEach((r,i)=>rowIndex.set(r,i))
 function links(set,label){
  if(!set.size)return ''
  const clear=set!==e.sql&&set!==e.docs?'<button id="clearEdge">与 '+esc(edge)+' 相关 ×</button>':''
  const buttons=[...set].reverse().map(r=>{
   const stats=r.analysis?.datasets?.length>1?' · '+r.analysis.datasets.length+' 条语句':''
   return '<button class="dataset" data-doc="'+rowIndex.get(r)+'" data-focus="'+idx(e)+'" title="'+esc(r.name)+'"><b class="SQL">SQL</b><span>'+esc(r.name)+'</span><small>'+date(r.time)+stats+'</small>'+icon('chevron-right')+'</button>'
  }).join('')
  return '<h4>'+label+' <small>'+set.size+'</small>'+clear+'</h4>'+buttons
 }
 function lineage(){
  const label=x=>esc(x.name).replace(/[._]/g,'$&<wbr>')
  function node(x){
   return '<button class="node" title="'+esc(x.name)+'"'+go(x)+'>'+icon('table-2')+'<span>'+label(x)+'</span>'+(annotation(x)?'<small>'+esc(annotation(x))+'</small>':'')+'</button>'
  }
  function col(m,dir){
   const items=[...m.keys()].map(x=>'<div class="limb">'+node(x)+'<button class="wire '+(x.name===edge?'hot':'')+'" data-edge="'+idx(x)+'" data-focus="'+idx(e)+'" title="筛选两表之间的 SQL">'+icon('arrow-right')+'</button></div>').join('')
   return '<div class="branch '+dir+'">'+(items||'<small>暂无'+(dir==='left'?'上':'下')+'游</small>')+'</div>'
  }
  const graph='<div class="graph"><div class="labels"><small>上游表 · '+e.up.size+'</small><small>当前表</small><small>下游表 · '+e.down.size+'</small></div><div class="flow">'+col(e.up,'left')+'<div class="focus">'+icon('database')+'<span>'+label(e)+'</span></div>'+col(e.down,'right')+'</div></div>'
  const peer=map.get(edge.toLowerCase())
  const sql=peer&&(e.up.has(peer)||e.down.has(peer))?new Set([...(e.up.get(peer)||[]),...(e.down.get(peer)||[])]):e.sql
  return match+graph+links(sql,'关联 SQL 数据集')+links(e.docs,'DDL 记录')
 }
 function dictionary(){
  const names=new Set(fields.map(f=>f.name))
  const selection=e.dropped?null:sourceSelection(state,e.name,name=>names.has(name),esc,icon)
  return dictionaryFields({current,search,state,tableId:idx(e),rowIndex,esc,icon,onMount,selection})+
   links(e.docs,'DDL 记录')+links(e.sql,'关联 SQL 数据集')+(selection?.bar||'')
 }
 const add=e.dropped?'':'<button data-addtable="'+idx(e)+'" title="将此表加入当前 AI 会话，保留已有需求和 SQL">'+icon('plus')+'加入 AI</button>'
 const write=!dict||e.dropped?'':'<button data-writetable="'+idx(e)+'" title="新建会话并将此表设为重点">'+icon('sparkles')+'用此表写 SQL</button>'
 const importBook=dict&&e.fields.length>=2?'<button data-importbook="'+idx(e)+'" title="从本表的 DDL 导入共享码表">导入码表</button>':''
 const copy='<button id="ai" data-focus="'+idx(e)+'" title="复制当前表和直接上下游的结构 JSON，不包含 SQL 正文">'+icon('copy')+'AI 上下文</button>'
 const jump=dict||e.docs.size||observed?'<button class="jump"'+go(e,dict?'数据血缘':'数据字典')+'>'+icon(dict?'workflow':'book-open')+(dict?'查看血缘':'查看字典')+'</button>':''
 const heading='<div class="heading">'+(dict?'':'<button id="showDiagram" class="jump">'+icon('network')+'查看血缘图</button>')+'<h2 title="'+esc(e.name)+'">'+search.mark(e.name,esc)+'</h2>'+jump+importBook+copy+write+add+'</div>'
 const note=dict&&observed?'仅显示已有 SQL 中引用的字段，尚无正式字段定义。':(e.dropped?'已归档 DROP · ':'')+(annotation(e)||(dict?'按归档顺序整理字段，完整变更见 DDL':'点击表名继续追溯，点击箭头筛选关联 SQL。'))
 return tree+'<div class="explore catalogDetail">'+heading+'<p>'+search.mark(note,esc)+'</p>'+(dict?dictionary():lineage())+'</div>'
}
