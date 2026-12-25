import {isDDL} from './library.js'

export function tagsFor(rows){
 const counts=new Map()
 for(const row of rows)if(!isDDL(row))for(const tag of row.tags||[])counts.set(tag,(counts.get(tag)||0)+1)
 return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'zh'))
}
export function parseTags(s,known=[]){
 const values=new Map(known.map(t=>[t.toLowerCase(),t])),tags=new Set()
 for(const part of s.split(/[,，、;；\n]+/)){
  const v=part.trim().replace(/^#+/,'').trim()
  if(!v)continue
  const key=v.toLowerCase()
  if(!values.has(key))values.set(key,v)
  tags.add(values.get(key))
 }
 return [...tags]
}
// The host applies this same delta to each row. Preview without changing the
// library so a cancellation or failed write leaves the original rows intact.
export function previewTagEdits(rows,add,remove){
 let changed=0,overflow=null
 for(const row of rows){
  if(isDDL(row))continue
  const tags=row.tags||[]
  let removed=0,added=0
  for(const t of tags)if(remove.has(t))removed++
  for(const t of add)if(!tags.includes(t))added++
  if(!removed&&!added)continue
  if(tags.length-removed+added>50)overflow??=row
  changed++
 }
 return {changed,overflow}
}
export function tagEditor({$,send,esc,toast}){
 const dialog=$('#tagEditor'),input=$('#tagInput'),save=$('#tagSave'),message=$('#tagMessage')
 const picked=$('#tagPicked'),options=$('#tagOptions'),group=$('#tagGroup')
 const optionsTitle=$('#tagOptionsTitle')
 optionsTitle.innerHTML='<span>已有标签</span><input type="search" id="tagSearch" placeholder="搜索已有标签" aria-label="搜索已有标签" autocomplete="off">'
 const search=$('#tagSearch')
 input.setAttribute('aria-label','添加标签')
 group.setAttribute('aria-labelledby','tagGroupLabel')
 message.setAttribute('role','status')
 let batch=false,busy=false,targets=[],siblings=[],known=[],counts,changed=0
 let add=new Set(),remove=new Set()
 const scope=()=>group.checked?siblings:targets
 function status(text,error=false){
  message.textContent=text
  message.classList.toggle('tagError',error)
 }
 function withInput(){
  if(!input.value.trim())return [add,remove]
  const plus=new Set(add),minus=new Set(remove)
  for(const tag of parseTags(input.value,[...known,...add])){
   minus.delete(tag)
   if((counts.get(tag)||0)<targets.length)plus.add(tag)
  }
  return [plus,minus]
 }
 function preview(){
  const items=scope()
  const result=previewTagEdits(items,...withInput())
  changed=result.changed
  const error=items.length>1000?'一次最多修改 1000 条片段，请分批选择。':result.overflow?'「'+result.overflow.name+'」将超过 50 个标签，请减少标签。':''
  const hint=batch?'请选择要添加或移除的标签。':'回车添加，多个标签可用逗号分隔。'
  status(error||(changed?'将更新 '+changed+' 条片段，其他标签保持不变。':hint),!!error)
  save.disabled=!!error||(batch&&!changed)
 }
 function drawOptions(){
  const q=search.value.trim().toLowerCase()
  const list=[]
  for(let i=0;i<known.length;i++){
   const tag=known[i],n=counts.get(tag)||0
   if(q&&!tag.toLowerCase().includes(q))continue
   if(!batch&&(add.has(tag)||n&&!remove.has(tag)))continue
   if(list.length===100){list.push('<small>输入关键词可查找更多标签。</small>');break}
   if(!batch){list.push('<button data-add-tag="'+i+'">＋ '+esc(tag)+'</button>');continue}
   const action=(key,label,active,disabled)=>'<button data-'+key+'-tag="'+i+'" aria-pressed="'+active+'" aria-label="'+label+'标签 '+esc(tag)+'"'+(disabled?' disabled':'')+'>'+label+'</button>'
   list.push('<div class="tagChoice"><span>'+esc(tag)+'</span><small title="已打此标签的片段数 / 已选片段数">'+n+' / '+targets.length+'</small>'+action('add','添加',add.has(tag),n===targets.length)+action('remove','移除',remove.has(tag),!n)+'</div>')
  }
  optionsTitle.hidden=!list.length&&!q&&search.hidden
  options.innerHTML=list.join('')||(q?'<small>没有匹配的标签</small>':'')
 }
 function draw(){
  const tags=batch?[...add,...remove]:[...(targets[0].tags||[]).filter(t=>!remove.has(t)),...add]
  picked.innerHTML=tags.map((tag,i)=>{
   const key=batch?(remove.has(tag)?'移除':'添加'):''
   return '<button data-picked="'+i+'" class="'+(remove.has(tag)?'tagNegative':'')+'" title="'+(batch?'撤销本次操作':'移除标签')+'">'+key+' '+esc(tag)+' ×</button>'
  }).join('')||(batch?'<small>尚未选择标签</small>':'<small>还没有标签</small>')
  picked.onclick=e=>{
   const i=e.target.closest('button')?.dataset.picked
   if(i==null||busy)return
   const tag=tags[i]
   if(!add.delete(tag)){
    if(batch)remove.delete(tag)
    else remove.add(tag)
   }
   draw()
  }
  drawOptions();preview()
 }
 function enterTags(){
  [add,remove]=withInput()
  input.value='';draw()
 }
 function begin(selected,rows,multi,suggestion){
  selected=selected.filter(r=>!isDDL(r))
  if(!selected.length||busy||dialog.open)return
  batch=multi;targets=selected;add.clear();remove.clear()
  const first=targets[0]
  siblings=!batch&&first.group?rows.filter(x=>x.group===first.group&&!isDDL(x)):[]
  group.checked=false
  $('#tagGroupWrap').hidden=siblings.length<=1
  $('#tagGroupLabel').textContent='将本次增删同步到同组 '+siblings.length+' 条片段'
  counts=new Map(tagsFor(targets))
  if(suggestion&&!counts.has(suggestion))add.add(suggestion)
  known=tagsFor(rows).map(([t])=>t)
  if(batch)known.sort((a,b)=>(counts.get(b)||0)-(counts.get(a)||0))
  dialog.classList.toggle('batchTags',batch)
  $('#tagEditor h3').textContent=batch?'批量管理标签':'文件标签'
  $('#tagTitle').textContent=batch?'已选 '+targets.length+' 条片段，可同时添加和移除标签。':first.name
  search.value='';search.hidden=known.length<=8;input.value=''
  save.textContent=batch?'保存更改':'保存标签'
  draw();dialog.showModal();dialog.scrollTop=0;options.scrollTop=0;input.focus()
 }
 options.onclick=e=>{
  const d=e.target.closest('button')?.dataset
  if(!d||busy)return
  if(d.addTag!=null){
   const tag=known[d.addTag]
   remove.delete(tag)
   if(!add.delete(tag)&&(counts.get(tag)||0)<targets.length)add.add(tag)
  }
  if(d.removeTag!=null){
   const tag=known[d.removeTag]
   if(input.value.trim())enterTags()
   add.delete(tag)
   if(!remove.delete(tag))remove.add(tag)
  }
  draw()
 }
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();enterTags()}}
 input.oninput=preview
 search.oninput=drawOptions
 group.onchange=preview
 $('#tagAdd').onclick=()=>{enterTags();input.focus()}
 $('#tagCancel').onclick=()=>{if(!busy)dialog.close()}
 dialog.oncancel=e=>{if(busy)e.preventDefault()}
 save.onclick=()=>{
  if(busy)return
  enterTags()
  if(save.disabled)return
  if(!changed){dialog.close();return}
  busy=true;dialog.inert=true;status('正在保存…')
  send('tags',{ids:scope().map(x=>x.id),add:[...add],remove:[...remove]})
 }
 function finish(error){
  busy=false;dialog.inert=false
  if(error){status(error,true);return false}
  dialog.close();toast(changed>1?'已更新 '+changed+' 条片段的标签':'标签已保存')
  return batch
 }
 return {
  open:(row,rows,suggestion)=>begin([row],rows,false,suggestion),
  openBatch:(selected,rows)=>begin(selected,rows,true),
  finish,
  canClose:()=>{if(dialog.open&&!busy)status('请先保存或取消标签修改。');return !busy&&!dialog.open}
 }
}
