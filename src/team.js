import {normalizeTeamPayload,combineRows,combineRules,combineLineage,combineBooks} from './teamCore.js'

const dateFmt=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const fmt=n=>{const x=Number(n);return Number.isFinite(x)&&x>0?dateFmt.format(new Date(x)):'—'}

export function createTeam({$,send,esc,toast,icon,onChange,localRows=()=>[],personalLineage=()=>({})}){
 let payload=normalizeTeamPayload(null),busy=false,message='',error='',conflict=[]
 let selection=new Set(),selectionDirty=false,pickKind='',pickStatus='',query=''
 let tabKey='share',includeDDL=false,limit=100,management=true,review=null,choices={},initial=new Set()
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
 function localRowMap(){return new Map(localRows().map(r=>[r.id,r]))}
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
  return [r.name,r.kind,r.id,r.file,...(r.tags||[])].some(s=>String(s||'').toLowerCase().includes(needle))
 }
 function filteredEntries(q,{kind=true,status=true}={}){
  const text=String(q||'').trim().toLowerCase()
  return pickEntries().filter(e=>
   (!kind||!pickKind||e.r.kind===pickKind)&&
   (!status||!pickStatus||e.status===pickStatus)&&
   matchesQuery(e.r,text))
 }
 function uniqueKinds(entries){
  const counts=new Map()
  for(const e of entries)counts.set(e.r.kind,(counts.get(e.r.kind)||0)+1)
  return [...counts.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
 }
 // Long explanations live in hover/focus tooltips so the page stays scannable.
 function help(label,html,cls='',text=''){
  return '<span class="teamHelp'+(text?' withText':'')+'" tabindex="0" aria-label="'+esc(label)+'">'+icon('info')+
   (text?'<span>'+esc(text)+'</span>':'')+'<span class="teamTip'+(cls?' '+cls:'')+'">'+html+'</span></span>'
 }
 function stateInfo(){
  const s=payload.state||{}
  const status=[]
  if(payload.configured){
   if(s.git===false)status.push('<span class="teamChip warn">不是 Git 仓库</span>')
   if(s.dirty)status.push('<span class="teamChip warn">'+esc(s.dirty)+' 项未提交修改</span>')
   if(s.upstream){
    if(s.ahead)status.push('<span class="teamChip">待上传 '+esc(s.ahead)+'</span>')
    if(s.behind)status.push('<span class="teamChip">待下载 '+esc(s.behind)+'</span>')
    if(!s.ahead&&!s.behind)status.push('<span class="teamChip good">本地无待推送提交</span>')
   }else status.push('<span class="teamChip warn">未设置上游分支</span>')
  }
  return status.join('')
 }
 const stateLabel={pending:'待共享',shared:'已共享',changed:'版本不同',remote:'仅团队'}
 function selectionList(q){
  const entries=filteredEntries(q)
  if(!entries.length){
   const total=pickEntries().length
   return '<p class="teamEmptyRow">'+(total?'没有匹配的片段':'还没有可共享的片段')+'</p>'
  }
  return entries.map(({r,status})=>{
   const checked=selection.has(r.id)
   if(status==='remote')return '<button class="teamPick" data-teamrow="'+esc(r.id)+'">'+icon('book-open')+'<b class="'+esc(r.kind)+'">'+esc(r.kind)+'</b><span class="teamPickName">'+esc(r.name)+'</span><small class="pickState remote">仅团队 · 查看</small></button>'
   return '<button class="teamPick'+(checked?' on':'')+'" data-teampick="'+esc(r.id)+'" role="checkbox" aria-checked="'+checked+'" title="'+esc(r.name)+'">'+
    '<span class="teamCheck" aria-hidden="true">'+(checked?icon('check'):'')+'</span>'+
    '<b class="'+esc(r.kind)+'">'+esc(r.kind)+'</b><span class="teamPickName">'+esc(r.name)+'</span>'+
    '<small class="pickState '+status+'">'+stateLabel[status]+'</small></button>'
  }).join('')
 }
 function pickerHtml(q){
  const queryEntries=filteredEntries(q,{kind:false,status:false})
  const statusEntries=filteredEntries(q,{status:false})
  const kindEntries=filteredEntries(q,{kind:false})
  const matches=filteredEntries(q)
  const visible=matches.filter(e=>e.status!=='remote')
  const all=pickEntries()
  const pending=all.filter(e=>e.status==='pending').length
  const kinds=uniqueKinds(all)
  const kindCount=k=>queryEntries.filter(e=>e.r.kind===k).length
  const statusCount=s=>statusEntries.filter(e=>e.status===s).length
  const visibleSelected=visible.some(e=>selection.has(e.r.id))
  const kindChip=(value,label,n)=>'<button class="teamFilter'+(pickKind===value?' on':'')+'" data-team="filter-kind" data-kind="'+esc(value)+'" aria-pressed="'+(pickKind===value)+'">'+esc(label)+' <small>'+n+'</small></button>'
  const statusChip=(value,label,n,always=false)=>(!always&&!n&&pickStatus!==value)?'':'<button class="teamFilter'+(pickStatus===value?' on':'')+'" data-team="filter-status" data-status="'+esc(value)+'" aria-pressed="'+(pickStatus===value)+'">'+esc(label)+' <small>'+n+'</small></button>'
  return '<div class="teamPickFilters">'+
   '<div class="teamFilterRow"><span>类型</span>'+kindChip('','全部',queryEntries.length)+kinds.map(([k])=>kindChip(k,k,kindCount(k))).join('')+'</div>'+
   '<div class="teamFilterRow"><span>状态</span>'+statusChip('','全部',kindEntries.length,true)+statusChip('pending','待共享',statusCount('pending'),true)+statusChip('shared','已共享',statusCount('shared'),true)+statusChip('changed','版本不同',statusCount('changed'))+statusChip('remote','仅团队',statusCount('remote'))+'</div>'+
  '</div>'+
  '<div class="teamPickTools">'+
   '<button data-team="pick-visible"'+(visible.length?'':' disabled')+'>全选当前结果 <small>'+visible.length+'</small></button>'+
   '<button data-team="pick-unvisible"'+(visibleSelected?'':' disabled')+'>取消当前结果</button>'+
   '<button data-team="pick-pending"'+(pending?'':' disabled')+'>全选待共享 <small>'+pending+'</small></button>'+
   '<button data-team="pick-none"'+(selection.size?'':' disabled')+'>清空选择</button>'+
   '<span>当前显示 '+matches.length+' 条</span>'+(selectionDirty?'<span><b>选择已更改，待同步</b></span>':'')+
  '</div>'
 }
 function tab(key,label,n){
  return '<button data-team="tab" data-key="'+key+'" aria-pressed="'+(tabKey===key)+'">'+label+' <small>'+n+'</small></button>'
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
  return '<div class="teamPanel review"><div class="teamPanelHead"><div class="teamPanelTitle"><h4>发布前核对</h4><span class="teamBadge">已拉取 '+downloaded+' 个文件</span></div><button data-team="cancel-review">返回调整</button></div>'+
   '<p>新增 '+count('add')+'　更新 '+count('update')+'　移除 '+removed+'　'+(unresolved?'还有 '+unresolved+' 项待确认':'个人资料库保持不变')+'</p>'+
   (outgoing.length?'<details class="teamPending" open><summary>同时上传本地已有的 '+outgoing.length+' 个提交</summary><pre>'+esc([...outgoing,...pending].join('\n'))+'</pre></details>':'')+
   '<div class="reviewRows">'+(rows||'<p class="teamEmptyRow">没有新的个人资料变更</p>')+'</div>'+
   '<div class="reviewFooter"><span>'+(removed?'移除会影响其他成员，可在 Git 历史中找回。':'请核对内容和目标团队后再确认。')+'</span><button class="primary" data-team="confirm"'+(busy||unresolved?' disabled':'')+'>'+(busy?'同步中…':writes.length||outgoing.length?'确认同步':'完成核对')+'</button></div></div>'
 }
 function activity(q){
  const items=(payload.state.history||[]).filter(x=>[x.id,x.author,x.title].join(' ').toLowerCase().includes(q))
  return '<div class="teamPanel"><div class="teamPanelTitle"><h4>最近提交</h4><span class="teamBadge">本地仓库 · 最近 12 条</span></div><div class="teamHistory">'+(items.map(x=>'<div><time>'+esc(fmt(x.at))+'</time><b>'+esc(x.author)+'</b><span>'+esc(x.title)+'</span><code>'+esc(x.id)+'</code></div>').join('')||'<p class="teamEmptyRow">没有匹配的提交</p>')+'</div></div>'
 }
 function libraryPanel(q){
  const items=payload.rows.filter(r=>(includeDDL||!r.ddl)&&(
   matchesQuery(r,q)||r.body.toLowerCase().includes(q)||r.raw.toLowerCase().includes(q)))
   .sort((a,b)=>(b.modified||b.time)-(a.modified||a.time))
  const list=items.slice(0,limit).map(r=>'<button class="teamRowLink" data-teamrow="'+esc(r.id)+'"><b class="'+esc(r.kind)+'">'+esc(r.kind)+'</b><span>'+esc(r.name)+'</span><small>'+esc(fmt(r.modified||r.time))+'</small>'+icon('chevron-right')+'</button>').join('')
  return '<div class="teamPanel"><div class="teamPanelHead"><div class="teamPanelTitle"><h4>团队资料</h4><span class="teamBadge">'+items.length+' 条</span></div><button class="teamFilter" data-team="include-ddl" aria-pressed="'+includeDDL+'">'+(includeDDL?'隐藏 DDL':'包含 DDL')+'</button></div><div class="teamRows">'+(list||'<p class="teamEmptyRow">没有匹配的共享片段</p>')+'</div>'+(items.length>limit?'<button data-team="more">显示更多 · 还有 '+(items.length-limit)+' 条</button>':'')+'</div>'
 }
 function preview(mode){
  if(busy||!payload.configured)return
  busy=true;error='';conflict=[]
  const d={mode}
  if(mode!=='pull'){
   d.management=management
   d.selection=[...selection]
   d.remove=[...initial].filter(id=>!selection.has(id))
   if(mode==='confirm'){d.token=review.token;d.resolutions=choices}
  }
  message=mode==='pull'?'正在拉取团队资料…':mode==='preview'?'正在拉取并检查变更…':'正在验证版本并提交…'
  emitChange();send('teamSync',d)
 }
 function selectForReview(row){
  if(!payload.configured||busy)return false
  review=null;choices={};tabKey='share';pickKind='';pickStatus=''
  if(row.ddl||isAutomaticSnippet(row))management=true
  else selection.add(row.id)
  selectionDirty=true
  return true
 }
 function page(q=''){
  if(!payload.configured){
   const onboard='<strong>第一次使用</strong><br>1. 使用内网 Git 服务或<strong>私有</strong>仓库，向管理员获取地址。<br>2. 克隆到本机，例如：<code>git clone &lt;私有仓库地址&gt; &quot;$HOME/Library/Application Support/QueryShelf/Team&quot;</code><br>3. 点击「选择团队内容仓库」，选中包含 <code>queryshelf.team.json</code> 的目录。<br>可先只拉取团队资料。发布前请检查变更清单和原文。'
   return '<div class="explore teamPage">'+
    '<div class="teamHead"><div class="teamIdentity"><span class="teamAvatar">'+icon('users')+'</span><div class="teamHeadText"><div class="teamTitleRow"><h2>团队同步</h2></div><div class="teamPathLine">尚未连接团队内容仓库</div></div></div></div>'+
    (error?'<p class="teamAlert">'+esc(error)+'</p>':'')+
    '<div class="teamEmptyCard"><span class="teamEmptyIcon">'+icon('folder-open')+'</span><h3>'+(busy?'正在连接团队…':'连接团队内容仓库')+'</h3><div class="teamStartText">从局域网共享盘加入团队，或为同事创建一个空的共享库。</div><div class="teamEmptyActions">'+
    '<button class="primary" data-team="connect">'+icon('users')+'加入团队</button><button data-team="connect" data-key="create">创建团队</button></div><div class="teamEmptyActions"><button data-team="choose">'+icon('folder-open')+'选择团队内容仓库</button>'+
    help('第一次使用说明',onboard,'left wide','使用说明')+
    '</div></div></div>'
  }
  const s=payload.state||{},m=payload.manifest||{}
  const autoDDL=payload.rows.filter(r=>r.ddl).length
  const counts=[['SQL 定义',autoDDL],['标准口径',payload.standards.length],['共享码表',payload.books.length],['血缘条目',Object.keys(payload.lineage).length]]
  const candidates=pickEntries().filter(e=>e.status!=='remote').length
  const syncTip='<strong>本地优先</strong><br>只拉取不会上传本机内容。预览同步会拉取新提交并核对变更，确认后才会发布。需要写入权限才能推送。'
  const autoTip='包含本机 SQL 定义、标准口径、共享码表、字段绑定、手动血缘及其依赖的片段全文。可在「我的共享」中关闭。'
  const shareTip='勾选将发布个人片段。取消勾选已共享的本机片段会列入待移除清单，预览时可以保留团队版本。仅团队的资料只能查看。'
  const toolsTip='只重新读取本机团队库。要从共享盘或远端获取新提交，请点击「只拉取」。'
  query=String(q||'')
  const picker=tabKey==='share'&&!review?pickerHtml(query):'',pickList=tabKey==='share'&&!review?selectionList(query):''
  const browsing=tabKey==='browse',history=tabKey==='history'
  const tabs='<div class="teamTabs">'+tab('share','我的共享',selection.size)+tab('browse','团队资料',payload.rows.filter(r=>includeDDL||!r.ddl).length)+tab('history','活动记录',s.history?.length||0)+'</div>'
  const share='<div class="teamPanel"><div class="teamPanelHead"><div class="teamPanelTitle"><h4>共享片段和文件</h4><span class="teamBadge">已选 '+selection.size+' / 可选 '+candidates+'</span>'+help('选择说明',shareTip,'left wide')+'</div>'+
   '<button class="teamFilter" data-team="management" aria-pressed="'+management+'">'+(management?'✓ 同步数据管理':'本次仅同步片段')+'</button></div>'+picker+'<div class="teamPickList">'+pickList+'</div></div>'
  return '<div class="explore teamPage">'+
   '<div class="teamHead">'+
    '<div class="teamIdentity"><span class="teamAvatar">'+icon('users')+'</span><div class="teamHeadText">'+
     '<div class="teamTitleRow"><h2>'+esc(m.teamName||'团队知识库')+'</h2>'+help('同步说明',syncTip,'left wide','同步说明')+'</div>'+
     '<div class="teamPathLine" title="'+esc(payload.path||'')+'">'+icon('folder-open')+'<span>'+esc(payload.path||'')+'</span></div>'+
     '<div class="teamChips">'+stateInfo()+'</div>'+
    '</div></div>'+
    '<div class="teamActions"><button data-team="connect">切换团队</button><button data-team="open" title="打开本机团队目录">'+icon('folder-open')+'</button>'+
     (review?'':'<button data-team="pull"'+(busy?' disabled':'')+'>'+icon('arrow-down-wide-narrow')+'只拉取</button><button class="primary" data-team="sync"'+(busy?' disabled':'')+'>'+icon('upload')+(busy?'检查中…':'预览同步')+'</button>')+'</div>'+
   '</div>'+
   (error?'<p class="teamAlert">'+esc(error)+'</p>':'')+
   (conflict.length?'<div class="teamConflict"><strong>同步冲突，涉及以下文件</strong><ul>'+conflict.map(x=>'<li><code>'+esc(x)+'</code></li>').join('')+'</ul><p>请勿强推。使用 Git 工具查看差异并合并后再次点击同步；其他未冲突内容可随后继续同步。</p></div>':'')+
   (message?'<p class="teamMessage">'+esc(message)+'</p>':'')+
   (payload.problems?.length?'<details class="teamProblems"><summary>有 '+payload.problems.length+' 条内容未载入</summary><ul>'+payload.problems.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'')+
   (review?'':'<div class="teamAutoBar">'+
    '<div class="teamAutoMain"><span class="teamAutoIcon">'+icon('layers')+'</span><div class="teamAutoText"><small>团队资料概览</small><strong>'+(management?'自动同步的数据管理':'已暂停数据管理同步')+'</strong></div>'+help('自动同步说明',autoTip,'right')+'</div>'+
    '<div class="teamStats">'+counts.map(([label,n])=>'<div class="teamCount"><strong>'+esc(n)+'</strong><small>'+esc(label)+'</small></div>').join('')+'</div>'+
   '</div>'+
   '<div class="teamStatusBar">'+
    '<div class="teamStatusItem"><small>分支</small><span>'+esc(s.branch||'—')+'</span></div>'+
    '<div class="teamStatusItem"><small>上游</small><span>'+esc(s.upstream||'—')+'</span></div>'+
    '<div class="teamStatusItem"><small>最近提交</small><span>'+esc(fmt(s.lastCommitAt))+(s.lastCommit?' · '+esc(s.lastCommit):'')+'</span></div>'+
    '<div class="teamStatusItem"><small>上次同步</small><span>'+esc(fmt(s.lastSync))+'</span></div>'+
    '<div class="teamStatusActions"><button data-team="reload" title="重新读取本机团队仓库">'+icon('history')+'重新读取</button>'+help('重新读取说明',toolsTip)+'</div>'+
   '</div>'+
   '')+
   (review?reviewPanel():tabs+(history?activity(query):browsing?libraryPanel(query):share))+
  '</div>'
 }
 function receive(kind,data){
  if(kind==='teamConnectCancelled'){busy=false;message='';emitChange();return true}
  if(kind==='teamLoaded'){
   const changed=data?.path!==payload.path
   payload=normalizeTeamPayload(data);busy=false
   if(changed){selectionDirty=false;tabKey='share';pickKind='';pickStatus='';management=true}
   message='';error=data?.error||'';conflict=[];review=null;choices={}
   resetSelection(selectionDirty);emitChange(true);return true
  }
  if(kind==='teamSyncResult'||kind==='teamPublishResult'){
   busy=false
   const result=data||{}
   if(result.payload)payload=normalizeTeamPayload(result.payload)
   review=result.review||null;choices={}
   if(result.ok){
    message=result.message||'';error='';conflict=[]
    if(!review)resetSelection(result.mode!=='confirm'&&selectionDirty)
    if(message&&!$('.teamPage'))toast(message)
   }else{
    message='';error=result.message||'同步失败';conflict=result.conflict||[]
    resetSelection(selectionDirty);if(!$('.teamPage'))toast(error)
   }
   emitChange(true);return true
  }
  if(kind==='teamError'){
   busy=false;message='';error=String(data?.message||data||'团队操作失败');if(!$('.teamPage'))toast(error);emitChange();return true
  }
  return false
 }
 function click(button){
  const d=button.dataset
  if(d.teamrow!=null){viewRow(d.teamrow);return true}
  if(busy&&(d.teampick!=null||(d.team!=null&&d.team!=='open')))return true
  if(d.teampick!=null){
   if(!localRowMap().has(d.teampick)||review)return true
   if(selection.has(d.teampick))selection.delete(d.teampick);else selection.add(d.teampick)
   selectionDirty=true;emitChange();return true
  }
  if(d.team!=null){
   if(d.team==='connect'){connectMode(d.key||'join');return true}
   if(d.team==='choose'){send('teamChoose');return true}
   if(d.team==='tab'){tabKey=d.key;emitChange();return true}
   if(d.team==='include-ddl'){includeDDL=!includeDDL;emitChange();return true}
   if(d.team==='more'){limit+=100;emitChange();return true}
   if(d.team==='management'){management=!management;emitChange();return true}
   if(d.team==='pull'){preview('pull');return true}
   if(d.team==='sync'){preview('preview');return true}
   if(d.team==='confirm'&&review){preview('confirm');return true}
   if(d.team==='cancel-review'){review=null;choices={};resetSelection(selectionDirty);emitChange();return true}
   if(d.team==='resolve'&&review){choices[review.changes[d.index].path]=d.key;emitChange();return true}
   if(d.team==='compare'&&review){
    const c=review.changes[d.index]
    $('#teamRowTitle').textContent=c.name
    $('#teamRowMeta').textContent=c.path
    $('#teamRowCopy').hidden=true
    $('#teamRowBody').classList.add('compare')
    $('#teamRowBody').innerHTML='<div><b>团队当前版本</b>'+esc(summary(c.team))+'</div><div><b>本机拟发布版本</b>'+esc(summary(c.local))+'</div>'
    $('#teamRowDialog').showModal();return true
   }
   if(d.team==='open'){send('teamOpenFolder');return true}
   if(d.team==='reload'){busy=false;send('teamReload');return true}
   if(d.team==='filter-kind'){const kind=d.kind||'';pickKind=pickKind===kind?'':kind;emitChange();return true}
   if(d.team==='filter-status'){const status=d.status||'';pickStatus=pickStatus===status?'':status;emitChange();return true}
   if(d.team==='pick-visible'){
    for(const {r,status} of filteredEntries(query))if(status!=='remote')selection.add(r.id)
    selectionDirty=true;emitChange();return true
   }
   if(d.team==='pick-unvisible'){
    const visible=new Set(filteredEntries(query).map(e=>e.r.id))
    selection=new Set([...selection].filter(id=>!visible.has(id)))
    selectionDirty=true;emitChange();return true
   }
   if(d.team==='pick-pending'){
    for(const {r,status} of pickEntries())if(status==='pending')selection.add(r.id)
    selectionDirty=true;emitChange();return true
   }
   if(d.team==='pick-none'){selection.clear();selectionDirty=true;emitChange();return true}
  }
  return false
 }
 function viewRow(id){
  const row=payload.rows.find(r=>r.id===id);if(!row)return
  const dialog=$('#teamRowDialog');if(!dialog)return
  $('#teamRowTitle').textContent=row.name
  $('#teamRowMeta').textContent=[row.kind,row.ddl?'DDL':'',row.team?'团队共享':''].filter(Boolean).join(' · ')
  $('#teamRowBody').classList.remove('compare')
  $('#teamRowBody').textContent=row.body
  $('#teamRowCopy').hidden=false
  $('#teamRowCopy').onclick=()=>send('copy',{text:row.body})
  if(!dialog.open)dialog.showModal()
 }
 function connectMode(mode){
  const create=mode==='create'
  const dialog=$('#teamConnectDialog')
  dialog.dataset.mode=mode
  for(const b of dialog.querySelectorAll('[data-connect]'))b.setAttribute('aria-pressed',String(b.dataset.connect===mode))
  $('#teamNameLabel').hidden=!create
  $('#teamConnectHint').textContent=create?'选择共享盘上的父目录。应用会新建 QueryShelf-Team.git，只发布团队名称和初始化提交。':'选择同事创建的 QueryShelf-Team.git 文件夹或其父目录。应用会在本机保留独立副本，离线也能使用。'
  $('#teamConnectSubmit').textContent=create?'选择目录并创建':'选择目录并加入'
  $('#teamConnectError').textContent=''
  if(!dialog.open)dialog.showModal()
 }
 function bindConnect(){
  const dialog=$('#teamConnectDialog')
  if(!dialog)return
  for(const b of dialog.querySelectorAll('[data-connect]'))b.onclick=()=>connectMode(b.dataset.connect)
  $('#teamConnectClose').onclick=()=>dialog.close()
  $('#teamChooseLocal').onclick=()=>{dialog.close();send('teamChoose')}
  $('#teamConnectSubmit').onclick=()=>{
   const name=$('#teamCreateName').value.trim(),author=$('#teamAuthor').value.trim(),mode=dialog.dataset.mode
   if(!author||/[<>]/.test(author)||(mode==='create'&&!name)){
    $('#teamConnectError').textContent='请填写有效的署名'+(mode==='create'?'和团队名称':'')
    return
   }
   dialog.close();busy=true;message='正在连接团队…';error='';emitChange()
   send('teamConnect',{mode,author,name})
  }
 }
 function bind(){
  bindConnect()
  const dialog=$('#teamRowDialog');if(!dialog)return
  $('#teamRowClose')?.addEventListener('click',()=>dialog.close())
 }
 function canClose(){if(busy)toast('正在处理团队资料，请稍候');return !busy}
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
 return {page,receive,click,bind,canClose,selectForReview,viewRow,configured,rows,rules,books,bindings,lineage,mergedRows,mergedRules,mergedLineage,mergedBooks,codebookData,count,bookIds,hasTeamField}
}
