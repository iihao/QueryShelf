// A directory selection can span searches and pages. Field choices are
// scoped to one physical table, even when two tables share column names.
export function sourceSelection(state,table,available,esc,icon){
 if(state.selection?.table!==table)state.selection={table,picked:new Set()}
 const {picked}=state.selection
 for(const name of picked)if(!available(name))picked.delete(name)
 function checkbox(name){
  const title='选择'+(table?'字段':'表')+' '+esc(name)+'，加入 AI 写 SQL'
  return '<input type="checkbox" data-source-pick="'+esc(name)+'" aria-label="'+title+'" title="'+title+'"'+(picked.has(name)?' checked':'')+'>'
 }
 const bar='<div class="sourceChoices"'+(picked.size?'':' hidden')+'><span role="status">已选 <b>'+picked.size+'</b> '+(table?'个字段':'张表')+'</span>'+
  '<button data-source-action="clear">清空选择</button><button data-source-action="add" title="加入当前 AI 会话，保留已有需求和 SQL">'+icon('sparkles')+'加入 AI 写 SQL</button></div>'
 return {checkbox,bar}
}

// Avoid re-rendering the directory for each click. Preserve scroll position,
// keyboard focus and any active search in the local field filter.
export function updateSelection(root,{picked},input){
 if(input){
  const name=input.dataset.sourcePick
  if(input.checked)picked.add(name)
  else picked.delete(name)
 }else{
  picked.clear()
  for(const el of root.querySelectorAll('[data-source-pick]:checked'))el.checked=false
 }
 const bar=root.querySelector('.sourceChoices')
 bar.hidden=!picked.size
 bar.querySelector('b').textContent=picked.size
}

export function selectedSources({table,picked}){
 return table?{tables:[table],fields:[...picked].map(name=>({table,name}))}:{tables:[...picked]}
}
