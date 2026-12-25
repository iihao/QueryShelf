// 回收站页面：只渲染本地软删除条目；不参与检索、字典、血缘和 AI 参考。
export const systemTrash=globalThis.queryShelf?'Windows 回收站':'系统废纸篓'
export function trashPage({rows=[],q='',esc,icon,date}){
 const query=String(q||'').trim().toLowerCase()
 const all=Array.isArray(rows)?rows:[]
 const list=all.filter(r=>!query||[r.name,r.file,r.kind,...(r.tags||[]),r.body,r.raw].some(s=>String(s||'').toLowerCase().includes(query)))
  .sort((a,b)=>(Number(b.trashedAt)||0)-(Number(a.trashedAt)||0))
 const head='<div class="heading"><h2>回收站</h2><span class="tableSummary">共 '+all.length+' 项'+(query?' · 匹配 '+list.length+' 项':'')+'</span>'+
  (all.length?'<button id="emptyTrash" class="danger" title="将回收站全部条目移入'+systemTrash+'">'+icon('trash-2')+'清空回收站</button>':'')+'</div>'
 const tip='<p class="sub">移除的片段先进入回收站，不会立即删除；可恢复到资料库，或彻底删除（文件移入'+systemTrash+'）。回收站内容不参与检索、数据字典、血缘和 AI 参考。</p>'
 if(!list.length)return '<div class="explore trashPage">'+head+tip+'<div class="empty"><div class="hero"><em>'+icon(all.length?'search':'trash-2')+'</em><h1>'+(all.length?'没有匹配的回收站条目':'回收站是空的')+'</h1><p>'+(all.length?'试试其他关键词':'移除的片段会安全地留在这里，直到你主动清空。')+'</p></div></div></div>'
 const row=r=>{
  const badge=r.ddl===true?'DDL':r.kind
  const tags=(r.tags||[]).map(t=>'#'+esc(t)).join(' ')
  const preview=String(r.body||'').replace(/\s+/g,' ').trim().slice(0,220)
  return '<div class="trashRow"><div class="trashMain"><div class="trashTitle"><b class="'+esc(badge)+'">'+esc(badge)+'</b><span title="'+esc(r.name)+'">'+esc(r.name)+'</span>'+(tags?'<small class="trashTags">'+tags+'</small>':'')+'</div>'+
   '<small class="trashMeta">原文件 '+esc(r.file||'')+' · 移除于 '+esc(r.trashedAt?date(Number(r.trashedAt)):'—')+'</small>'+
   '<p class="trashPreview">'+esc(preview)+'</p></div>'+
   '<div class="trashActions"><button class="primary" data-trash-action="restore" data-id="'+esc(r.id)+'" title="恢复到资料库">恢复</button><button data-trash-action="purge" data-id="'+esc(r.id)+'" title="移入'+systemTrash+'">彻底删除</button></div></div>'
 }
 return '<div class="explore trashPage">'+head+tip+'<div class="trashList">'+list.map(row).join('')+'</div></div>'
}
