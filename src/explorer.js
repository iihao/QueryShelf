// Each keyword can match a different field in the same table. Keep source
// indexes so a filtered dictionary still opens the correct codebook editor.
function matchingFields(e,terms,enumText){
 if(!terms.length)return null
 const summary=[e.name,e.chineseName,e.comment].join('\n').toLowerCase()
 const wanted=terms.filter(t=>!summary.includes(t))
 if(!wanted.length)return null
 const hits=[],missing=new Set(wanted)
 e.fields.forEach((f,i)=>{
  const text=[f.name,f.chineseName,f.comment,f.type,f.bookName].join('\n').toLowerCase()
  let match=false
  for(const term of wanted){
   if(!text.includes(term)){
    if(!f.enums?.length)continue
    if(!enumText.has(f.enums))enumText.set(f.enums,f.enums.map(v=>v.value+'\n'+v.label).join('\n').toLowerCase())
    if(!enumText.get(f.enums).includes(term))continue
   }
   missing.delete(term)
   match=true
  }
  if(match)hits.push(i)
 })
 return missing.size?false:hits
}

const pageSize=60
const annotation=x=>x.comment||((x.chineseName!==x.name&&x.chineseName)||'')
const fieldName=f=>[f.name,annotation(f)].filter(Boolean).join(' · ')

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

function directory({groups,count,mode,q,current,state,esc,icon,go}){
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
 }
 const expanded=list.every(g=>state.open.has(g.key))
 state.act=actions(state,[...groups.keys()],expanded)
 function card(item){
  const {entry:x,short,hits}=item
  const info=mode==='数据字典'?x.fields.length+' 个字段':x.up.size+' 上游 · '+x.down.size+' 下游 · '+x.sql.size+' SQL'
  const sub=hits?fieldName(x.fields[hits[0]])+(hits.length>1?' 等 '+hits.length+' 个字段':''):annotation(x)||info
  const title=[x.name,annotation(x),hits?sub:'',info].filter(Boolean).join('\n')
  const attrs=item===current?'class="card current" aria-current="true"':'class="card"'
  return '<button '+attrs+go(x)+' title="'+esc(title)+'"><span>'+esc(short)+'</span><small'+(hits?' class="treeMatch"':'')+'>'+esc(sub)+'</small></button>'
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

export function explorer({map,tabs,mode,table='',q='',edge='',esc,icon,date,rows,state={},visualize}){
 const dict=mode==='数据字典'
 const terms=[...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))]
 const enumText=new Map(),groups=new Map(),indexes=new Map()
 let current,count=0
 tabs.forEach((name,index)=>{
  const entry=map.get(name.toLowerCase())
  indexes.set(entry,index)
  if(dict&&!entry.docs.size)return
  const hits=matchingFields(entry,terms,enumText)
  if(hits===false)return
  const dot=name.lastIndexOf('.')
  const schema=dot<0?'':name.slice(0,dot),key=schema.toLowerCase()
  if(!groups.has(key))groups.set(key,{key,name:schema||'未指定库',items:[]})
  const group=groups.get(key)
  const item={entry,key,short:name.slice(dot+1),hits,position:group.items.length}
  group.items.push(item)
  count++
  if(!current||name===table||(!table&&!dict&&!terms.length&&entry.up.size+entry.down.size>current.entry.up.size+current.entry.down.size))current=item
 })
 if(!current){
  state.reveal=true
  return '<div class="empty"><div class="hero"><em>'+icon(dict?'book-open':'workflow')+'</em><h1>'+(q?'没有匹配的结果':dict?'从一条建表语句开始':'从一条 SQL 开始')+'</h1><p>'+(q?'试试其他表名或字段':dict?'粘贴 CREATE TABLE，自动整理字段、类型和注释。':'粘贴 INSERT INTO … SELECT，自动连接来源表与目标表。')+'</p></div></div>'
 }
 const {entry:e,hits}=current
 const idx=x=>indexes.get(x)
 const go=(x,view=mode)=>' data-view="'+view+'" data-target="'+idx(x)+'"'
 const tree=directory({groups,count,mode,q,current,state,esc,icon,go})
 const match=hits?'<p class="fieldHits">匹配字段 · '+esc(hits.slice(0,4).map(i=>fieldName(e.fields[i])).join('、'))+(hits.length>4?' 等 '+hits.length+' 个字段':'')+'</p>':''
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
  const matched=new Set(hits)
  function column(f,i){
   if(hits&&!state.allFields&&!matched.has(i))return ''
   const attrs=[f.pk?'主键':'',f.required&&!f.pk?'非空':'',f.partition?'分区':'',f.unique?'唯一':'',f.autoIncrement?'自增':'',f.defaultValue?'默认 '+f.defaultValue:''].filter(Boolean)
   const label=(f.enums||[]).map(v=>v.value+' · '+v.label).join('，')
   const control='<button class="enumBtn" data-focus="'+idx(e)+'" data-enum="'+i+'" title="'+esc(label||'选择已有的共享码表或新建')+'">'+esc(f.bookName||'绑定码表')+(f.bookName&&label?'<small>'+esc(label)+'</small>':'')+'</button>'
   return '<tr'+(matched.has(i)?' class="matchedField"':'')+'><td>'+esc(f.name)+'</td><td>'+esc(f.chineseName||f.comment||'—')+'</td><td>'+esc(f.type||'—')+'</td><td>'+esc(attrs.join(' · ')||'—')+'</td><td>'+control+'</td></tr>'
  }
  const toggle=hits&&hits.length<e.fields.length?'<button data-explorer-action="fields">'+(state.allFields?'仅看匹配':'显示全部字段')+'</button>':''
  const head='<h4>'+(hits?'匹配字段':'字段')+' <small>'+(hits?hits.length+' / ':'')+e.fields.length+'</small>'+toggle+'</h4>'
  const columns=e.fields.length?'<table class="columns"><thead><tr><th>字段名</th><th>中文名 / 注释</th><th>类型</th><th>属性</th><th>枚举备注</th></tr></thead><tbody>'+e.fields.map(column).join('')+'</tbody></table>':'<p>尚未提取到字段，查看下方 DDL 原文。</p>'
  return head+columns+links(e.docs,'DDL 记录')+links(e.sql,'关联 SQL 数据集')
 }
 const importBook=dict&&e.fields.length>=2?'<button data-importbook="'+idx(e)+'" title="从本表的 DDL 导入共享码表">导入码表</button>':''
 const copy='<button id="ai" data-focus="'+idx(e)+'" title="复制当前表和直接上下游的结构 JSON，不包含 SQL 正文">'+icon('copy')+'AI 上下文</button>'
 const jump=dict||e.docs.size?'<button class="jump"'+go(e,dict?'数据血缘':'数据字典')+'>'+icon(dict?'workflow':'book-open')+(dict?'查看血缘':'查看字典')+'</button>':''
 const heading='<div class="heading">'+(dict?'':'<button id="showDiagram" class="jump">'+icon('network')+'查看血缘图</button>')+'<h2 title="'+esc(e.name)+'">'+esc(e.name)+'</h2>'+jump+importBook+copy+'</div>'
 const note=(e.dropped?'已归档 DROP · ':'')+(annotation(e)||(dict?'按归档顺序整理字段，完整变更见 DDL':'点击表名继续追溯，点击箭头筛选关联 SQL。'))
 return tree+'<div class="explore catalogDetail">'+heading+'<p>'+esc(note)+'</p>'+(dict?dictionary():lineage())+'</div>'
}
