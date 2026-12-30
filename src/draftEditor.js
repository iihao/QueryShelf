// A native textarea keeps undo, IME and selection. The read-only mirror
// follows its scroll offsets and is discarded for very large drafts.
export function draftEditor($,highlight){
 const sql=$('#sql'),paint=$('#sqlPaint'),lines=$('#sqlLines'),studio=$('#studio')
 let previous=null,composing=false
 function sync(){
  lines.scrollTop=paint.scrollTop=sql.scrollTop
  paint.scrollLeft=sql.scrollLeft
 }
 function render(){
  const text=sql.value
  $('#editorDialect').textContent=$('#dialect').value
  if(text===previous)return
  previous=text
  const count=text?text.split('\n').length:0
  $('#editorSize').textContent=count+' 行 · '+text.length+' 字符'
  lines.textContent=Array.from({length:count||1},(_,i)=>i+1).join('\n')
  const enabled=!!highlight&&!!text&&text.length<=100000&&!composing
  paint.innerHTML=enabled?highlight(text)+'\n':''
  sql.classList.toggle('painted',enabled)
  sync()
 }
 const panels=[
  {id:'request',button:$('#expandRequest'),label:'需求输入框'},
  {id:'sql',button:$('#expandSQL'),label:'草稿编辑器'}
 ]
 function expand(panel){
  studio.dataset.expanded=panel
  for(const {id,button,label} of panels){
   const on=id===panel
   button.setAttribute('aria-pressed',String(on))
   button.title=on?'收起'+label+'（Esc）':'展开'+label
   button.setAttribute('aria-label',button.title)
  }
  $('#expandRequest span').textContent=panel==='request'?'收起':'展开'
  sync()
 }
 for(const {id,button} of panels)button.onclick=()=>{
  expand(studio.dataset.expanded===id?'':id)
  $('#'+id).focus()
 }
 sql.onscroll=sync
 sql.oncompositionstart=()=>{composing=true;sql.classList.toggle('painted',false)}
 sql.oncompositionend=()=>{composing=false;previous=null;render()}
 return {render,sync,collapse(){
  if(!studio.dataset.expanded)return false
  expand('')
  return true
 }}
}
