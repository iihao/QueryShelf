import {sqlSteps,queryDiagram,tableDiagram,connectionPath,tracePaths} from './diagram.js'
import {createCamera} from './graphCamera.js'
import {lineageDirective} from './catalog.js'
import {NODE,COLUMN,TONES} from './lineageGeometry.js'

const short=name=>name.split('.').at(-1)
const schema=name=>name.split('.').slice(0,-1).join('.')||'未指定库'
const annotation=e=>e.chineseName&&e.chineseName!==e.name?e.chineseName:e.comment||''
const label=n=>n.group?n.group+' · '+n.members.length+' 张':n.entry?.name||n.row.name
const toneOf=n=>n.row?'sql':!n.level?'mid':n.level<0?'up':'down'
const newState=()=>({depth:3,direction:'both',expanded:new Set(),tree:false,wide:false,details:true,step:0})

export function createLineageView({$,esc,icon,icons,date,render,edit,focusTable}){
 let camera=null,state=newState(),view=null,focus=null
 const btn=(key,symbol,title,text='',attrs='')=>'<button data-graph="'+key+'"'+(text?'':' class="lnIconButton"')+' title="'+esc(title)+'" aria-label="'+esc(title)+'"'+attrs+'>'+(symbol?icon(symbol):'')+(text?'<span>'+esc(text)+'</span>':'')+'</button>'
 const directoryTitle=()=>state.tree?'收起表目录':'打开表目录'
 const field=(key,title,options,value)=>'<label class="lnField"><span>'+esc(title)+'</span><select data-graph-option="'+key+'" aria-label="'+esc(title)+'">'+
  options.map(([v,name])=>'<option value="'+esc(String(v))+'"'+(String(v)===String(value)?' selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label>'
 const mode=row=>view.ctx.lineage[row.id]?'手动指定':lineageDirective(row.raw)?'注释指令':'自动解析'
 const pageVars=()=>'--ln-node-w:'+NODE.w+'px;--ln-node-h:'+NODE.h+'px;--ln-slim-h:'+NODE.slimH+'px'

 function off(){
  camera?.destroy();camera=null
  document.body.classList.remove('fullLineage')
 }
 function reset(queryId='',wide=false){state={...newState(),wide,queryId}}
 function refresh(){state.selected=null;state.position=null;render()}

 function fitDensity(model){
  const levels=new Map()
  for(const n of model.nodes){if(!levels.has(n.level))levels.set(n.level,[]);levels.get(n.level).push(n)}
  for(const nodes of levels.values()){
   if(nodes.length<5||nodes.some(n=>n.group))continue
   for(const n of nodes){n.slim=true;n.y*=0.72}
  }
  if(levels.size>=5)for(const n of model.nodes)n.x*=0.9
 }
 function areaOf(model){
  const half=NODE.w/2,xs=model.nodes.map(n=>n.x),ys=model.nodes.map(n=>n.y)
  const area={left:Math.min(...xs)-half-9,right:Math.max(...xs)+half+9,top:Math.min(...ys)-NODE.h/2-3,bottom:Math.max(...ys)+NODE.h/2+3}
  if(model.edges.some(e=>e.from.x>=e.to.x||e.to.x-e.from.x>COLUMN+76)){area.top-=24;area.right+=32;area.left-=32}
  return area
 }

 function nodeCopy(n){
  const {row,entry,group,level}=n
  if(group){
   const names=n.members.map(m=>short(m.name))
   return {tone:toneOf(n),symbol:'layers',kicker:level>0?'结果库':'来源库',chip:n.members.length+' 张表',
    title:group,sub:names.slice(0,2).join('、')+(names.length>2?' 等':''),
    tip:n.members.map(m=>m.name).join('\n')+'\n双击展开分组'}
  }
  if(row)return {tone:'sql',symbol:'file-code-2',kicker:'SQL',chip:n.definition?'定义':view.model.reference?'查询':'加工',
   title:row.name,sub:level&&view.model.reference?'查询引用':mode(row),tip:row.name}
  return {tone:toneOf(n),symbol:'table-2',kicker:schema(entry.name),
   chip:!level?'当前表':entry.fields.length?entry.fields.length+' 字段':level<0?'上游':'下游',
   title:short(entry.name),sub:annotation(entry)||entry.sql.size+' 条 SQL · '+entry.docs.size+' 条 DDL',
   tip:entry.name+(annotation(entry)?'\n'+annotation(entry):'')+'\n双击以此表为中心'}
 }
 function nodeHTML(n,i){
  const d=nodeCopy(n)
  const style='left:'+(n.x-NODE.w/2)+'px;top:'+(n.y-(n.slim?NODE.slimH:NODE.h)/2)+'px'
  return '<button class="lnNode '+d.tone+(n.group?' aggregate':'')+(n.slim?' slim':'')+'" data-point="'+i+'" style="'+style+'" title="'+esc(d.tip)+'">'+
   '<span class="lnKicker">'+icon(d.symbol)+'<span>'+esc(d.kicker)+'</span><small>'+esc(d.chip)+'</small></span>'+
   '<span class="lnName">'+esc(d.title)+'</span><span class="lnSub">'+esc(d.sub)+'</span></button>'
 }
 function edgeHTML(e,i){
  const tone=e.usage?'use':e.to.level<=0?'up':'down'
  const path=connectionPath(e.from,e.to,view.area.top+24)
  const name=label(e.source||e.from)+' → '+label(e.target||e.to)+' · '+e.rows.size+' 条 SQL'
  return '<g data-curve="'+i+'" role="button" tabindex="0" aria-label="'+esc(name)+'" class="lnEdge '+tone+'"><title>'+esc(name)+'</title><path class="lnHit" d="'+path+'"/><path class="lnStroke" d="'+path+'" stroke="'+TONES[tone]+'" marker-end="url(#arr-'+tone+')"/></g>'
 }
 function edgesSVG(model){
  const markers=Object.entries(TONES).map(([k,v])=>'<marker id="arr-'+k+'" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L7 3.5L0 7Z" fill="'+v+'"/></marker>').join('')
  return '<svg class="lnLines" width="1" height="1" xmlns="http://www.w3.org/2000/svg"><defs>'+markers+'</defs>'+model.edges.map(edgeHTML).join('')+'</svg>'
 }
 function legend(model){
  const items=[]
  if(model.nodes.some(n=>!n.row&&n.level<0))items.push(['up','上游'])
  if(model.nodes.some(n=>n.row&&(view.row&&n.level===0||Math.abs(n.level)===0.5)))items.push(['sql','SQL'])
  if(model.nodes.some(n=>!n.row&&n.level===0))items.push(['mid','当前表'])
  if(model.nodes.some(n=>!n.row&&n.level>0))items.push(['down','下游'])
  if(model.edges.some(e=>e.usage))items.push(['use','查询引用'])
  return items.length?'<span class="lnLegend">'+items.map(([t,l])=>'<span><i class="tone-'+t+'"></i>'+l+'</span>').join('')+'</span>':''
 }
 function hint(model,row){
  if(model.truncated)return '当前仅展示部分关系，请缩小范围'
  if(model.moreQueries)return '另有 '+model.moreQueries+' 条查询见下方'
  if(!model.edges.length)return '暂无上下游，选择其他表或为 SQL 设置上下游'
  if(model.reference)return '虚线表示查询引用，未推断写入表'
  if(state.expanded.size)return ''
  if(model.nodes.some(n=>n.group))return '同库来源已分组，选择分组可展开'
  return '点击连线查看 SQL，双击表名追溯'
 }

 function graph({tree,entry,map,tabs,rows,lineage,match,q}){
  const ctx={rows,lineage,map,match}
  const indices=new Map(tabs.map((t,i)=>[t.toLowerCase(),i]))
  const recordIds=new Map(rows.map((r,i)=>[r,i]))
  focus=entry
  if(state.q!==q){state.q=q;state.tree=!!q||state.tree;state.position=null;state.selected=null}
  if(state.name!==entry.name){state.name=entry.name;state.position=null;state.selected=null;state.expanded.clear()}
  const row=state.queryId&&rows.find(r=>r.id===state.queryId)||null
  if(!row)state.queryId=''
  const steps=row?sqlSteps(row):[]
  if(!steps[state.step])state.step=0
  const model=row?queryDiagram(row,steps[state.step],map,state.expanded):tableDiagram(entry,state)
  fitDensity(model)
  view={ctx,indices,recordIds,row,steps,model,area:areaOf(model)}
  return pageHTML(tree)
 }

 function toolbar(row,steps){
  const title=row?.name||focus.name
  const meta=(row?'SQL 血缘':view.model.reference?'查询引用':'数据血缘')+' · '+view.model.tableCount+' 张表'+(!row&&!view.model.reference?' · '+view.model.edgeCount+' 条关系':'')
  const controls=row?
   (steps.length>1?field('step','语句',steps.map((s,i)=>[i,'第 '+(s.index+1)+' 条 · '+s.action.toUpperCase()]),state.step):'')+btn('edit','pencil','设置上下游','设置上下游'):
   field('direction','方向',[['both','上下游'],['up','仅上游'],['down','仅下游']],state.direction)+
   field('depth','层级',[[1,'1 层'],[2,'2 层'],[3,'3 层'],[5,'5 层'],[Infinity,'全部层级']],state.depth)+
   btn('simple','list','切换至直接关系列表')
  return '<div class="lnToolbar">'+
   btn('directory','panel-left',directoryTitle(),'表目录',' aria-pressed="'+state.tree+'"')+
   '<div class="lnHeading"><h2 title="'+esc(title)+'">'+esc(title)+'</h2><small title="'+esc(meta)+'">'+esc(meta)+'</small></div>'+
   '<div class="lnToolbarActions">'+controls+'<span class="lnDivider"></span>'+
   btn('wide',state.wide?'minimize-2':'maximize-2',state.wide?'退出大图工作区':'放大工作区')+'</div></div>'
 }
 function pageHTML(tree){
  const {model,row}=view,hintText=hint(model,row)
  const empty=!model.edges.length?'<div class="lnEmpty">'+icon('workflow')+'<strong>暂无上下游关系</strong><small>可在 SQL 详情中设置上游表与结果表</small></div>':''
  const controls=legend(model)+'<span class="lnHint" title="'+esc(hintText)+'">'+esc(hintText)+'</span>'+
   (state.expanded.size?btn('collapse','layers','收起分组'):'')+
   '<div class="lnZoom">'+btn('minus','minus','缩小')+'<span id="lnZoom">'+Math.round((state.position?.scale??1)*100)+'%</span>'+btn('plus','plus','放大')+'</div>'+
   '<span class="lnDivider"></span>'+btn('fit','scan','适配整图')+btn('center','locate-fixed','定位中心')
  return '<div class="lnPage" style="'+pageVars()+'">'+toolbar(row,view.steps)+
   '<div class="lnBody"><div class="lnShelf"'+(state.tree?'':' hidden')+'>'+tree+'</div>'+
   '<div class="lnCanvas"><div class="lnViewport" tabindex="0" aria-label="血缘画布，拖动平移，滚轮或双指捏合缩放">'+empty+
   '<div class="lnWorld">'+edgesSVG(model)+model.nodes.map(nodeHTML).join('')+'</div></div>'+
   '<div class="lnControls">'+controls+'</div></div></div>'+
   '<div class="lnDetails">'+detailsHTML()+'</div></div>'
 }

 function activeSelection(){
  const s=state.selected,m=view.model
  if(s&&s.curve!=null&&m.edges[s.curve])return s
  if(s&&s.point!=null&&m.nodes[s.point])return s
  return {point:Math.max(0,m.nodes.findIndex(n=>n.level===0))}
 }
 function tableActions(entry,center){
  const idx=view.indices.get(entry.name.toLowerCase())
  return (!center?btn('focus','locate-fixed','以此表为中心','以此表为中心'):'')+
   (entry.docs.size?'<button data-view="数据字典" data-target="'+idx+'">'+icon('book-open')+'数据字典</button>':'')+
   '<button id="ai" data-focus="'+idx+'" title="复制本表和上下游的结构 JSON">'+icon('copy')+'AI 上下文</button>'
 }
 function records(set,heading){
  if(!set.size)return ''
  const focusIdx=view.indices.get(focus.name.toLowerCase())
  return '<div class="lnRecords"><h4>'+esc(heading)+'<small>'+set.size+'</small></h4>'+
   [...set].reverse().map(r=>'<button class="dataset" data-doc="'+view.recordIds.get(r)+'" data-focus="'+focusIdx+'" title="'+esc(r.name)+'">'+
    '<b class="SQL">SQL</b><span class="lnRecordName">'+esc(r.name)+'</span>'+
    '<small class="lnRecMeta"><span class="lnMode">'+mode(r)+'</span><time>'+esc(date(r.time))+'</time></small>'+icon('chevron-right')+'</button>').join('')+'</div>'
 }
 function detailsHTML(){
  const sel=activeSelection(),node=view.model.nodes[sel.point],edge=view.model.edges[sel.curve]
  let title='',sub='',tools='',body=''
  if(edge){
   title=label(edge.source||edge.from)+' → '+label(edge.target||edge.to)
   sub=edge.usage?'查询引用':edge.links?.length>1?edge.links.length+' 对表关系':'连线依据'
   body=records(edge.rows,'关联 SQL')
  }else if(node?.entry){
   const e=node.entry
   title=e.name
   sub=(annotation(e)?annotation(e)+' · ':'')+e.up.size+' 上游 · '+e.down.size+' 下游 · '+e.fields.length+' 字段'
   tools=tableActions(e,node.level===0)
   body=(node.level===0?view.ctx.match:'')+records(e.sql,'关联 SQL 数据集')+records(e.docs,'DDL 记录')
  }else if(node?.group){
   title=node.group+' · '+node.members.length+' 张表'
   sub='选择表名追溯该表'
   tools=btn('expand','layers','在图中展开','在图中展开')
   body='<div class="lnMembers">'+node.members.map(e=>'<button data-view="数据血缘" data-target="'+view.indices.get(e.name.toLowerCase())+'" title="'+esc(e.name)+'">'+icon('table-2')+'<span>'+esc(short(e.name))+'</span></button>').join('')+'</div>'
  }else if(node?.row){
   title=node.row.name
   sub='SQL · '+mode(node.row)
   tools=state.queryId?'':btn('edit','pencil','设置上下游','设置上下游')
   body=records(new Set([node.row]),'归档 SQL')
  }
  const toggle=btn('details',state.details?'chevron-down':'chevron-up',state.details?'收起详情':'展开详情','',' aria-expanded="'+state.details+'"')
  return '<div class="lnInspector"><div class="lnInspectMain"><h3 title="'+esc(title)+'">'+esc(title)+'</h3><small title="'+esc(sub)+'">'+esc(sub)+'</small></div>'+
   '<div class="lnInspectActions">'+tools+toggle+'</div></div>'+
   (state.details?'<div class="lnInfo">'+(body||'<p class="lnMuted">未归档相关 SQL</p>')+'</div>':'')
 }
 function updateDetails(){
  const el=$('.lnDetails')
  if(el){el.innerHTML=detailsHTML();icons()}
 }

 function paint(sel){
  const {model}=view
  const edge=sel.curve!=null?model.edges[sel.curve]:null,node=sel.point!=null?model.nodes[sel.point]:null
  const near=new Set(node?[node]:[])
  const path=edge?new Set([edge]):node?tracePaths(model.edges,node):new Set()
  $('.lnLines')?.querySelectorAll('.lnEdge').forEach((line,i)=>{
   const e=model.edges[i],hot=path.has(e)
   if(hot){near.add(e.from);near.add(e.to)}
   line.classList.toggle('hot',hot)
   line.classList.toggle('dim',!hot)
   line.classList.toggle('chosen',!!edge&&i===sel.curve)
  })
  $('.lnWorld')?.querySelectorAll('.lnNode').forEach((el,i)=>{
   el.classList.toggle('lit',near.has(model.nodes[i]))
   el.classList.toggle('chosen',!!node&&i===sel.point)
  })
 }
 function select(selection){
  state.selected=selection;state.details=true
  paint(selection);updateDetails()
 }
 function toggleTree(){
  state.tree=!state.tree
  const shelf=$('.lnShelf')
  if(shelf)shelf.hidden=!state.tree
  const button=$('[data-graph=directory]')
  if(button){
   button.setAttribute('aria-pressed',String(state.tree))
   button.setAttribute('aria-label',directoryTitle())
   button.title=directoryTitle()
  }
  if(state.tree)$('.lnShelf .current')?.scrollIntoView({block:'nearest'})
 }
 function wide(){state.wide=!state.wide;state.position=null;render()}

 function mount(){
  const page=$('.lnPage')
  if(!page)return
  document.body.classList.toggle('fullLineage',state.wide)
  const viewport=$('.lnViewport'),world=$('.lnWorld')
  camera=createCamera(viewport,world,{bounds:view.area,initial:state.position,onChange(v){
   state.position=v
   $('#lnZoom').textContent=Math.round(v.scale*100)+'%'
   viewport.style.backgroundPosition=v.x+'px '+v.y+'px'
  }})
  if(state.selected)paint(activeSelection())
  if(state.tree)$('.lnShelf .current')?.scrollIntoView({block:'nearest'})
  const hit=e=>{
   const el=e.target.closest('[data-point],[data-curve]')
   if(!el)return null
   return el.dataset.point!=null?{point:Number(el.dataset.point)}:{curve:Number(el.dataset.curve)}
  }
  page.addEventListener('change',e=>{
   const key=e.target.dataset.graphOption
   if(!key)return
   state[key]=key==='direction'?e.target.value:Number(e.target.value)
   state.expanded.clear();refresh()
  })
  page.addEventListener('click',e=>{
   const h=hit(e)
   if(h){select(h);return}
   const action=e.target.closest('[data-graph]')?.dataset.graph
   if(!action)return
   const n=view.model.nodes[activeSelection().point]
   switch(action){
    case 'simple':state.simple=true;state.wide=false;render();break
    case 'directory':toggleTree();break
    case 'plus':camera?.zoom(1.18);break
    case 'minus':camera?.zoom(1/1.18);break
    case 'center':camera?.center();break
    case 'fit':camera?.fit();break
    case 'details':
     state.details=!state.details;updateDetails()
     if(e.detail===0)$('[data-graph=details]')?.focus({preventScroll:true})
     break
    case 'focus':if(n?.entry)focusTable(n.entry.name);break
    case 'expand':if(n?.group){state.expanded.add(n.id);refresh()}break
    case 'collapse':state.expanded.clear();refresh();break
    case 'edit':if(state.queryId||n?.row)edit(state.queryId||n.row.id);break
    case 'wide':wide();break
   }
  })
  world.addEventListener('pointerover',e=>{const h=hit(e);if(h)paint(h)})
  world.addEventListener('pointerout',e=>{
   if(e.relatedTarget?.closest?.('[data-point],[data-curve]'))return
   if(state.selected)paint(activeSelection())
   else world.querySelectorAll('.hot,.dim,.lit').forEach(el=>el.classList.remove('hot','dim','lit'))
  })
  world.addEventListener('keydown',e=>{
   const h=hit(e)
   if(h?.curve!=null&&(e.key==='Enter'||e.key===' ')){e.preventDefault();select(h)}
  })
  world.addEventListener('dblclick',e=>{
   const n=view.model.nodes[hit(e)?.point]
   if(n?.entry&&n.level)focusTable(n.entry.name)
   if(n?.group){state.expanded.add(n.id);refresh()}
  })
 }

 return {off,reset,mount,graph,wide,
  get wideOpen(){return state.wide},get queryId(){return state.queryId},get name(){return focus?.name},
  get simple(){return !!state.simple},
  snapshot:()=>({...state,expanded:new Set(state.expanded)}),
  restore:s=>{state={...s,expanded:new Set(s.expanded)}},
  pick:()=>{reset('',state.wide);state.tree=true}}
}
