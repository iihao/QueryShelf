import {cloudDialog} from './teamCloud.js'
import {normalizeTeamPayload,combineRows,combineRules,combineLineage,combineBooks,creatorLabel} from './teamCore.js'

const dateFmt=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const fmt=n=>{const x=Number(n);return Number.isFinite(x)&&x>0?dateFmt.format(new Date(x)):'—'}

export function createTeam({$,send,esc,toast,icon,onChange,editLineage,localRows=()=>[],personalLineage=()=>({})}){
 let cloud
 let payload=normalizeTeamPayload(null),busy=false,message='',error='',conflict=[]
 let selection=new Set(),selectionDirty=false,pickKind='',pickStatus='',query=''
 let showRepo=false,tabKey='share',includeDDL=false,limit=100,management=true,review=null,choices={},initial=new Set(),writeReply=null,pendingRemove=new Set(),removeTarget=[],rollbackTarget=null,browsePicks=new Set()
 function emitChange(refresh=false){try{onChange?.(refresh)}catch(e){setTimeout(()=>{throw e})}}
 function sharedSnippetIds(){return new Set(payload.rows.filter(r=>!r.ddl).map(r=>r.id))}
 function autoLineageIds(){
  return new Set([...Object.keys(payload.lineage||{}),...Object.keys(personalLineage()||{})])
 }
 function isAutomaticSnippet(r){return autoLineageIds().has(r.id)}
 function resetSelection(preserve=false){
  const old=initial,local=localRowMap(),auto=autoLineageIds()
  initial=new Set([...sharedSnippetIds()].filter(id=>local.has(id)&&!auto.has(id)))
  const next=new Set(initial)
  if(preserve){
   for(const id of old)if(!selection.has(id))next.delete(id)
   for(const id of selection)if(!old.has(id)&&local.has(id)&&!auto.has(id))next.add(id)
  }
  selection=next;selectionDirty=preserve
 }
 function selectionChanged(){
  selectionDirty=initial.size!==selection.size||[...initial].some(id=>!selection.has(id))
  emitChange()
 }
 function localRowMap(){return new Map(localRows().map(r=>[r.id,r]))}
 function alreadyLocal(id){
  const rows=localRows()
  if(rows.some(r=>r.id===id||r.teamSourceId===id))return true
  const team=payload.rows.find(r=>r.id===id)
  if(!team)return false
  return rows.some(r=>!r.teamSourceId&&r.kind===team.kind&&r.name===team.name&&String(r.body??r.raw)===String(team.body??team.raw)&&String(r.raw??r.body)===String(team.raw??team.body))
 }
 function candidateRows(){
  const personal=localRows().filter(r=>!r.ddl)
  const map=new Map(personal.map(r=>[r.id,r]))
  for(const r of payload.rows){if(r.ddl)continue;if(!map.has(r.id))map.set(r.id,r)}
  return [...map.values()].sort((a,b)=>(b.time||0)-(a.time||0))
 }
 function selectableRows(){const auto=autoLineageIds();return candidateRows().filter(r=>!auto.has(r.id))}
 function rowDiffers(local,team){
  return ['kind','name','body','raw'].some(key=>String(local[key]??'')!==String(team[key]??''))
 }
 // Each entry describes one selectable snippet/file and whether it is still
 // waiting to be shared, already shared, or has local edits newer than the team copy.
 function pickEntries(){
  const local=localRowMap(),team=new Map(payload.rows.filter(r=>!r.ddl).map(r=>[r.id,r]))
  return selectableRows().map(r=>{
   const mine=local.get(r.id),theirs=team.get(r.id)
   const status=!mine?'remote':!theirs?'pending':rowDiffers(mine,theirs)?'changed':'shared'
   return {r,status}
  })
 }
 function matchesQuery(r,needle){
  if(!needle)return true
  return [r.name,r.kind,r.id,r.file,r.createdBy,...(r.tags||[])].some(s=>String(s||'').toLowerCase().includes(needle))
 }
 const stateLabel={pending:'待共享',shared:'已共享',changed:'版本不同',remote:'仅团队'}
 function remoteInfo(remote){
  const name=String(remote||'').trim()
  if(!name)return {name:'',kind:''}
  const network=/^(?:https?|ssh|git):\/\//i.test(name)||/^[^@\s/]+@[^:\s/]+:/.test(name)
  return {name,kind:!network?'局域网共享盘':/github\.com[:/]/i.test(name)?'GitHub 远程仓库':'远程 Git 仓库'}
 }
 function filterEntries(all,q){
  return all.filter(({r,status})=>(!pickKind||r.kind===pickKind)&&(!pickStatus||status===pickStatus)&&matchesQuery(r,q))
 }
 function filterSelect(key,label,current,values,counts){
  return '<select aria-label="按'+label+'筛选" data-team-filter="'+key+'"'+(busy?' disabled':'')+'>'+
   [['','全部'+label],...values].map(([value,name])=>'<option value="'+esc(value)+'"'+(current===value?' selected':'')+'>'+esc(name)+' · '+(counts.get(value)||0)+'</option>').join('')+'</select>'
 }
 function checkbox(state){
  return '<span class="teamCheck" aria-hidden="true">'+(state?icon(state==='mixed'?'minus':'check'):'')+'</span>'
 }
 function fileName(r){
  const creator=r.createdBy?creatorLabel(r.createdBy):''
  return '<span class="entryTitle teamFileName"><b class="'+esc(r.kind)+'">'+esc(r.kind)+'</b><span>'+esc(r.name)+'</span>'+(creator?'<small class="teamCreator" title="创建人">'+esc(creator)+'</small>':'')+'</span><time>'+esc(fmt(r.modified||r.time))+'</time>'
 }
 function pickRow({r,status}){
  const checked=selection.has(r.id),readOnly=status==='remote'
  const action=readOnly?'data-teamrow="'+esc(r.id)+'"':'data-teampick="'+esc(r.id)+'" role="checkbox" aria-checked="'+checked+'"'
  const label=readOnly?'仅团队 · 查看':stateLabel[status]
  return '<button class="teamPick" '+action+' title="'+esc(r.name)+'"'+(busy&&!readOnly?' disabled':'')+'>'+
   (readOnly?icon('book-open'):checkbox(checked))+fileName(r)+'<span class="pickState '+status+'">'+label+'</span></button>'
 }
 function sharePanel(q){
  const all=pickEntries(),matches=filterEntries(all,q)
  const kinds=new Map(),statuses=new Map()
  const add=(counts,key)=>counts.set(key,(counts.get(key)||0)+1)
  let pending=0,candidates=0
  for(const {r,status} of all){
   if(status==='pending')pending++
   if(status!=='remote')candidates++
   if(!matchesQuery(r,q))continue
   if(!pickStatus||pickStatus===status){add(kinds,'');add(kinds,r.kind)}
   if(!pickKind||pickKind===r.kind){add(statuses,'');add(statuses,status)}
  }
  const visible=matches.filter(e=>e.status!=='remote')
  const selected=visible.filter(e=>selection.has(e.r.id)).length
  const full=selected>0&&selected===visible.length
  const toggle=full?'取消当前结果':'全选当前结果'
  const removable=visible.some(({r,status})=>status!=='pending'&&selection.has(r.id))
  const batch=(action,label,disabled,title)=>'<button data-team="'+action+'"'+(busy||disabled?' disabled':'')+(title?' title="'+esc(title)+'"':'')+'>'+label+'</button>'
  const filters='<div class="tableFilters teamFilters">'+
   filterSelect('kind','类型',pickKind,['SQL','MD','HTML','JSON'].map(k=>[k,k]),kinds)+
   filterSelect('status','状态',pickStatus,Object.entries(stateLabel),statuses)+
   (pickKind||pickStatus?batch('clear-filters','重置',false):'')+
   '<span class="teamSelection" role="status">'+(selectionDirty?'待同步 · ':'')+'已选 '+selection.size+' / 可选 '+candidates+'</span>'+
   (selected&&!full?batch('pick-unvisible','取消当前结果',false):'')+
   batch('pick-pending','全选待共享',!pending)+batch('pick-none','清空选择',!selection.size)+
   batch('remove-shared','移除共享',!removable,'从团队仓库移除当前筛选结果中已选的共享片段，不会删除本机个人片段')+'</div>'
  const head='<div class="teamListHead"><button data-team="'+(full?'pick-unvisible':'pick-visible')+'" role="checkbox" aria-checked="'+(full?'true':selected?'mixed':'false')+'" title="'+toggle+'" aria-label="'+toggle+'"'+(!visible.length||busy?' disabled':'')+'>'+checkbox(full||selected&&'mixed')+'</button>'+
   '<span>片段名称 · '+matches.length+'</span><span>最近修改</span><span>共享状态</span></div>'
  return filters+'<div class="teamPickList" role="group" aria-label="共享片段和文件">'+head+
   (matches.map(pickRow).join('')||'<p class="teamEmptyRow">'+(all.length?'没有匹配的片段':'还没有可共享的片段')+'</p>')+'</div>'
 }
 function tab(key,label,n){
  return '<button data-team="tab" data-key="'+key+'" aria-pressed="'+(tabKey===key)+'">'+label+' <small>'+n+'</small></button>'
 }
 function checkOption(action,label,checked,hint){
  return '<button class="teamOption" role="checkbox" aria-checked="'+checked+'" data-team="'+action+'" title="'+esc(hint)+'"'+(busy?' disabled':'')+'>'+checkbox(checked)+label+'</button>'
 }
 function sections(q){
  const n=payload.rows.filter(r=>includeDDL||!r.ddl).length
  const tabs='<div class="typeBar teamTabs" role="group" aria-label="团队视图">'+tab('share','我的共享',selection.size)+tab('browse','团队资料',n)+tab('history','活动记录',payload.state.history?.length||0)+'</div>'
  const option=tabKey==='share'?checkOption('management','同步数据管理',management,'一并发布 SQL 定义、标准口径、码表、字段绑定和手动血缘，包含关联片段全文。可在预览中逐项核对。'):
   tabKey==='browse'?checkOption('include-ddl','包含 DDL',includeDDL,'在团队资料中显示 SQL 定义'):'<small>最近 12 次提交</small>'
  return '<div class="teamViews">'+tabs+option+'</div>'+(tabKey==='share'?sharePanel(q):tabKey==='browse'?libraryPanel(q):activity(q))
 }
 const typeLabels={rows:'片段',standards:'标准口径',codebooks:'共享码表',bindings:'字段绑定',lineage:'数据血缘'}
 function summary(obj){
  if(!obj)return '无此文件'
  if(obj.body)return obj.name+'\n\n'+obj.body+(obj.raw&&obj.raw!==obj.body?'\n\n原文\n'+obj.raw:'')
  return JSON.stringify(obj,null,2)
 }
 function reviewPanel(){
  const {changes,outgoing,pending,downloaded}=review
  const needsChoice=c=>c.conflict||c.action==='remove'
  const unresolved=changes.filter(c=>needsChoice(c)&&!choices[c.path]).length
  const writes=changes.filter(c=>choices[c.path]!=='team')
  const readOnly=review.github?.writable===false && (writes.length>0||outgoing.length>0)
  const removed=writes.filter(c=>c.action==='remove').length
  const count=key=>writes.filter(c=>c.action===key).length
  const rows=changes.map((c,i)=>{
   const choice=choices[c.path]||(!needsChoice(c)?'local':'')
   const choose=(key,label)=>'<button data-team="resolve" data-index="'+i+'" data-key="'+key+'" aria-pressed="'+(choice===key)+'">'+label+'</button>'
   const label=c.conflict?'冲突':({add:'新增',remove:'移除',update:'更新'})[c.action]
   const action=c.action==='remove'?'确认移除':c.team?'采用本机':'加入团队'
   return '<div class="reviewLine"><div class="reviewName"><em class="'+(c.conflict||c.action==='remove'?'warn':'')+'">'+label+'</em><span>'+esc(c.name)+'</span><small>'+typeLabels[c.path.split('/')[0]]+(c.automatic?' · 自动':'')+'</small></div>'+
    '<div class="reviewChoices"><button data-team="compare" data-index="'+i+'">查看差异</button>'+choose('team',c.team?'保留团队':'跳过')+choose('local',action)+'</div></div>'
  }).join('')
  return '<div class="review"><div class="teamPanelHead"><div class="teamPanelTitle"><h3>发布前核对</h3><span class="teamReviewCount">已拉取 '+downloaded+' 个文件</span></div><button data-team="cancel-review">返回调整</button></div>'+
   (review.github?'<div class="teamVerified">'+icon('check')+' GitHub 私有仓库 · '+esc(review.github.name)+' · '+(review.github.writable?'账号可读写':'账号只读')+'</div>':'')+
   '<p>新增 '+count('add')+'　更新 '+count('update')+'　移除 '+removed+'　'+(unresolved?'还有 '+unresolved+' 项待确认':'个人资料库保持不变')+'</p>'+
   (outgoing.length?'<details class="teamPending" open><summary>同时上传本地已有的 '+outgoing.length+' 个提交</summary><pre>'+esc([...outgoing,...pending].join('\n'))+'</pre></details>':'')+
   '<div class="reviewRows">'+(rows||'<p class="teamEmptyRow">没有新的个人资料变更</p>')+'</div>'+
   '<div class="reviewFooter"><span>'+(removed?'移除会影响其他成员，可在 Git 历史中找回。':'请核对内容和目标团队后再确认。')+'</span><button class="primary" data-team="confirm"'+(busy||unresolved||readOnly?' disabled':'')+'>'+(busy?'同步中…':readOnly?'账号只读':writes.length||outgoing.length?'确认同步':'完成核对')+'</button></div></div>'
 }
 function activity(q){
  const items=(payload.state.history||[]).filter(x=>[x.id,x.author,x.title].join(' ').toLowerCase().includes(q))
  const rows=items.map(x=>{
   const sha=x.sha||x.id
   const current=x.id===payload.state.lastCommit||(!!payload.state.revision&&sha===payload.state.revision)
   const action=current?'<span class="teamEventCurrent">当前</span>':'<button data-team="rollback" data-target="'+esc(sha)+'" title="将团队资料恢复到这次提交时的内容，并创建新的回滚提交">回滚</button>'
   return '<div class="teamEvent"><time>'+esc(fmt(x.at))+'</time><span title="'+esc(x.author)+'">'+esc(x.author)+'</span><span title="'+esc(x.title)+'">'+esc(x.title)+'</span><code>'+esc(x.id)+'</code>'+action+'</div>'
  }).join('')
  return '<div class="teamHistory"><div class="teamListHead"><span>提交时间</span><span>提交人</span><span>提交说明</span><span>版本</span><span>操作</span></div>'+(rows||'<p class="teamEmptyRow">没有匹配的提交</p>')+'</div>'
 }
 function startRollback(target){
  if(!payload.configured||busy||!target)return
  busy=true;error='';conflict=[]
  message='正在回滚团队资料并推送到远端…'
  emitChange()
  send('teamSync',{mode:'rollback',target:target.sha||target.id,head:payload.state.revision||payload.state.lastCommit||'',remote:payload.state.remote||'',repo:payload.path})
 }
 function libraryItems(q){
  return payload.rows.filter(r=>(includeDDL||!r.ddl)&&(
   matchesQuery(r,q)||r.body.toLowerCase().includes(q)||r.raw.toLowerCase().includes(q)))
   .sort((a,b)=>(b.modified||b.time)-(a.modified||a.time))
 }
 function libraryPanel(q){
  const items=libraryItems(q)
  const selectable=items.filter(r=>!alreadyLocal(r.id))
  const currentPicked=selectable.filter(r=>browsePicks.has(r.id)).length
  const allCurrent=selectable.length>0&&currentPicked===selectable.length
  const pickedCount=[...browsePicks].filter(id=>payload.rows.some(r=>r.id===id)&&!alreadyLocal(id)).length
  const duplicateCount=items.filter(r=>alreadyLocal(r.id)).length
  const toolbar='<div class="tableFilters teamFilters teamBrowseTools">'+
   '<button data-team="browse-all"'+(busy||!selectable.length?' disabled':'')+'>'+(allCurrent?'取消当前结果':'全选当前结果')+'</button>'+
   '<button data-team="browse-none"'+(busy||!pickedCount?' disabled':'')+'>清空选择</button>'+
   '<button class="primary" data-team="adopt-selected"'+(busy||!pickedCount?' disabled':'')+'>加入我的片段'+(pickedCount?'（'+pickedCount+'）':'')+'</button>'+
   '<span class="teamSelection" role="status">已选 '+pickedCount+(duplicateCount?' · 已在本地 '+duplicateCount:'')+'</span></div>'
  const headCheck='<button data-team="browse-all" role="checkbox" aria-checked="'+(allCurrent?'true':currentPicked?'mixed':'false')+'" title="'+(allCurrent?'取消当前结果':'全选当前结果')+'" aria-label="'+(allCurrent?'取消当前结果':'全选当前结果')+'"'+(busy||!selectable.length?' disabled':'')+'>'+checkbox(allCurrent?'true':currentPicked?'mixed':false)+'</button>'
  const list=items.slice(0,limit).map(r=>{
   const picked=browsePicks.has(r.id)
   const duplicate=alreadyLocal(r.id)
   const check=duplicate
    ?'<span class="teamRowCheck" title="已在本地片段" aria-hidden="true"></span>'
    :'<button class="teamRowCheck" data-browsepick="'+esc(r.id)+'" role="checkbox" aria-checked="'+picked+'" title="'+(picked?'取消选择':'选择')+'"'+(busy?' disabled':'')+'>'+checkbox(picked)+'</button>'
   const creator=r.createdBy?creatorLabel(r.createdBy):''
   return '<div class="teamRow'+(picked?' selected':'')+(duplicate?' duplicate':'')+'">'+check+
    '<button class="teamRowName" data-teamrow="'+esc(r.id)+'" title="'+esc(r.name)+'"><span class="entryTitle teamFileName"><b class="'+esc(r.kind)+'">'+esc(r.kind)+'</b><span>'+esc(r.name)+'</span>'+(duplicate?'<small class="teamDup" title="已在本地片段中，不会重复加入">已在本地</small>':'')+(creator?'<small class="teamCreator" title="创建人">'+esc(creator)+'</small>':'')+'</span></button>'+
    '<time>'+esc(fmt(r.modified||r.time))+'</time>'+
    '<button class="teamRowOpen" data-teamrow="'+esc(r.id)+'" title="查看 '+esc(r.name)+'" aria-label="查看 '+esc(r.name)+'">'+icon('chevron-right')+'</button></div>'
  }).join('')
  return toolbar+'<div class="teamRows"><div class="teamListHead">'+headCheck+'<span>片段名称 · '+items.length+'</span><span>最近修改</span><span></span></div>'+
   (list||'<p class="teamEmptyRow">没有匹配的共享片段</p>')+
   (items.length>limit?'<button class="loadMore" data-team="more">显示更多 · 还有 '+(items.length-limit)+' 条</button>':'')+'</div>'
 }
 function preview(mode){
  if(busy||!payload.configured)return
  busy=true;error='';conflict=[]
  const d={mode}
  if(payload.state.remote){d.remote=payload.state.remote;d.repo=payload.path}
  if(mode!=='pull'&&mode!=='verify'){
   d.management=management
   d.selection=[...selection]
   d.remove=[...pendingRemove]
   if(mode==='confirm'){d.token=review.token;d.resolutions=choices}
  }
  message=mode==='verify'?'正在核验 GitHub 仓库、权限和分支…':mode==='pull'?'正在拉取团队资料…':mode==='preview'?'正在拉取并检查变更…':'正在验证版本并提交…'
  emitChange();send('teamSync',d)
 }
 function selectForReview(row){
  if(!payload.configured||busy)return false
  review=null;choices={};pendingRemove.clear();tabKey='share';pickKind='';pickStatus=''
  if(row.ddl||isAutomaticSnippet(row))management=true
  else selection.add(row.id)
  selectionDirty=true
  return true
 }
 function teamStatus(){
  const s=payload.state,items=[]
  if(s.cloud)items.push('GitHub · 内置同步')
  else if(s.git===false)items.push('不是 Git 仓库')
  else if(!s.upstream)items.push('未设置上游分支')
  if(s.dirty)items.push(s.dirty+' 项未提交修改')
  if(s.ahead)items.push('待上传 '+s.ahead)
  if(s.behind)items.push('待下载 '+s.behind)
  const last=s.lastSync?'上次同步 '+fmt(s.lastSync):'尚未同步'
  return '<small>'+esc(last)+'</small>'+(items.length?'<small class="teamNotice">'+esc(items.join(' · '))+'</small>':'')
 }
 function repository(){
  const s=payload.state,remote=remoteInfo(s.remote)
  const assetCounts='SQL 定义 '+payload.rows.filter(r=>r.ddl).length+' · 标准口径 '+payload.standards.length+' · 共享码表 '+payload.books.length+' · 血缘条目 '+Object.keys(payload.lineage).length
  return '<div id="teamRepoDetails"'+(showRepo?'':' hidden')+'>'+
   '<div><span>'+(s.cloud?'离线缓存':'本机仓库')+'</span><code>'+esc(payload.path)+'</code><button data-team="open">'+icon('folder-open')+'打开目录</button></div>'+
   '<div><span>当前分支</span><code>'+esc(s.branch||'—')+' → '+esc(s.upstream||'—')+'</code><button data-team="reload" title="重读本机仓库，不连接远端">'+icon('history')+'重新读取</button></div>'+
   '<div><span>远端来源</span><span>'+(remote.name?'<span class="teamRemoteKind">'+esc(remote.kind)+'</span><code>'+esc(remote.name)+'</code>':'—')+'</span>'+(remote.kind==='GitHub 远程仓库'?'<button data-team="verify"'+(busy?' disabled':'')+'>检查连接</button>':'')+'</div>'+
   '<div><span>最近提交</span><span>'+esc(fmt(s.lastCommitAt))+'　'+esc(s.lastCommit||'')+'</span></div>'+
   '<div><span>团队资料</span><span>'+assetCounts+'</span></div>'+
   '<p>「只拉取」仅更新本机团队库。「预览同步」先拉取，再列出拟发布的变更，确认后才会上传。同步数据管理时会带上手动血缘关联的片段全文。</p></div>'
 }
 function notices(){
  const conflictList=conflict.map(x=>'<li><code>'+esc(x)+'</code></li>').join('')
  return (error?'<p class="teamAlert" role="alert">'+esc(error)+'</p>':'')+
   (conflict.length?'<div class="teamConflict">同步冲突<ul>'+conflictList+'</ul>请先在 Git 中比较并合并这些文件，再重新预览。</div>':'')+
   (message?'<p class="teamMessage" role="status">'+esc(message)+'</p>':'')+
   (payload.problems?.length&&payload.configured?'<details class="teamProblems"><summary>有 '+payload.problems.length+' 条内容未载入</summary><ul>'+payload.problems.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'')
 }
 function page(q=''){
  query=String(q||'').trim().toLowerCase()
  const disabled=busy?' disabled':''
  if(!payload.configured)return '<div class="explore teamPage"><div class="teamHead"><h2>团队同步</h2></div>'+notices()+
   '<div class="empty teamStart"><span>'+icon('users')+'</span><h1>'+(busy?'正在连接团队…':'连接团队资料库')+'</h1>'+
   '<p>连接 GitHub 私有仓库或局域网共享盘，资料会保留一份本地副本。</p>'+
   '<div class="teamModes">'+
    '<div class="teamMode"><span class="teamModeName">GitHub / 远程 Git 仓库</span><small>用 GitHub 账号登录，选择团队私有库。无需安装 Git 或配置密钥。</small>'+
     '<div class="teamModeActions"><button class="primary" data-team="connect" data-key="cloud"'+disabled+'>连接 GitHub</button><button data-team="choose" title="选择包含 queryshelf.team.json 的本地 Git 克隆目录"'+disabled+'>选择本地克隆目录</button></div></div>'+
    '<div class="teamMode"><span class="teamModeName">局域网共享盘</span><small>直接连接共享目录中的 QueryShelf-Team.git，由共享盘权限控制读写。</small>'+
     '<div class="teamModeActions"><button class="primary" data-team="connect"'+disabled+'>加入团队</button><button data-team="connect" data-key="create"'+disabled+'>创建团队</button></div></div>'+
   '</div></div></div>'
  const name=esc(payload.manifest.teamName||'团队知识库')
  const actions='<div class="teamActions"><button data-team="connect" data-key="cloud"'+disabled+'>'+icon('users')+'切换团队</button>'+
   '<button data-team="pull" title="只获取团队更新，不上传本机资料"'+disabled+'>'+icon('download')+'只拉取</button>'+
   '<button class="primary" data-team="sync"'+disabled+'>'+icon('upload')+'预览同步</button></div>'
  const details='<button class="teamDisclosure" data-team="details" aria-controls="teamRepoDetails" aria-expanded="'+showRepo+'">仓库详情'+icon(showRepo?'chevron-up':'chevron-down')+'</button>'
  const head='<div class="teamHead"><div class="teamIdentity"><h2 title="'+name+'">'+name+'</h2><div>'+teamStatus()+(review?'':details)+'</div></div>'+(review?'':actions)+'</div>'
  return '<div class="explore teamPage">'+head+(review?'':repository())+notices()+(review?reviewPanel():sections(query))+'</div>'
 }
 function receive(kind,data){
  if(cloud?.receive(kind,data))return true
  if(kind==='teamConnectCancelled'){busy=false;message='';emitChange();return true}
  if(kind==='teamWriteResult'){
   busy=false
   const result=data||{}
   if(result.payload){payload=normalizeTeamPayload(result.payload);resetSelection(selectionDirty)}
   if(result.ok){message=result.message||'';error='';conflict=[]}
   else{message='';error=result.message||'更新团队仓库失败';conflict=result.conflict||[];if(conflict.length)toast(result.message||'团队仓库存在冲突，请人工核对')}
   const reply=writeReply;writeReply=null
   emitChange(true)
   if(reply)reply(result)
   else if(error)toast(error)
   return true
  }
  if(kind==='teamLoaded'){
   const changed=data?.path!==payload.path
   payload=normalizeTeamPayload(data);busy=false
   if(changed){showRepo=false;selectionDirty=false;tabKey='share';pickKind='';pickStatus='';management=true;pendingRemove.clear();removeTarget=[];rollbackTarget=null;browsePicks.clear()}
   message=payload.state.cloud?'已连接 GitHub 私有库 · '+payload.manifest.teamName:data?.github?'已验证 GitHub 私有仓库 '+data.github.name+' · '+(data.github.writable?'账号可读写':'账号只读'):'';error=data?.error||'';conflict=[];review=null;choices={}
   resetSelection(selectionDirty);emitChange(true);return true
  }
  if(kind==='teamSyncResult'||kind==='teamPublishResult'){
   busy=false
   const result=data||{}
   if(result.payload)payload=normalizeTeamPayload(result.payload)
   review=result.review||null;choices={}
   if(result.ok){
    message=result.message||'';error='';conflict=[]
    if(!review){
     if(result.mode!=='pull')pendingRemove.clear()
     resetSelection(result.mode!=='confirm'&&selectionDirty)
    }
    if(message&&!$('.teamPage'))toast(message)
   }else{
    pendingRemove.clear();message='';error=result.message||'同步失败';conflict=result.conflict||[]
    resetSelection(selectionDirty);if(!$('.teamPage'))toast(error)
   }
   emitChange(true);return true
  }
  if(kind==='teamError'){
   if(writeReply){writeReply({ok:false,message:String(data?.message||data)});writeReply=null}
   pendingRemove.clear();busy=false;message='';error=String(data?.message||data||'团队操作失败');if(!$('.teamPage'))toast(error);emitChange();return true
  }
  return false
 }
 function describeWrite(path,obj){
  const [type,file]=path.split('/'),id=file.slice(0,-5)
  if(type==='standards'){
   const old=payload.standards.find(r=>r.id===id)
   const rule=obj||old
   if(rule)return [(obj?(old?'更新':'新增'):'删除')+'标准口径 · '+rule.name,rule.sql,
    rule.aliases?.length?'同义词　'+rule.aliases.join('、'):'',rule.note,rule.enabled===false?'已停用':'已启用'].filter(Boolean).join('\n')
  }
  if(type==='lineage'){
   const name=payload.rows.find(r=>r.id===id)?.name||id
   if(!obj)return '移除手动血缘 · '+name+'\n保留团队片段和本机设置。'
   return '更新手动血缘 · '+name+'\n上游　'+(obj.upstream.join('、')||'无')+'\n下游　'+(obj.downstream.join('、')||'无')
  }
  return path+'\n'+(obj?summary(obj):'移除此文件')
 }
 function write(files,message='Update team content',bindings){
  if(!payload.configured)return Promise.resolve({ok:false,message:'请先选择本地克隆目录'})
  if(busy)return Promise.resolve({ok:false,message:'正在处理团队资料，请稍候'})
  if(review)return Promise.resolve({ok:false,message:'请先完成或取消当前同步预览。'})
  const dialog=$('#teamWriteDialog')
  const request={files,head:payload.state.revision||payload.state.lastCommit,repo:payload.path,remote:payload.state.remote||'',message}
  if(bindings)request.bindings=bindings
  return new Promise(resolve=>{
   $('#teamWriteSummary').textContent='将更新「'+payload.manifest.teamName+'」的团队资料并推送到 '+(payload.state.remote||'上游仓库')+' · '+(payload.state.branch||'当前分支')
   $('#teamWriteContent').textContent=Object.entries(files).map(([path,obj])=>describeWrite(path,obj)).join('\n\n')
   const cancel=()=>{dialog.close();resolve({ok:false,message:'已取消推送'})}
   dialog.oncancel=e=>{e.preventDefault();cancel()}
   $('#teamWriteCancel').onclick=cancel
   $('#teamWriteConfirm').onclick=()=>{
    dialog.close();busy=true;error='';conflict=[];writeReply=resolve
    send('teamWrite',request)
   }
   dialog.showModal()
  })
 }
 function filterBy(key,value){
  if(busy||review)return
  if(key==='kind')pickKind=value
  else if(key==='status')pickStatus=value
  else return
  emitChange()
 }
 function click(button){
  const d=button.dataset
  if(d.teamrow!=null){viewRow(d.teamrow);return true}
  if(busy&&(d.teampick!=null||(d.team!=null&&d.team!=='open')))return true
  if(d.teampick!=null){
   if(!localRowMap().has(d.teampick)||review)return true
   if(selection.has(d.teampick))selection.delete(d.teampick);else selection.add(d.teampick)
   selectionChanged();return true
  }
  if(d.team!=null){
   if(d.team==='connect'){connectMode(d.key||'join');return true}
   if(d.team==='choose'){send('teamChoose');return true}
   if(d.team==='tab'){tabKey=d.key;emitChange();return true}
   if(d.team==='include-ddl'){includeDDL=!includeDDL;emitChange();return true}
   if(d.team==='more'){limit+=100;emitChange();return true}
   if(d.team==='management'){management=!management;emitChange();return true}
   if(d.team==='verify'){preview('verify');return true}
   if(d.team==='pull'){preview('pull');return true}
   if(d.team==='sync'){preview('preview');return true}
   if(d.team==='confirm'&&review){preview('confirm');return true}
   if(d.team==='cancel-review'){review=null;choices={};pendingRemove.clear();resetSelection(selectionDirty);emitChange();return true}
   if(d.team==='resolve'&&review){choices[review.changes[d.index].path]=d.key;emitChange();return true}
   if(d.team==='compare'&&review){
    const c=review.changes[d.index]
    $('#teamRowTitle').textContent=c.name
    $('#teamRowMeta').textContent=c.path
    $('#teamRowCopy').hidden=true
    $('#teamRowLineage').hidden=true
    $('#teamRowAdopt').hidden=true
    $('#teamRowBody').classList.add('compare')
    $('#teamRowBody').innerHTML='<div><b>团队当前版本</b>'+esc(summary(c.team))+'</div><div><b>本机拟发布版本</b>'+esc(summary(c.local))+'</div>'
    $('#teamRowDialog').showModal();return true
   }
   if(d.team==='open'){send('teamOpenFolder');return true}
   if(d.team==='reload'){busy=false;send('teamReload');return true}
   if(d.team==='details'){showRepo=!showRepo;emitChange();return true}
   if(d.team==='clear-filters'){pickKind='';pickStatus='';emitChange();return true}
   if(d.team==='pick-visible'){
    for(const {r,status} of filterEntries(pickEntries(),query))if(status!=='remote')selection.add(r.id)
    selectionChanged();return true
   }
   if(d.team==='pick-unvisible'){
    const visible=new Set(filterEntries(pickEntries(),query).map(e=>e.r.id))
    selection=new Set([...selection].filter(id=>!visible.has(id)))
    selectionChanged();return true
   }
   if(d.team==='pick-pending'){
    for(const {r,status} of pickEntries())if(status==='pending')selection.add(r.id)
    selectionChanged();return true
   }
   if(d.team==='pick-none'){selection.clear();selectionChanged();return true}
   if(d.browsepick!=null){
    if(busy||review||alreadyLocal(d.browsepick)||!payload.rows.some(r=>r.id===d.browsepick))return true
    if(browsePicks.has(d.browsepick))browsePicks.delete(d.browsepick);else browsePicks.add(d.browsepick)
    emitChange();return true
   }
   if(d.team==='browse-all'){
    if(busy||review)return true
    const selectable=libraryItems(query).filter(r=>!alreadyLocal(r.id))
    const all=selectable.length>0&&selectable.every(r=>browsePicks.has(r.id))
    for(const r of selectable){if(all)browsePicks.delete(r.id);else browsePicks.add(r.id)}
    emitChange();return true
   }
   if(d.team==='browse-none'){if(busy||review)return true;browsePicks.clear();emitChange();return true}
   if(d.team==='adopt-selected'){
    if(busy||review)return true
    const chosen=[...browsePicks].filter(id=>!alreadyLocal(id)).map(id=>payload.rows.find(r=>r.id===id)).filter(Boolean).map(personalCopy)
    if(!chosen.length)return true
    browsePicks.clear()
    send('saveMany',{rows:chosen})
    emitChange();return true
   }
   if(d.team==='remove-shared'){
    const ids=filterEntries(pickEntries(),query).filter(({r,status})=>['shared','changed'].includes(status)&&selection.has(r.id)).map(({r})=>r.id)
    if(!ids.length)return true
    removeTarget=ids
    const names=new Map(pickEntries().map(e=>[e.r.id,e.r.name]))
    $('#teamRemoveTitle').textContent='从团队移除 '+ids.length+' 个片段？'
    $('#teamRemoveText').textContent='将把以下片段从团队仓库移除：'+ids.slice(0,4).map(id=>names.get(id)||id).join('、')+(ids.length>4?' 等':'')+'。不会删除本机个人片段，其他成员拉取后会同步移除。'
    const dlg=$('#teamRemoveDialog');if(dlg&&!dlg.open)dlg.showModal()
    return true
   }
   if(d.team==='rollback'){
    const history=payload.state.history||[]
    const h=history.find(x=>(x.sha||x.id)===d.target||x.id===d.target)
    if(!h)return true
    rollbackTarget=h
    $('#teamRollbackTitle').textContent='回滚到 '+h.id+'？'
    $('#teamRollbackText').textContent='将把团队资料恢复到 '+fmt(h.at)+' 由 '+h.author+' 提交的「'+h.title+'」时的内容。应用会创建一个新的回滚提交并推送到远端，不改写已有历史；其他成员下次拉取后生效。若远端已有新提交，会停止并提示先拉取。'
    const dlg=$('#teamRollbackDialog');if(dlg&&!dlg.open)dlg.showModal()
    return true
   }
  }
  return false
 }
 function personalCopy(row){
  return {kind:row.kind,name:row.name,body:row.body,raw:typeof row.raw==='string'?row.raw:row.body,ddl:row.ddl===true,refs:[],tips:[],teamSourceId:row.id,...(row.createdBy?{createdBy:row.createdBy}:{})}
 }
 function viewRow(id){
  const row=payload.rows.find(r=>r.id===id);if(!row)return
  const dialog=$('#teamRowDialog');if(!dialog)return
  $('#teamRowTitle').textContent=row.name
  $('#teamRowMeta').textContent=[row.kind,row.ddl?'DDL':'',row.createdBy?'创建人 '+creatorLabel(row.createdBy):'',row.team?'团队共享':'',alreadyLocal(row.id)?'已在本地片段':''].filter(Boolean).join(' · ')
  $('#teamRowBody').classList.remove('compare')
  $('#teamRowBody').textContent=row.body
  const edit=$('#teamRowLineage')
  edit.hidden=!editLineage||row.kind!=='SQL'||row.ddl||busy||!!review
  edit.onclick=()=>{dialog.close();editLineage(id)}
  const adopt=$('#teamRowAdopt')
  if(adopt){
   const local=alreadyLocal(row.id)
   adopt.hidden=local||!!review||busy
   adopt.disabled=local||!!review||busy
   adopt.onclick=()=>{
    if(busy||review||alreadyLocal(row.id))return
    dialog.close()
    send('save',{row:personalCopy(row)})
   }
  }
  $('#teamRowCopy').hidden=false
  $('#teamRowCopy').onclick=()=>send('copy',{text:row.body})
  if(!dialog.open)dialog.showModal()
 }
 function connectMode(mode){
  const create=mode==='create',github=mode==='github',builtIn=mode==='cloud'
  const dialog=$('#teamConnectDialog')
  dialog.dataset.mode=mode
  for(const b of dialog.querySelectorAll('[data-connect]'))b.setAttribute('aria-pressed',String(b.dataset.connect===mode))
  $('#teamNameLabel').hidden=!create
  $('#teamGithubFields').hidden=!github
  $('#teamChooseLocal').hidden=builtIn
  $('#teamCloudFields').hidden=!builtIn
  $('#teamAuthorLabel').hidden=builtIn
  $('#teamConnectHint').hidden=builtIn
  $('#teamRequirements').hidden=builtIn
  $('#teamRequirements').textContent=github?'需要 Git 和 GitHub CLI。先用 gh auth login 登录并配置所选 Git 连接方式。请勿在地址中填写令牌。':'需要本机 Git 和可访问的共享盘，请只使用可信的团队目录。'
  $('#teamConnectHint').textContent=github?'选择已初始化的私有内容库。连接时会校验仓库和文件，只下载资料。':create?'选择局域网共享盘上的父目录。应用会新建 QueryShelf-Team.git，只发布团队名称和初始化提交。':'选择局域网共享盘上同事创建的 QueryShelf-Team.git 文件夹或其父目录。应用会在本机保留独立副本，离线也能使用。'
  $('#teamConnectSubmit').textContent=github?'验证并连接':create?'选择目录并创建':'选择目录并加入'
  $('#teamConnectError').textContent=''
  if(builtIn)cloud.open()
  if(!dialog.open)dialog.showModal()
 }
 function bindConnect(){
  const dialog=$('#teamConnectDialog')
  if(!dialog)return
  cloud=cloudDialog({$,send})
  for(const b of dialog.querySelectorAll('[data-connect]'))b.onclick=()=>connectMode(b.dataset.connect)
  $('#teamConnectClose').onclick=()=>dialog.close()
  dialog.oninput=()=>{$('#teamConnectError').textContent=''}
  $('#teamChooseLocal').onclick=()=>{dialog.close();send('teamChoose')}
  $('#teamConnectSubmit').onclick=()=>{
   const name=$('#teamCreateName').value.trim(),author=$('#teamAuthor').value.trim(),mode=dialog.dataset.mode
   if(mode==='cloud')return cloud.submit()
   if(!author||/[<>]/.test(author)||(mode==='create'&&!name)){
    $('#teamConnectError').textContent='请填写有效的署名'+(mode==='create'?'和团队名称':'')
    return
   }
   const url=$('#teamGithubUrl').value.trim()
   if(mode==='github'&&!/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)[a-z0-9-]+\/[a-z0-9_.-]+\/?$/i.test(url)){
    $('#teamConnectError').textContent='请填写不含令牌的 GitHub HTTPS 或 SSH 仓库地址。';return
   }
   dialog.close();busy=true;message='正在连接团队…';error='';emitChange()
   send('teamConnect',mode==='github'?{mode,author,url,protocol:$('#teamGithubProtocol').value}:{mode,author,name})
  }
 }
 function bind(){
  bindConnect()
  const removeDialog=$('#teamRemoveDialog')
  if(removeDialog){
   const closeRemove=()=>{removeTarget=[];if(removeDialog.open)removeDialog.close()}
   $('#teamRemoveCancel').onclick=closeRemove
   $('#teamRemoveClose').onclick=closeRemove
   $('#teamRemoveConfirm').onclick=()=>{
    if(busy||!removeTarget.length)return
    const ids=removeTarget;removeTarget=[]
    removeDialog.close()
    for(const id of ids){pendingRemove.add(id);selection.delete(id)}
    selectionChanged()
    preview('preview')
   }
  }
  const rollbackDialog=$('#teamRollbackDialog')
  if(rollbackDialog){
   const closeRollback=()=>{rollbackTarget=null;if(rollbackDialog.open)rollbackDialog.close()}
   $('#teamRollbackCancel').onclick=closeRollback
   $('#teamRollbackClose').onclick=closeRollback
   $('#teamRollbackConfirm').onclick=()=>{
    if(busy||!rollbackTarget)return
    const h=rollbackTarget;rollbackTarget=null;rollbackDialog.close()
    startRollback(h)
   }
  }
  const dialog=$('#teamRowDialog');if(!dialog)return
  $('#teamRowClose')?.addEventListener('click',()=>dialog.close())
 }
 function canClose(){if(busy||cloud?.busy()){toast('正在处理团队资料，请稍候');return false}return true}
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
 function hasRow(id){return payload.rows.some(r=>r.id===id)}
 function hasLineage(id){return Object.prototype.hasOwnProperty.call(payload.lineage,id)}
 function currentCreator(){return String(payload.state.viewer||payload.state.author||'').trim()}
 return {page,receive,click,filterBy,write,bind,canClose,selectForReview,viewRow,configured,rows,rules,books,bindings,lineage,mergedRows,mergedRules,mergedLineage,mergedBooks,codebookData,count,bookIds,hasTeamField,hasRow,hasLineage,currentCreator}
}
