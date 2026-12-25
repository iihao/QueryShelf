// Derive the directory from the live catalog. IDs in navigation always refer to
// tabs, never to a filtered or sorted row number.
const pageSize=50
const byName=new Intl.Collator('zh',{numeric:true,sensitivity:'base'}).compare
const dictionary=e=>e.docs.size>0
const statuses=[
 ['', '全部状态', ()=>true],
 ['dict', '有字典', dictionary],
 ['missing', '缺少字典', e=>!dictionary(e)],
 ['empty', '有字典无字段', e=>dictionary(e)&&!e.fields.length],
 ['unnamed', '缺少中文名', e=>!e.chineseName],
 ['dropped', '已 DROP', e=>e.dropped]
]
const orders=[
 ['', '字典优先', e=>Number(dictionary(e))],
 ['refs', '引用最多', e=>e.sql.size],
 ['fields', '字段最多', e=>e.fields.length],
 ['links', '上下游最多', e=>e.up.size+e.down.size],
 ['name', '表名顺序', ()=>0]
]
const index=new WeakMap()
const searchText=item=>[item.name,item.chineseName,item.comment].join('\n').toLowerCase()
function fieldHits(e,words){
 if(!words.length)return []
 let entry=index.get(e)
 if(!entry){
  entry={table:searchText(e),fields:e.fields.map(searchText)}
  index.set(e,entry)
 }
 // All keywords must match this table. They can occur in different columns.
 const required=words.filter(word=>!entry.table.includes(word))
 if(!required.length)return []
 const hits=[],missing=new Set(required)
 for(let i=0;i<entry.fields.length;i++){
  let found=false
  for(const word of required)if(entry.fields[i].includes(word)){
   missing.delete(word)
   found=true
  }
  if(found)hits.push(e.fields[i])
 }
 return missing.size?null:hits
}

export function tablesPage({map,tabs,q='',esc,icon,state={}}){
 const words=[...new Set(q.trim().toLowerCase().split(/\s+/).filter(Boolean))]
 const schemas=new Map(),list=[],counts=statuses.map(()=>0)
 const sort=orders.find(([key])=>key===state.sort)||orders[0]
 const status=statuses.find(([key])=>key===state.status)||statuses[0]
 let dictCount=0
 for(const e of map.values()){
  if(dictionary(e))dictCount++
  const name=e.name.slice(0,Math.max(0,e.name.lastIndexOf('.')))
  const key='.'+name.toLowerCase()
  if(!schemas.has(key))schemas.set(key,{name:name||'未指定库',count:0})
  schemas.get(key).count++
  if(state.schema&&state.schema!==key)continue
  const hits=fieldHits(e,words)
  if(!hits)continue
  statuses.forEach(([, ,test],i)=>{if(test(e))counts[i]++})
  if(status[2](e))list.push({e,hits,rank:sort[2](e)})
 }
 list.sort((a,b)=>b.rank-a.rank||byName(a.e.name,b.e.name))
 const filtered=words.length||status[0]||state.schema
 const reset='<button data-table-reset title="清空搜索和筛选并恢复默认排序">'+icon('x')+'重置</button>'
 const summary=filtered?'匹配 '+list.length+' / '+map.size+' 张':'共 '+map.size+' 张 · '+dictCount+' 张有字典'
 const heading='<div class="heading"><h2>数据表</h2><small class="tableSummary" role="status">'+summary+'</small>'
  +(list.length?'<small class="tableGuide">点击表名查看血缘，点击字段数查看字典</small>':'')+'</div>'
 const select=(name,label,items)=>'<select data-table-option="'+name+'" aria-label="'+label+'" title="'+label+'">'+items.map(([key,value])=>'<option value="'+esc(key)+'"'+(state[name]===key?' selected':'')+'>'+esc(value)+'</option>').join('')+'</select>'
 const schemaOptions=[['','全部库 / Schema'],...[...schemas].sort((a,b)=>byName(a[1].name,b[1].name)).map(([k,s])=>[k,s.name+' · '+s.count])]
 if(state.schema&&!schemas.has(state.schema))schemaOptions.push([state.schema,state.schema.slice(1)+' · 0'])
 const filters='<div class="tableFilters">'+select('schema','按库或 Schema 筛选',schemaOptions)
  +select('status','按字典状态筛选',statuses.map(([key,label],i)=>[key,label+' · '+counts[i]]))
  +(filtered||sort[0]?reset:'')+'<span>排序</span>'+select('sort','数据表排序',orders)+'</div>'
 const start='<div class="explore tablesPage">'+heading+filters
 if(!list.length)return start+'<div class="empty"><div class="hero"><em>'+icon('table-2')+'</em><h1>'+(map.size?'没有匹配的数据表':'还没有数据表')+'</h1><p>'+(map.size?'换个关键词，或重置筛选条件。':'归档建表语句或包含表引用的 SQL 后，这里就会显示数据表。')+'</p></div></div></div>'

 const ids=new Map(tabs.map((name,i)=>[name,i]))
 const go=(e,view)=>'data-view="'+view+'" data-target="'+ids.get(e.name)+'"'
 const pages=Math.ceil(list.length/pageSize)
 const page=Math.max(1,Math.min(pages,Math.trunc(state.page)||1))
 const offset=(page-1)*pageSize
 function row({e,hits}){
  const split=e.name.lastIndexOf('.')+1
  const name='<button class="tableLink" '+go(e,'数据血缘')+' title="'+esc(e.name)+' · 查看数据血缘"><span>'+esc(e.name.slice(0,split))+'</span>'+esc(e.name.slice(split))+'</button>'
  const label=e.chineseName||e.comment||'—'
  const rename=dictionary(e)?'<button class="renameBtn" data-rename="'+esc(e.name)+'" title="改中文名并同步 DDL" aria-label="改中文名">'+icon('pencil')+'</button>':''
  const dict=dictionary(e)?'<button class="dictLink" '+go(e,'数据字典')+' title="查看数据字典">'+(e.fields.length?e.fields.length+' 字段':'无字段')+'</button>':'<span class="muted">无字典</span>'
  const related=(role,n)=>n?'<button class="tableDocs" data-docs="'+role+'" data-focus="'+ids.get(e.name)+'" title="查看'+n+' 条'+(role==='sql'?'引用数据集':'DDL 记录')+'">'+n+'</button>':'0'
  const fields=hits.slice(0,8).map(f=>f.name+(f.comment?' · '+f.comment:''))
  const match=hits.length?'<button class="fieldHit" '+go(e,'数据字典')+' title="'+esc(fields.join('、')+(hits.length>8?'…':''))+'">匹配字段'+(hits.length>1?' × '+hits.length:'')+'　'+esc(fields[0])+'</button>':''
  return '<tr><td>'+name+(e.dropped?'<span class="dropTag">已 DROP</span>':'')+match+'</td>'
   +'<td><div class="tableLabel"><span title="'+esc(label)+'">'+esc(label)+'</span>'+rename+'</div></td>'
   +'<td>'+dict+'</td><td>'+related('sql',e.sql.size)+'</td><td>'+e.up.size+'</td><td>'+e.down.size+'</td><td>'+related('docs',e.docs.size)+'</td></tr>'
 }
 const pager=pages===1?'':'<div class="tablePager"><span>第 '+(offset+1)+'–'+Math.min(list.length,offset+pageSize)+' 张，共 '+list.length+' 张</span>'
  +'<button data-table-page="'+(page-1)+'"'+(page===1?' disabled':'')+'>上一页</button>'+page+' / '+pages
  +'<button data-table-page="'+(page+1)+'"'+(page===pages?' disabled':'')+'>下一页</button></div>'
 const table='<table class="tableIndex"><thead><tr><th>表名</th><th>中文名</th><th>数据字典</th><th>引用数据集</th><th>上游</th><th>下游</th><th>DDL</th></tr></thead><tbody>'+list.slice(offset,offset+pageSize).map(row).join('')+'</tbody></table>'
 return start+table+pager+'</div>'
}
