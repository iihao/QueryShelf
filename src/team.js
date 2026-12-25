import {normalizeTeamPayload,combineRows,combineRules,combineLineage,combineBooks} from './teamCore.js'

const dateFmt=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const fmt=n=>{const x=Number(n);return Number.isFinite(x)&&x>0?dateFmt.format(new Date(x)):'—'}

export function createTeam({$,send,esc,toast,icon,onChange}){
 let payload=normalizeTeamPayload(null),busy=false,message='',error='',conflict=[]
 function emitChange(){try{onChange?.()}catch(e){setTimeout(()=>{throw e})}}
 function stateInfo(){
  const s=payload.state||{}
  const status=[]
  if(payload.configured){
   if(s.git===false)status.push('<span class="teamChip warn">不是 Git 仓库</span>')
   if(s.dirty)status.push('<span class="teamChip warn">'+esc(s.dirty)+' 项未提交修改</span>')
   if(s.upstream){
    if(s.ahead)status.push('<span class="teamChip">待上传 '+esc(s.ahead)+'</span>')
    if(s.behind)status.push('<span class="teamChip">待下载 '+esc(s.behind)+'</span>')
    if(!s.ahead&&!s.behind)status.push('<span class="teamChip good">本地与远端一致</span>')
   }else status.push('<span class="teamChip warn">未设置上游分支</span>')
   if(s.branch)status.push('<span class="teamChip">'+esc(s.branch)+'</span>')
  }
  return status.join('')
 }
 function page(q=''){
  if(!payload.configured){
   return '<div class="explore teamPage"><div class="heading"><h2>团队同步</h2><button data-team="choose">'+icon('folder-open')+'选择团队内容仓库</button></div>'+
    '<p class="teamLead">团队内容作为独立的私有 Git 仓库保存在本机。每台电脑都保留完整副本，断网时照常使用；只有点击同步时才与 GitHub 交换变更。</p>'+
    (error?'<p class="teamAlert">'+esc(error)+'</p>':'')+
    '<div class="teamStart"><h3>第一次使用</h3><ol>'+
    '<li>在另一台电脑或 GitHub 创建 <strong>私有</strong> 内容仓库，邀请五名成员。</li>'+
    '<li>在本机克隆该私有仓库，例如：<code>git clone &lt;私有仓库地址&gt; ~/Library/Application\\ Support/QueryShelf/Team</code></li>'+
    '<li>点击上方的「选择团队内容仓库」，选中包含 <code>queryshelf.team.json</code> 的目录。</li>'+
    '</ol><p>公开外壳仓库不保存团队 DDL、口径、码表或血缘。个人资料库、AI 聊天与密钥也不会被上传。</p></div>'+
    '</div>'
  }
  const s=payload.state||{},m=payload.manifest||{}
  const counts=[['资料',payload.rows.length,'rows'],['标准口径',payload.standards.length,'standards'],['共享码表',payload.books.length,'books'],['血缘条目',Object.keys(payload.lineage).length,'lineage']]
  const rows=payload.rows.slice().sort((a,b)=>(b.time||0)-(a.time||0))
  const limited=rows.slice(0,200)
  const rowList=limited.map(r=>'<button class="teamRowLink" data-teamrow="'+esc(r.id)+'"><b class="'+esc(r.kind)+'">'+esc(r.kind)+'</b><span>'+esc(r.name)+'</span><small>'+(r.ddl?'DDL':'')+' '+(r.team?'团队':'')+'</small></button>').join('')||'<p class="teamMuted">此团队仓库还没有共享资料。可在个人片段详情点击「发布到团队」，或使用团队内容脚本导入。</p>'
  return '<div class="explore teamPage"><div class="heading"><h2>'+esc(m.teamName||'团队知识库')+'</h2><button data-team="choose">更换仓库</button><button data-team="open">'+icon('folder-open')+'在 Finder 显示</button><button class="primary" data-team="sync"'+(busy?' disabled':'')+'>'+icon('history')+(busy?'同步中…':'立即同步')+'</button></div>'+
   '<p class="teamLead"><strong>本地优先：</strong>数据以本机完整副本为准。同步只交换 Git 增量，不会阻塞查看、搜索或 AI 引用；断网时仍可正常工作。</p>'+
   '<div class="teamPath"><span>'+esc(payload.path||'')+'</span><span class="teamChips">'+stateInfo()+'</span></div>'+
   (error?'<p class="teamAlert">'+esc(error)+'</p>':'')+
   (conflict.length?'<div class="teamConflict"><strong>同步冲突，已中止合并并保留本地：</strong><ul>'+conflict.map(x=>'<li><code>'+esc(x)+'</code></li>').join('')+'</ul><p>请勿强推。使用 Git 工具查看差异并合并后再次点击同步；其他未冲突内容可随后继续同步。</p></div>':'')+
   (message?'<p class="teamMessage">'+esc(message)+'</p>':'')+
   '<div class="teamCards">'+counts.map(([label,n,key])=>'<div class="teamCount"><small>'+esc(label)+'</small><strong>'+esc(n)+'</strong><span>'+esc(key)+'</span></div>').join('')+'</div>'+
   '<div class="teamMeta"><span>分支 '+esc(s.branch||'—')+'</span><span>上游 '+esc(s.upstream||'—')+'</span><span>最近提交 '+esc(fmt(s.lastCommitAt))+' '+esc(s.lastCommit?('· '+s.lastCommit):'')+'</span><span>上次同步 '+esc(fmt(s.lastSync))+'</span></div>'+
   (payload.problems?.length?'<details class="teamProblems"><summary>有 '+payload.problems.length+' 条内容未载入</summary><ul>'+payload.problems.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'')+
   '<div class="teamTools"><button data-team="reload">重新读取本地内容</button><span>公开外壳版本与团队内容分开更新；同步不会覆盖个人资料库。</span></div>'+
   '<h4>团队资料 <small>'+payload.rows.length+'</small></h4><div class="teamRows">'+rowList+'</div>'+(rows.length>limited.length?'<p class="teamMuted">仅显示前 200 条，共 '+rows.length+' 条。数据字典与 AI 检索仍会使用全部内容。</p>':'')+
   '<p class="teamHint">变更先写入本地仓库，点击同步才上传。Git 能自动合并不同文件的修改；同一码表编码、同一口径等冲突会提示人工确认。</p></div>'
 }
 function receive(kind,data){
  if(kind==='teamLoaded'){
   payload=normalizeTeamPayload(data);busy=false
   message=data?.error?'':'';error=data?.error||''
   emitChange();return true
  }
  if(kind==='teamSyncResult'){
   busy=false
   const result=data||{}
   if(result.ok){message=result.message||'同步完成';error='';conflict=[];toast(message)}
   else{message='';error=result.message||'同步失败';conflict=Array.isArray(result.conflict)?result.conflict:[];toast(error)}
   emitChange();return true
  }
  if(kind==='teamError'){
   busy=false;error=String(data?.message||data||'团队操作失败');toast(error);emitChange();return true
  }
  if(kind==='teamPublishResult'){
   busy=false
   if(data?.ok)toast(data.message||'已保存到本机团队仓库');else{error=data?.message||'发布失败';toast(error)}
   emitChange();return true
  }
  return false
 }
 function click(button){
  const d=button.dataset
  if(d.teamrow!=null){viewRow(d.teamrow);return true}
  if(d.team!=null){
   if(d.team==='choose'){send('teamChoose');return true}
   if(d.team==='open'){send('teamOpenFolder');return true}
   if(d.team==='reload'){busy=false;send('teamReload');return true}
   if(d.team==='sync'){
    if(busy)return true
    if(!payload.configured){toast('请先选择团队内容仓库');return true}
    busy=true;error='';conflict=[];message='正在同步…';emitChange();send('teamSync');return true
   }
  }
  return false
 }
 function viewRow(id){
  const row=payload.rows.find(r=>r.id===id);if(!row)return
  const dialog=$('#teamRowDialog');if(!dialog)return
  $('#teamRowTitle').textContent=row.name
  $('#teamRowMeta').textContent=[row.kind,row.ddl?'DDL':'',row.team?'团队共享':''].filter(Boolean).join(' · ')
  $('#teamRowBody').textContent=row.body
  if(!dialog.open)dialog.showModal()
 }
 function bind(){
  const dialog=$('#teamRowDialog');if(!dialog)return
  $('#teamRowClose')?.addEventListener('click',()=>dialog.close())
 }
 function configured(){return !!payload.configured}
 function rows(){return payload.rows}
 function rules(){return payload.standards}
 function books(){return payload.books}
 function bindings(){return payload.bindings}
 function lineage(){return payload.lineage}
 function mergedRows(personal){return combineRows(personal,payload.rows)}
 function mergedRules(personal){return combineRules(personal,payload.standards)}
 function mergedLineage(personal){return combineLineage(personal,payload.lineage)}
 function mergedBooks(personalDb){return combineBooks(personalDb,payload.books,payload.bindings)}
 function codebookData(){return {books:payload.books,bindings:payload.bindings}}
 function count(){return payload.rows.length+payload.standards.length+payload.books.length+Object.keys(payload.lineage).length}
 function bookIds(){return new Set(payload.books.map(b=>b.id))}
 function hasTeamField(table,field){
  const key=JSON.stringify([String(table).toLowerCase(),String(field).toLowerCase()])
  return Object.prototype.hasOwnProperty.call(payload.bindings,key)
 }
 return {page,receive,click,bind,viewRow,configured,rows,rules,books,bindings,lineage,mergedRows,mergedRules,mergedLineage,mergedBooks,codebookData,count,bookIds,hasTeamField}
}
