import {catalogSearch} from './catalogSearch.js'

// Source indexes never change when sorting or hiding rows. They are also
// the indexes used by the codebook editor and the table directory.
export function dictionaryFields({current,search,state,tableId,rowIndex,esc,icon,onMount,selection}){
 const {entry,fields,observed}=current
 if(!fields.length)return '<p>尚未提取到字段，查看下方 DDL 原文。</p>'
 const source=i=>' data-focus="'+tableId+'" data-enum="'+i+'"'
 function sources(f){
  return f.sources.filter(r=>rowIndex.has(r)).map(r=>
   '<button class="fieldSource" data-doc="'+rowIndex.get(r)+'" data-focus="'+tableId+'" title="查看来源 SQL · '+esc(r.name)+'">'+esc(r.name)+'</button>').join('')
 }
 function codebook(f,i,find){
  const values=f.enums||[],hit=find.enumHit(f)
  const label=v=>v.value+' · '+v.label
  const full=values.map(label).join('，')
  const preview=hit?[hit,...values.filter(v=>v!==hit)].map(label).join('，'):full
  const name=find.mark(f.bookName||'绑定码表',esc)
  return '<button class="enumBtn"'+source(i)+' title="'+esc(full||'选择已有的共享码表或新建')+'">'+name+
   (preview?'<small>'+find.mark(preview,esc)+'</small>':'')+'</button>'
 }
 let hits=[]
 function render(){
  const local=state.fieldQuery?.trim()
  const find=local?catalogSearch(local):search
  hits=local?(find.match({name:entry.name,fields},true)?.hits||[]):current.hits
  if(!hits.includes(state.field))state.field=hits[0]
  const matched=new Set(hits)
  const filtered=hits.length&&!state.allFields
  const mark=text=>find.mark(text,esc)
  function row(i){
   const f=fields[i],active=i===state.field?' aria-current="true"':''
   const attrs=[f.pk?'主键':'',f.required&&!f.pk?'非空':'',f.partition?'分区':'',f.unique?'唯一':'',f.autoIncrement?'自增':'',f.defaultValue?'默认 '+f.defaultValue:''].filter(Boolean)
   const label=[...new Set([f.chineseName,f.comment].filter(v=>v&&v!==f.name))].join(' · ')
   const tail=observed?'<td>'+sources(f)+'</td>':
    '<td>'+mark(f.type||'—')+'</td><td>'+esc(attrs.join(' · ')||'—')+'</td><td>'+codebook(f,i,find)+'</td>'
   const name=selection?'<div class="sourceName">'+selection.checkbox(f.name)+'<span>'+mark(f.name)+'</span></div>':mark(f.name)
   return '<tr data-column="'+i+'"'+(matched.has(i)?' class="matchedField"':'')+active+'><td>'+name+'</td><td>'+mark(label||'—')+'</td>'+tail+'</tr>'
  }
  const total=fields.length
  const count=(hits.length||local?hits.length+' / ':'')+total
  const head=(observed?'SQL 引用字段':hits.length?'匹配字段':'字段')+' <small>'+count+'</small>'
  const labels=observed?['字段名','查询别名','来源 SQL']:['字段名','中文名 / 注释','类型','属性','枚举备注']
  const body=local&&!hits.length?'<p class="fieldEmpty">本表没有匹配字段，试试其他字段名或注释。</p>':
   '<table class="columns'+(observed?' observed':'')+'"><thead><tr>'+labels.map(s=>'<th>'+s+'</th>').join('')+
   '</tr></thead><tbody>'+(filtered?hits.map(row):fields.map((_,i)=>row(i))).join('')+'</tbody></table>'
  return {head,body}
 }
 const position=()=>hits.length?(hits.indexOf(state.field)+1)+' / '+hits.length:''
 const toggleLabel=()=>state.allFields?'仅看匹配':'显示全部字段'
 const toggleVisible=()=>hits.length&&hits.length<fields.length
 const {head,body}=render()
 const step=(delta,title,dir)=>'<button data-field-step="'+delta+'" title="'+title+'" aria-label="'+title+'">'+icon('chevron-'+dir)+'</button>'
 const input='<label class="fieldQuery">'+icon('search')+'<input id="fieldSearch" type="search" aria-label="查找本表字段" placeholder="查找本表字段" autocomplete="off" spellcheck="false" value="'+esc(state.fieldQuery||'')+'"></label>'
 const toolbar='<div class="fieldTools"><h4 aria-live="polite">'+head+'</h4>'+input+
  '<div class="fieldSteps"'+(hits.length>1?'':' hidden')+'><small aria-live="polite">'+position()+'</small>'+
  step(-1,'上一个匹配字段（Shift + Enter）','up')+step(1,'下一个匹配字段（Enter）','down')+'</div>'+
  '<button data-explorer-action="fields"'+(toggleVisible()?'':' hidden')+'>'+toggleLabel()+'</button></div>'

 // Update only the field grid while typing. Keep focus, selection and IME
 // composition in the native input and avoid rebuilding the schema tree.
 onMount?.(root=>{
  const bar=root.querySelector('.fieldTools'),input=bar.querySelector('input')
  const steps=bar.querySelector('.fieldSteps'),toggle=bar.querySelector('[data-explorer-action]')
  const result=root.querySelector('.fieldResults')
  function reveal(){
   const row=result.querySelector('tr[aria-current]')
   if(!row)return
   const bounds=row.getBoundingClientRect(),pane=root.getBoundingClientRect()
   const top=Math.max(pane.top,bar.getBoundingClientRect().bottom)+result.querySelector('thead').offsetHeight
   if(bounds.top<top||bounds.bottom>pane.bottom)
    root.scrollTop+=bounds.top-top-Math.max(0,(pane.bottom-top-bounds.height)/2)
  }
  function stepBy(delta){
   if(!hits.length)return
   const pos=(hits.indexOf(state.field)+delta+hits.length)%hits.length
   state.field=hits[pos]
   result.querySelector('tr[aria-current]')?.removeAttribute('aria-current')
   result.querySelector('[data-column="'+state.field+'"]').setAttribute('aria-current','true')
   steps.querySelector('small').textContent=position()
   reveal()
  }
  steps.onclick=e=>{
   const button=e.target.closest('button')
   if(button)stepBy(Number(button.dataset.fieldStep))
  }
  input.onkeydown=e=>{
   if(e.isComposing)return
   if(e.key==='Enter'){e.preventDefault();stepBy(e.shiftKey?-1:1)}
   if(e.key==='Escape'){
    e.preventDefault();e.stopPropagation()
    if(input.value){input.value='';update()}
    else input.blur()
   }
  }
  function update(){
   state.fieldQuery=input.value
   state.field=undefined
   state.allFields=false
   const {head,body}=render()
   bar.querySelector('h4').innerHTML=head
   result.innerHTML=body
   steps.hidden=hits.length<2
   steps.querySelector('small').textContent=position()
   toggle.hidden=!toggleVisible()
   toggle.textContent=toggleLabel()
   if(bar.getBoundingClientRect().top<=root.getBoundingClientRect().top+1)
    root.scrollTop+=result.getBoundingClientRect().top-bar.getBoundingClientRect().bottom
   reveal()
  }
  input.oninput=e=>{if(!e.isComposing)update()}
  input.oncompositionend=()=>{if(state.fieldQuery!==input.value)update()}
  reveal()
 })
 return toolbar+'<div class="fieldResults">'+body+'</div>'
}
