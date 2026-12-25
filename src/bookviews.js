import {enumKey} from './codebooks.js'
const includes=(s,q)=>s.toLowerCase().includes(q)
const matches=(v,q)=>includes(v.value,q)||includes(v.label,q)
const linked=(db,b)=>Object.keys(db.bindings).filter(k=>db.bindings[k]===b.id)
export function bookPage(db,id,q,esc,teamIds=new Set()){
 const list=db.books.filter(b=>includes(b.name,q)||b.items.some(x=>matches(x,q)))
 const b=list.find(x=>x.id===id)||list[0]
 const cards=list.map(x=>'<button class="card '+(x===b?'current':'')+'" data-pickbook="'+esc(x.id)+'"><span>'+esc(x.name)+'</span><small>'+x.items.length+' 项　已绑定 '+linked(db,x).length+' 个字段'+(teamIds.has(x.id)?'　团队':'')+'</small></button>').join('')
 const side='<article class="objects"><button class="newBook" data-newbook>＋ 新建码表</button>'+cards+'</article>'
 if(!b)return side+'<div class="empty"><h2>'+(q?'没有匹配的码表':'还没有共享码表')+'</h2><p>'+(q?'试试码表名、编码或含义':'新建码表后，可以导入 Excel 两列或码表 DDL。')+'</p></div>'
 const binds=linked(db,b)
 const rows=includes(b.name,q)?b.items:b.items.filter(x=>matches(x,q))
 const heading=teamIds.has(b.id)?'<h2>'+esc(b.name)+'</h2><small class="teamReadonly">团队共享 · 只读</small>':'<h2>'+esc(b.name)+'</h2><button data-editbook="'+esc(b.id)+'">编辑码值</button><button class="primary" data-bindbook="'+esc(b.id)+'">绑定字段</button>'
 return side+'<div class="explore bookDetail"><div class="heading">'+heading+'</div><h4>已绑定字段 <small>'+binds.length+'</small></h4>'+(binds.length?binds.map(k=>'<p class="linkedField">'+esc(JSON.parse(k).join('.'))+'</p>').join(''):'<p>尚未绑定。点击「绑定字段」选择数据字典中的字段。</p>')+'<h4>码值明细 <small>'+rows.length+' / '+b.items.length+'</small></h4><table><thead><tr><th>编码</th><th>中文含义 / 备注</th></tr></thead><tbody>'+rows.map(x=>'<tr><td>'+esc(x.value)+'</td><td>'+esc(x.label)+'</td></tr>').join('')+'</tbody></table></div>'
}
export function bindingPanel({$,esc,library,db,open,persist}){
 const panel=$('#bindingPanel'),search=$('#bindingSearch'),list=$('#bindingList'),info=$('#bindingInfo'),submit=$('#bindSave')
 let byField,book,key,options,field,table,prior,next,busy=false
 function update(){
  const changed=Object.keys({...prior,...next}).filter(k=>prior[k]!==next[k]).length
  submit.disabled=busy||!changed
  info.textContent=changed?'将更新 '+changed+' 个字段，码值保持不变。':byField?'选择已有的共享码表，或单独新建。':'勾选要绑定的字段，取消勾选可解除绑定。'
 }
 function draw(){
  const q=search.value.trim().toLowerCase()
  list.replaceChildren()
  options.forEach(o=>{
   if(!includes(o.title+' '+o.subtitle,q))return
   const row=document.createElement('label'),box=document.createElement('input')
   box.type=byField?'radio':'checkbox';box.name='bindingChoice'
   box.checked=byField?next[key]===o.id:next[o.id]===book.id
   box.disabled=!!o.disabled
   row.append(box)
   row.insertAdjacentHTML('beforeend','<span>'+esc(o.title)+'<small>'+esc(o.subtitle)+'</small></span>')
   box.onchange=()=>{
    if(byField)next[key]=o.id
    else if(box.checked)next[o.id]=book.id
    else delete next[o.id]
    update()
   }
   list.append(row)
  })
  if(!list.children.length)list.textContent=q?'没有匹配结果':byField?'尚未创建共享码表。':'请先归档包含字段的建表 DDL。'
 }
 function show(e,f,id){
  prior=db().bindings;next={...prior};byField=!!f;table=e;field=f
  book=db().books.find(b=>b.id===id)
  search.value=''
  $('#bindingNew').hidden=!byField
  $('#bindingTitle').textContent=byField?'绑定已有的共享码表':'绑定字典字段'
  if(byField){
   key=enumKey(e.name,f.name)
   $('#bindingTarget').textContent=e.name+'.'+f.name+'　'+f.comment
   search.placeholder='搜索码表名称'
   options=db().books.map(b=>({id:b.id,title:b.name,subtitle:b.items.length+' 项 · 已绑定 '+linked(db(),b).length+' 个字段',rank:f.comment.includes(b.name)?1:0})).sort((a,b)=>b.rank-a.rank)
   if(prior[key])options.unshift({id:'',title:'解除绑定',subtitle:'保留共享码表和全部码值'})
  }else{
   $('#bindingTarget').textContent=book.name+' · '+book.items.length+' 项'
   search.placeholder='搜索表名、字段名或中文注释'
   options=[]
   for(const x of library().map.values())for(const col of x.fields){
    const k=enumKey(x.name,col.name),used=prior[k],other=used&&used!==id
    const teamOnly=[...x.docs].some(r=>r.team)&&![...x.docs].some(r=>!r.team)
    options.push({id:k,title:col.name+'　'+col.comment,subtitle:x.name+(other?' · 已绑定其他码表':'')+(teamOnly?' · 团队字段只读':''),disabled:other||teamOnly,rank:used===id?3:col.comment.includes(book.name)?2:0})
   }
   options.sort((a,b)=>b.rank-a.rank)
  }
  draw();update();panel.showModal()
 }
 search.oninput=draw
 $('#bindingCancel').onclick=()=>panel.close()
 $('#bindingNew').onclick=()=>{panel.close();open(table,field,'')}
 submit.onclick=()=>{
  if(byField&&!next[key])delete next[key]
  busy=true;panel.inert=true
  persist({...db(),bindings:next})
 }
 return {show,active:()=>panel.open,finish(error){
  busy=false;panel.inert=false
  if(error)info.textContent=error
  else panel.close()
 }}
}
