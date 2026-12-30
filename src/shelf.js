import {tagsFor} from './tags.js'
import {isDataset} from './retrieve.js'
import {creatorLabel} from './teamCore.js'
import {catalogIndex,criteria,findDocuments,groupDocuments,groupLabels,sortLabels,viewKey,kinds,modified} from './library.js'

const dates=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit'})
const times=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
const stamp=t=>new Date(t).toDateString()===new Date().toDateString()?times.format(t):dates.format(t)
const batchSize=60
const limit=1000
export function createShelf({$,esc,icon,badge,toast,send}){
 let index=catalogIndex([],new Map()),tags=[],f={},pins=[],pin=-1
 let group='date',sort='auto',compact=false,expanded=false,amount=batchSize,multi=false,anchor=null
 let query=null,groups=[],words=[],hits=[],resetScroll=true
 const folded=new Set(),picked=new Set(),taggable=new Set()
 const search=$('header input'),dlg=$('#shelfFilters')
 function preferences(data){
  if(!data)return
  let config
  try{config=JSON.parse(data)}catch{return}
  if(Object.hasOwn(groupLabels,config?.group))group=config.group
  if(Object.hasOwn(sortLabels,config?.sort))sort=config.sort
  compact=config?.compact===true
  if(Array.isArray(config?.pins))pins=config.pins.filter(p=>p&&typeof p.name==='string'&&p.f).map(p=>({name:p.name,f:criteria(p.f)}))
 }
 function persist(){send('shelfPreferences',{value:JSON.stringify({group,sort,pins,compact})})}
 function refresh(rows,map){
  index=catalogIndex(rows,map)
  tags=tagsFor(rows)
  query=null
 }
 function stopPicking(){multi=false;picked.clear();anchor=null}
 function reset(){
  query=null;amount=batchSize;folded.clear();resetScroll=true;anchor=null
 }
 function apply(next,saved=-1){
  f=criteria(next);pin=saved;search.value=f.q||''
  reset();stopPicking()
 }
 function select(key){
  if(key.startsWith('@')){
   const n=Number(key.slice(1))
   if(pins[n])apply(pins[n].f,n)
  }else apply(key.startsWith('#')?{tag:key.slice(1)}:key==='我的收藏'?{star:true}:key==='未打标签'?{untagged:true}:{})
 }
 function input(){
  f=criteria({...f,q:search.value})
  reset()
  picked.clear()
 }
 function sidebar(nav){
  const pinned=pins.length?'<h5>常用筛选</h5>'+pins.map((p,i)=>nav('@'+i,'bookmark','',p.name)).join(''):''
  const top=expanded?tags:tags.slice(0,5)
  if(!expanded&&f.tag&&!top.some(([t])=>t===f.tag)){
   const entry=tags.find(([t])=>t===f.tag)
   if(entry)top.push(entry)
  }
  const tagList=tags.length?'<h5>标签 <small>'+tags.length+'</small></h5>'+top.map(([t,n])=>nav('#'+t,'tag',n,t)).join('')+
    (tags.length>5?'<button class="nav moreTags" data-shelf="tags">'+icon(expanded?'chevron-up':'chevron-down')+(expanded?'收起标签':'全部标签')+'</button>':''):''
  return {pinned,tagList}
 }
 function chips(){
  const labels={ddl:f.ddl==='only'?'仅看 DDL':f.ddl?'包含 DDL':'',tag:f.tag?'#'+f.tag:'',schema:f.schema?f.schema.slice(1)||'未指定库':'',ref:f.ref&&(f.role==='sql'?'引用 · ':f.role==='docs'?'定义 · ':'')+f.ref,
   days:f.days===1?'今天':f.days?'近 '+f.days+' 天':'',star:f.star?'我的收藏':'',untagged:f.untagged?'未打标签':''}
  const only=viewKey(f)
  return Object.entries(labels).filter(([,v])=>v&&(pin>=0||v!==only)).map(([key,v])=>
   '<button data-shelf="remove" data-key="'+key+'" title="移除条件 · '+esc(v)+'"><span>'+esc(v)+'</span>'+icon('x')+'</button>').join('')
 }
 const option=(v,label,value)=>'<option value="'+esc(v)+'"'+(v===value?' selected':'')+'>'+esc(label)+'</option>'
 function dropdown(key,title,all,value,symbol){
  return '<label class="orderChoice">'+icon(symbol)+'<select data-order="'+key+'" aria-label="'+title+'" title="'+title+'">'+Object.entries(all).map(([v,label])=>option(v,label,value)).join('')+'</select></label>'
 }
 function selectedDatasets(){
  return picked.size?query.filter(r=>picked.has(r.id)&&isDataset(r)):[]
 }
 function batchBar(){
  const count=selectedDatasets().length
  const tip=count?'将选中的 '+count+' 个 SQL 数据集加入当前 AI 会话，保留草稿':'选择含查询的 SQL 数据集'
  return '<div class="batchBar"><button data-shelf="all">'+(picked.size&&picked.size===taggable.size?'取消全选':'全选')+'</button><small>已选 '+picked.size+'</small>'+
   '<button data-shelf="label" title="批量标签"'+(!picked.size?' disabled':'')+'>'+icon('tag')+'标签</button>'+
   '<button data-shelf="datasets" title="'+tip+'"'+(!count?' disabled':'')+'>'+icon('sparkles')+'加入 AI'+(count&&count!==picked.size?' · '+count:'')+'</button></div>'
 }
 function toolbar(){
  const filters=chips(),name=pin>=0?pins[pin].name:viewKey(f)
  const types=['',...kinds.filter(k=>index.counts.has(k)||f.kind===k)].map(k=>
   '<button data-shelf="type" data-kind="'+k+'" aria-pressed="'+((f.kind||'')===k)+'">'+(k||'全部')+'</button>').join('')
  const density=compact?'显示摘要':'紧凑显示'
  const showGroup=words.length&&sort==='auto'?'none':group
  const toggle='<button data-shelf="compact" title="'+density+'" aria-label="'+density+'" aria-pressed="'+compact+'">'+icon(compact?'list-collapse':'list')+'</button>'
  const choices={...sortLabels,auto:f.q?'相关度优先':'默认排序'}
  if(!f.q&&sort!=='new')delete choices.new
  const controls=multi?batchBar():
   '<div class="listOrder">'+dropdown('group','片段分组',groupLabels,showGroup,'layers')+dropdown('sort','默认按最新归档，搜索时优先显示最相关的片段',choices,sort,'arrow-down-wide-narrow')+toggle+'</div>'
  return '<div class="shelfHead"><div class="listTitle"><h2 title="'+esc(name)+'">'+esc(name)+'</h2><small>'+hits.length+'</small><button title="组合筛选并保存到侧栏" data-shelf="filters" class="'+(filters||pin>=0?'activeFilter':'')+'">'+icon('list-filter')+'筛选</button><button data-shelf="multi"'+(!multi&&!taggable.size?' hidden':'')+' aria-pressed="'+multi+'">'+(multi?'完成':'多选')+'</button></div>'+
   '<div class="typeBar">'+types+'</div>'+(filters?'<div class="facets">'+filters+'</div>':'')+controls+'</div>'
 }
 function highlight(s){
  if(!words.length)return esc(s)
  const lower=s.toLowerCase(),ranges=[]
  for(const w of words){
   const i=lower.indexOf(w)
   if(i>=0)ranges.push([i,i+w.length])
  }
  let out='',at=0
  for(const [start,end] of ranges.sort((a,b)=>a[0]-b[0]||b[1]-a[1])){
   if(start<at)continue
   out+=esc(s.slice(at,start))+'<mark>'+esc(s.slice(start,end))+'</mark>';at=end
  }
  return out+esc(s.slice(at))
 }
 function card({doc,snippet},i,id){
  const {row:r,primary,kind,refs}=doc
  const selected=picked.has(r.id)
  const check=multi&&!doc.ddl?'<button class="pick" data-shelf="pick" data-index="'+i+'" role="checkbox" aria-checked="'+selected+'" aria-label="选择 '+esc(r.name)+'">'+(selected?icon('check'):'')+'</button>':''
  const context=refs.find(t=>words.some(w=>t.key.includes(w)||t.comment.toLowerCase().includes(w)))||primary
  const sample=snippet||(context?(context.comment&&context.comment!==context.name?context.comment+' · ':'')+context.name:r.body.slice(0,130).replace(/\s+/g,' ').replace(/^#+\s*/,''))
  const labels=doc.ddl?'':(r.tags||[]).map(t=>'#'+t).join('  ')
  const compactPreview=compact&&words.length&&!words.some(w=>labels.toLowerCase().includes(w))?sample:labels
  const creator=r.createdBy?creatorLabel(r.createdBy):''
  const groupInfo=r.group&&r.groupTotal>1?'同组 '+r.groupIndex+'/'+r.groupTotal:''
  return '<div class="shelfRow'+(id===r.id?' selected':'')+(selected?' checked':'')+'">'+check+
   '<button class="entry" data-row="'+i+'" title="'+esc(r.name)+'" aria-current="'+(id===r.id)+'">'+
   '<span class="entryTitle">'+badge(kind)+'<span>'+highlight(r.name)+'</span>'+(r.star?icon('star'):'')+'</span>'+
   '<span class="entryPreview"><span>'+highlight(sample)+'</span>'+(!snippet&&refs.length>1?'<small>+'+(refs.length-1)+'</small>':'')+'</span>'+
   '<span class="entryInfo"><span>'+(compactPreview?highlight(compactPreview):'')+'</span>'+(creator?'<small class="entryCreator" title="创建人">'+esc(creator)+'</small>':'')+(groupInfo?'<small>'+groupInfo+'</small>':'')+'<time>'+stamp(sort==='modified'?modified(r):r.time)+'</time></span></button></div>'
 }
 function hasHiddenDDL(){
  return f.role!=='docs'&&!f.ddl&&!f.tag&&!f.untagged&&(!f.kind||f.kind==='SQL')&&
   findDocuments(index,{...f,ddl:'only'}).hits.length>0
 }
 function prepare(){
  if(query)return query
  const found=findDocuments(index,f,sort)
  words=found.words
  // For full-text searches, keep the best hit first across all date buckets.
  groups=groupDocuments(found.hits,words.length&&sort==='auto'?'none':group,sort)
  hits=groups.flatMap(g=>g.items)
  taggable.clear()
  for(const {doc} of hits)if(!doc.ddl)taggable.add(doc.row.id)
  for(const id of picked)if(!taggable.has(id))picked.delete(id)
  query=hits.map(h=>h.doc.row)
  return query
 }
 const groupIds=g=>g.items.filter(h=>!h.doc.ddl).map(h=>h.doc.row.id)
 function list(id,reveal=false){
  const scroll=resetScroll?0:$('.resultsScroll')?.scrollTop||0
  resetScroll=false
  if(reveal){
   const n=hits.findIndex(h=>h.doc.row.id===id)
   if(n>=0){
    amount=Math.max(amount,n+1)
    const target=groups.find(g=>g.items.includes(hits[n]))
    if(target)folded.delete(target.key)
   }
  }
  let html='',i=0,budget=amount
  for(const [n,g] of groups.entries()){
   if(budget<=0)break
   const closed=folded.has(g.key)
   if(g.name){
    const ids=multi?groupIds(g):[]
    html+='<div class="shelfGroup"><button data-shelf="fold" data-index="'+n+'" aria-expanded="'+!closed+'" title="'+esc(g.name)+'">'+icon(closed?'chevron-right':'chevron-down')+'<span>'+esc(g.name)+'</span><small>'+g.items.length+'</small></button>'+
     (ids.length?'<button data-shelf="pickGroup" data-index="'+n+'">'+(ids.every(id=>picked.has(id))?'取消本组':'选本组')+'</button>':'')+'</div>'
   }
   if(closed){i+=g.items.length;budget--;continue}
   for(const item of g.items){
    if(budget<=0)break
    html+=card(item,i++,id);budget--
   }
  }
  if(i<hits.length)html+='<button class="loadMore" data-shelf="more">显示更多 · 还有 '+(hits.length-i)+' 条</button>'
  if(!hits.length)html='<p class="noHits">没有符合条件的片段</p>'
  return {html:'<article class="shelf'+(compact?' compact':'')+'">'+toolbar()+'<div class="resultsScroll">'+html+'</div></article>',scroll}
 }
 function batch(ids,remove){
  const next=new Set(picked)
  for(const id of ids)if(taggable.has(id))remove?next.delete(id):next.add(id)
  if(next.size>limit)return toast('一次最多整理 1000 条，请按库或日期缩小范围')
  picked.clear();for(const id of next)picked.add(id)
 }
 function click(b,shift,openBatch){
  const {shelf:action,index:n,key,kind}=b.dataset
  switch(action){
   case 'filters':open();return 'dialog'
   case 'tags':expanded=!expanded;return 'sidebar'
   case 'type':apply({...f,kind});return 'filter'
   case 'remove':apply({...f,[key]:undefined});return 'filter'
   case 'includeDDL':apply({...f,ddl:'include'});return 'filter'
   case 'compact':compact=!compact;persist();break
   case 'more':amount+=batchSize;break
   case 'fold':{
    const {key}=groups[n]
    if(folded.has(key))folded.delete(key);else folded.add(key)
    break
   }
   case 'multi':if(multi)stopPicking();else multi=true;break
   case 'pick':{
    const i=Number(n),from=shift&&anchor!==null?anchor:i
    const range=Array.from($('.resultsScroll').querySelectorAll('[data-row]'),b=>Number(b.dataset.row))
     .filter(n=>n>=Math.min(i,from)&&n<=Math.max(i,from))
    batch(range.map(n=>query[n].id),picked.has(query[i].id));anchor=i;break
   }
   case 'pickGroup':{
    const ids=groupIds(groups[n])
    batch(ids,ids.every(id=>picked.has(id)));anchor=null;break
   }
   case 'all':batch(taggable,picked.size===taggable.size);anchor=null;break
   case 'label':openBatch(query.filter(r=>picked.has(r.id)));return 'dialog'
  }
  return 'list'
 }
 function order(key,v){
  if(key==='sort')sort=v
  else{group=v;if(f.q&&sort==='auto')sort='new'}
  persist();reset()
 }
 const data=()=>criteria({q:$('#filterQuery').value,tag:$('#filterTag').value.slice(1),untagged:$('#filterTag').value==='!',
  star:$('#filterStar').checked,ddl:$('#filterDDL').value,kind:$('#filterKind').value,days:$('#filterDays').value,schema:$('#filterSchema').value,ref:$('#filterTable').value,role:$('#filterRole').value})
 function fill(select,options,value){
  if(value&&!options.some(([k])=>k===value))options.push([value,value.replace(/^[@#]/,'')+' · 0'])
  $(select).innerHTML=options.map(([v,label])=>option(v,label,value||'')).join('')
 }
 function refs(schema,ref){
  const options=index.tables.filter(t=>!schema||t.schema===schema.slice(1)).map(t=>[t.key,t.name+(t.comment?' · '+t.comment:'')])
  fill('#filterTable',[['','全部关联表'],...options],ref)
 }
 function updateCount(schema=$('#filterSchema').value){
  const ddl=$('#filterDDL'),kind=$('#filterKind').value,tag=$('#filterTag'),role=$('#filterRole')
  const sql=!kind||kind==='SQL'
  role.disabled=!sql||!$('#filterTable').value
  if(role.disabled)role.value=''
  const docs=role.value==='docs'
  if(docs)ddl.value='only'
  else if(!sql||tag.value||ddl.disabled)ddl.value=''
  tag.disabled=ddl.value==='only'
  if(tag.disabled)tag.value=''
  ddl.disabled=!sql||docs||!!tag.value
  const schemaField=$('#filterSchema')
  if(schemaField.dataset.mode!==ddl.value||schemaField.value!==schema){
   const options=index.schemas.map(([name,{regular,ddl:n}])=>{
    const count=ddl.value==='only'?n:ddl.value==='include'?regular+n:regular
    return ['@'+name,(name||'未指定库')+' · '+count]
   })
   fill('#filterSchema',[['','全部库 / Schema'],...options],schema)
   schemaField.dataset.mode=ddl.value
  }
  $('#filterCount').textContent='匹配 '+findDocuments(index,data()).hits.length+' 条'
  $('#filterError').textContent=''
  $('#deletePin').textContent='移除常用筛选'
 }
 function populate(v){
  $('#filterQuery').value=v.q||''
  $('#filterStar').checked=!!v.star
  fill('#filterKind',[['','全部类型'],...kinds.map(k=>[k,k])],v.kind)
  fill('#filterDays',[['','全部时间'],['1','今天'],['7','近 7 天'],['30','近 30 天'],['90','近 90 天']],String(v.days||''))
  fill('#filterTag',[['','全部标签'],['!','未打标签'],...tags.map(([t,n])=>['#'+t,t+' · '+n])],v.tag?'#'+v.tag:v.untagged?'!':'')
  $('#filterDDL').disabled=false
  $('#filterDDL').value=v.ddl||''
  delete $('#filterSchema').dataset.mode
  refs(v.schema,v.ref)
  $('#filterRole').value=v.role||''
  updateCount(v.schema||'')
 }
 function open(){
  populate(f)
  $('#deletePin').hidden=pin<0
  $('#pinName').value=pins[pin]?.name||''
  $('#savePin').textContent=pin>=0?'更新常用筛选':'存为常用'
  dlg.showModal();$('#filterQuery').focus()
 }
 dlg.oninput=e=>{
  if(e.target.id==='filterSchema')refs(e.target.value,'')
  updateCount()
 }
 dlg.onkeydown=e=>{
  if(e.key==='Enter'&&!e.isComposing&&e.target.type==='text'){
   e.preventDefault();$(e.target.id==='pinName'?'#savePin':'#applyFilters').click()
  }
 }
 function confirm(b){
  if(b.id==='filterClear'){populate({});return false}
  if(b.id==='cancelFilters'){dlg.close();return false}
  if(b.id==='deletePin'&&pin>=0){
   if(b.textContent!=='确认移除'){b.textContent='确认移除';return false}
   pins.splice(pin,1);persist();apply({});toast('已移除常用筛选，片段仍在资料库')
  }else if(b.id==='savePin'){
   const name=$('#pinName').value.trim(),error=$('#filterError')
   if(!name){error.textContent='保存前请填写名称';$('#pinName').focus();return false}
   if(pins.some((p,i)=>i!==pin&&p.name===name)){error.textContent='已有同名筛选，请换个名称';return false}
   const i=pin<0?pins.length:pin
   pins[i]={name,f:data()}
   apply(pins[i].f,i);persist();toast('已保存到侧栏「常用筛选」')
  }else if(b.id==='applyFilters')apply(data())
  else return false
  dlg.close();return true
 }
 function snapshot(){return {f,name:pins[pin]?.name,scroll:$('.resultsScroll')?.scrollTop||0,amount,folded:[...folded]}}
 function restore(view){
  apply(view.f,pins.findIndex(p=>p.name===view.name))
  amount=view.amount;view.folded.forEach(key=>folded.add(key))
 }
 return {preferences,refresh,apply,select,open,sidebar,hasHiddenDDL,prepare,list,input,click,confirm,stopPicking,selectedDatasets,order,snapshot,restore,
  get key(){return pin>=0?'@'+pin:viewKey(f)},get picking(){return multi},get filters(){return f}}
}
