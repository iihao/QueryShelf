import {bookPage,bindingPanel} from './bookviews.js'
import {enumKey,migrate,resolved,excel,mergeItems,codeTables,values} from './codebooks.js'
import {combineBooks} from './teamCore.js'
export {enumKey}
export function attachNotes(map,notes){
 for(const e of map.values())for(const f of e.fields)f.enums=notes[enumKey(e.name,f.name)]||[]
}
export function enumEditor({$,send,refresh,render,toast,library,esc,focusBook,team=()=>null}){
 const dialog=$('#enumEditor'),list=$('#enumList'),msg=$('#enumMsg'),save=$('#enumSave'),picker=$('#book'),name=$('#bookName'),bulk=$('#bulk'),source=$('#source')
 let db=migrate({}),key,field,blocked='',saving=false,selected='',defs=[],sourceText='',dirty=false
 const merged=()=>{const shared=team()||{};return combineBooks(db,shared.books||[],shared.bindings||{})}
 const teamBookIds=()=>new Set((team()?.books||[]).map(b=>b.id))
 const option=(s,title,value)=>s.add(new Option(title,value))
 const book=()=>db.books.find(b=>b.id===selected)
 function add(item={}){
  const row=document.createElement('div')
  row.className='enumRow'
  row.innerHTML='<input placeholder="如 01" aria-label="编码" spellcheck="false"><input placeholder="如 在职" aria-label="中文含义或备注"><button title="移除此行">移除</button>'
  row.children[0].value=item.value||''
  row.children[1].value=item.label||''
  row.children[2].onclick=()=>{row.remove();dirty=true;count()}
  list.append(row)
  return row.firstChild
 }
 const count=()=>$('#total').textContent=list.children.length+' 行'
 function populate(items){
  list.replaceChildren()
  for(const item of items)add(item)
  if(!items.length)add()
  count()
 }
 const current=()=>[...list.children].map(row=>({value:row.children[0].value.trim(),label:row.children[1].value.trim()}))
 function load(id){
  selected=id;picker.value=id
  const b=book()
  name.value=b?.name||(field?field.comment||field.name:'')
  sourceText=b?.source||''
  populate(b?.items||[])
  const linked=Object.keys(db.bindings).filter(k=>db.bindings[k]===id).map(k=>JSON.parse(k).join('.'))
  $('#linked').textContent=linked.length?'已绑定 '+linked.length+' 个字段，修改后同步更新':'保存后可在任意字段选择此码表'
  if(sourceText){const s=JSON.parse(sourceText);$('#linked').textContent+=' · '+s.table+' ('+s.code+' / '+s.label+')'}
  $('#linked').title=linked.join('\n')
  $('#same').checked=false;$('#unlink').hidden=!key||!db.bindings[key]
  msg.textContent='';dirty=false;bulk.value='';$('#imports').open=false;$('#chooseCols').hidden=true
  source.value=''
 }
 function open(e,f,requested){
  if(blocked)return toast(blocked)
  field=f;key=f?enumKey(e.name,f.name):''
  $('#enumTitle').textContent=f?e.name+' · '+f.name+'  '+f.comment:'新建码表，或选择已有码表统一维护'
  $('#sameWrap').hidden=!f
  picker.replaceChildren();option(picker,'＋ 新建码表','')
  for(const b of db.books)option(picker,b.name+' · '+b.items.length+' 项',b.id)
  source.replaceChildren();option(source,'从已归档的码表 DDL 选择','')
  const {rows}=library()
  rows.forEach((r,i)=>{
   if(r.analysis?.defs.some(d=>d.action==='create'&&d.kind==='table'&&d.fields.length>=2))option(source,r.name,String(i))
  })
  load(requested??(db.bindings[key]||''))
  if(!field&&!db.books.length)$('#imports').open=true
  dialog.showModal()
 }
 function lock(b){saving=b;dialog.inert=b}
 dialog.oncancel=e=>{if(saving||dirty){e.preventDefault();msg.textContent='请保存修改，或点击取消放弃本次编辑。'}}
 picker.onchange=()=>{
  if(dirty||bulk.value.trim()){picker.value=selected;msg.textContent='有未保存内容，请先保存或取消。';return}
  load(picker.value)
 }
 for(const el of [list,name,$('#same')])el.oninput=()=>dirty=true
 $('#enumAdd').onclick=()=>{dirty=true;add().focus();count()}
 $('#enumCancel').onclick=()=>dialog.close()
 function pickTable(){
  const d=defs[$('#ddlTable').value]
  for(const id of ['code','label']){
   const el=$('#col'+id);el.replaceChildren()
   for(const f of d.cols)option(el,f.name+' '+f.comment,f.name)
   el.value=d[id]
  }
 }
 function parse(){
  $('#chooseCols').hidden=true;msg.textContent=''
  if(!bulk.value.trim()||! /\bcreate\s+(?:(?:local|temp|temporary|external|global)\s+)*table\b/i.test(bulk.value))return
  defs=codeTables(bulk.value)
  if(!defs.length){msg.textContent='未识别到至少含两列的建表语句。';return}
  const s=$('#ddlTable');s.replaceChildren()
  defs.forEach((d,i)=>option(s,d.table,String(i)))
  s.value=String(Math.max(0,defs.findIndex(d=>d.likely)))
  pickTable();$('#chooseCols').hidden=false
 }
 $('#ddlTable').onchange=pickTable
 bulk.oninput=parse
 source.onchange=()=>{if(source.value!==''){bulk.value=library().rows[Number(source.value)].raw;parse()}}
 function apply(){
  try{
   const ddl=!$('#chooseCols').hidden
   const d=ddl?defs[$('#ddlTable').value]:null
   const a=$('#colcode').value,b=$('#collabel').value
   const items=ddl?values(bulk.value,d,a,b):excel(bulk.value)
   const result=mergeItems([...current(),...items])
   if(d){
    if(!selected)name.value=d.name
    sourceText=JSON.stringify({table:d.table,code:a,label:b})
   }
   populate(result);dirty=true
   msg.textContent=items.length?'已合并并去重，共 '+result.length+' 项。核对后保存。':'结构已识别，没有实际码值。可先保存空码表，或继续粘贴 Excel 两列。'
   bulk.value='';source.value='';$('#chooseCols').hidden=true;$('#imports').open=false
  }catch(e){msg.textContent=e.message}
 }
 $('#applyBulk').onclick=apply
 function fromTable(e){
  const r=[...e.docs].reverse().find(r=>r.analysis.defs.some(d=>d.kind==='table'&&d.action==='create'&&d.name.toLowerCase()===e.name.toLowerCase()))
  if(!r)return toast('没有找到对应的建表 DDL。')
  open()
  if(!dialog.open)return
  $('#imports').open=true
  bulk.value=r.raw
  parse()
  const i=defs.findIndex(d=>d.table.toLowerCase()===e.name.toLowerCase())
  if(i>=0){$('#ddlTable').value=String(i);pickTable()}
 }
 dialog.addEventListener('paste',e=>{
  if(e.target===bulk)return
  const s=e.clipboardData.getData('text/plain')
  if(s.includes('\t')||/create\s+table/i.test(s)){
   e.preventDefault();bulk.value=s;$('#imports').open=true;parse()
   if($('#chooseCols').hidden&&s.includes('\t'))apply()
  }
 })
 function persist(next){lock(true);send('saveEnums',{db:next})}
 $('#unlink').onclick=()=>{
  if(dirty){msg.textContent='请先保存或取消修改再解除绑定。';return}
  const bindings={...db.bindings};delete bindings[key];persist({...db,bindings})
 }
 save.onclick=()=>{
  try{
   if(bulk.value.trim())throw Error('请先点击「合并到预览」，或清空粘贴区。')
   const items=mergeItems(current()),title=name.value.trim(),id=selected||crypto.randomUUID()
   if(!title)throw Error('请填写码表名称。')
   if(db.books.some(b=>b.id!==id&&b.name===title))throw Error('该名称已存在，请选择已有码表，或换一个名称。')
   const next={version:2,books:db.books.filter(b=>b.id!==id),bindings:{...db.bindings}}
   next.books.unshift({id,name:title,items,source:sourceText})
   if(key){
    next.bindings[key]=id
    if($('#same').checked)for(const e of library().map.values()){
     const k=enumKey(e.name,field.name)
     if(!next.bindings[k]&&e.fields.some(f=>f.name.toLowerCase()===field.name.toLowerCase()))next.bindings[k]=id
    }
   }
   persist(next)
  }catch(e){msg.textContent=e.message}
 }
 const panel=bindingPanel({$,esc,library,db:()=>db,open,persist})
 function receive(kind,data){
  if(kind==='enumError'){
   lock(false)
   if(panel.active())panel.finish(data)
   else if(dialog.open)msg.textContent=data
   else {blocked=data;toast(data)}
  }else if(kind==='enums'||kind==='enumSaved'){
   db=migrate(data)
   if(kind==='enumSaved'){
    const binding=panel.active()
    lock(false)
    if(binding)panel.finish()
    else {dialog.close();focusBook(db.books[0]?.id)}
    const y=$('.explore')?.scrollTop||0
    refresh();render()
    if($('.explore'))$('.explore').scrollTop=y
    toast(binding?'字段绑定已更新':'码表已保存')
   }
  }else return false
  return true
 }
 return {open,fromTable,receive,count:()=>merged().books.length,page:(id,q)=>bookPage(merged(),id,q,esc,teamBookIds()),bind:(e,f,id)=>blocked?toast(blocked):panel.show(e,f,id),attach:map=>{
  const all=merged()
  attachNotes(map,resolved(all))
  const books=new Map(all.books.map(b=>[b.id,b]))
  for(const e of map.values())for(const f of e.fields){
   const b=books.get(all.bindings[enumKey(e.name,f.name)])
   if(b){f.bookName=b.name;if(b.source)f.codeTable=JSON.parse(b.source)}
  }
 },canClose:()=>{if(panel.active())return false;if(dialog.open)msg.textContent='退出前请先保存或取消编辑。';return !dialog.open}}
}
