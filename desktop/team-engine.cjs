// Shared by Electron and JavaScriptCore. Only the host can access the filesystem.
// The generator yields Git commands and compare-before-write file operations.
'use strict'
const resource = /^(rows|standards|codebooks|bindings|lineage)\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,119})\.json$/
const title = obj => obj?.name || obj?.key || obj?.rowId || ''
function validate(files) {
  const names = new Set()
  for (const [path, obj] of Object.entries(files)) {
    const match = resource.exec(path)
    const invalid = () => { throw Error('团队文件无效或缺少依赖，请检查 ' + path) }
    if (!match || !obj || typeof obj !== 'object' || names.has(path.toLowerCase())) invalid()
    names.add(path.toLowerCase())
    const [, type, id] = match
    if (obj.schemaVersion != null && obj.schemaVersion !== 1) invalid()
    if (type === 'lineage') {
      if (obj.rowId !== id || !files['rows/'+id+'.json'] || ![obj.upstream,obj.downstream].every(a=>Array.isArray(a)&&a.every(v=>typeof v==='string'))) invalid()
    } else if (type === 'bindings') {
      if (typeof obj.key !== 'string' || !obj.key || !files['codebooks/'+obj.bookId+'.json']) invalid()
    } else {
      if (obj.id !== id || typeof obj.name !== 'string' || !obj.name.trim()) invalid()
      if (type === 'rows' && (!['SQL','MD','HTML','JSON'].includes(obj.kind) || typeof (obj.body??obj.raw) !== 'string' || !(obj.body??obj.raw).trim())) invalid()
      if (type === 'standards' && (typeof obj.sql !== 'string' || !obj.sql.trim())) invalid()
      if (type === 'codebooks' && (!Array.isArray(obj.items) || !obj.items.every(i=>typeof i?.value==='string'&&typeof i.label==='string') || new Set(obj.items.map(i=>i.value)).size!==obj.items.length)) invalid()
    }
  }
}

// Keep independent fingerprints for personal and accepted team copies. Choosing
// the team copy never changes the personal library or republishes it on retry.
// Record the original creator of a team row; updates keep the existing creator.
function stampCreator(path, obj, existing, creator) {
  if (!path.startsWith('rows/') || !obj || typeof obj !== 'object' || Array.isArray(obj)) return obj
  const own = typeof obj.createdBy === 'string' ? obj.createdBy.trim() : ''
  const stored = typeof existing?.createdBy === 'string' ? existing.createdBy.trim() : ''
  const fallback = String(creator || '').trim()
  const createdBy = stored || own || fallback
  return createdBy && obj.createdBy !== createdBy ? {...obj, createdBy} : obj
}

function plan(input, files, hash, creator = '') {
  const {auto, snippets, prior, request:r} = input
  const next = {...prior}, desired = {}, changes = []
  const selected = new Set(r.selection || [])
  const removed = new Set(r.remove || [])
  const managed = r.management !== false && r.mode !== 'publish'
  if (managed) Object.assign(desired, auto)
  if (r.mode==='publish') for (const id of selected) {
    const path = 'rows/'+id+'.json'
    if (auto[path]) desired[path] = auto[path]
  }
  for (const [path, obj] of Object.entries(snippets)) {
    if (removed.has(obj.id)) {
      if (files[path] && !auto[path] && !files[path].ddl && !files['lineage/'+obj.id+'.json']) desired[path] = null
      continue
    }
    // Incremental sharing: selected shared rows are ignored when unchanged and
    // updated when changed; selection alone never marks an unshared row for removal.
    if (auto[path] || files[path]?.ddl || files['lineage/'+obj.id+'.json']) continue
    if (selected.has(obj.id)) desired[path] = obj
  }
  // Absent local data-management files no longer imply deletion. Deletion is
  // driven only by an explicit remove list from the dedicated removal action.
  for (const path of Object.keys(desired)) {
    if (desired[path] && typeof desired[path] === 'object') desired[path] = stampCreator(path, desired[path], files[path], creator)
  }
  for (const path of Object.keys(desired).sort()) {
    const local = desired[path], team = files[path] || null
    const automatic = !!auto[path] || !snippets[path]
    const lh = local ? hash(local) : '', th = team ? hash(team) : ''
    const mark = prior[path] || ''
    const [l,t=l] = mark.split(':')
    const flag = automatic ? ':A' : ':S'
    const unshare = !local && !automatic
    const record = (remote) => {
      if (!lh && !remote) delete next[path]
      else next[path] = lh+':'+remote+flag
    }
    if (lh === th) { record(th); continue }
    if (!unshare && mark && l === lh && (automatic || th || t === th)) continue
    const conflict = mark ? th !== t : !!team && !(unshare && hash(snippets[path])===th)
    const action = !local ? 'remove' : team ? 'update' : 'add'
    changes.push({path, action, conflict, automatic, name:title(local)||title(team), local, team})
    const choice = r.resolutions?.[path]
    if (choice !== 'team') record(lh)
    else if (unshare) next[path] = hash(snippets[path])+':'+th+flag
    else if (conflict) record(th)
    // Skipping an ordinary change leaves it eligible for the next review.
  }
  return {changes, next}
}

// Accept repository identities, never credentials, options, or arbitrary clone URLs.
function githubName(value) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/(?:git@)?github\.com\/)([a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9_.-]{0,99}?)\/?$/i.exec(String(value||'').trim())
  return match ? match[1].replace(/\.git$/i,'') : ''
}
function* privateRepo(name, writing=false) {
  const reply = yield {github:name}
  if (reply.status!==0) throw Error('无法核验 GitHub 私有仓库。请安装 GitHub CLI，运行 gh auth login 并确认当前账号能访问该仓库。')
  const [full,visibility,push,archived,branch] = reply.stdout.trim().split('\t')
  if (full.toLowerCase()!==name.toLowerCase() || visibility!=='private' || !branch) throw Error('GitHub 仓库名称或私有状态不符，已停止同步。请检查仓库地址和可见性。')
  const writable = push==='true' && archived==='false'
  if (writing&&!writable) throw Error('当前 GitHub 账号没有写权限或仓库已归档，请使用「只拉取」。')
  return {name:full,writable,branch}
}
function parseFiles(raw) {
  const files={}
  for (const [path,text] of Object.entries(raw)) {
    try { files[path]=JSON.parse(text) }
    catch { throw Error('无法解析团队文件 '+path) }
  }
  validate(files)
  return files
}

function* run(input, hash) {
  const r = input.request
  function* git(...args) {
    const reply = yield {git:args}
    if (reply.status !== 0) {
      const msg = String(reply.stderr || '').trim().replace(/https?:\/\/\S+/ig,'[远端地址]').slice(0,400)
      throw Error('Git '+args[0]+' 失败，请检查仓库、网络和权限。'+msg)
    }
    return reply.stdout.trim()
  }
  function* clean() {
    if (yield* git('status','--porcelain=v1','--untracked-files=all')) throw Error('团队仓库有未提交修改，请先处理后再同步。')
  }
  function* read() {
    const reply = yield {snapshot:true}
    if (reply.error) throw Error(reply.error)
    return reply.files
  }
  // Validate the projected worktree before moving HEAD. Only read new blobs,
  // including removals in the projection so missing dependencies are caught.
  function* checkIncoming(base, target) {
    const manifest='queryshelf.team.json'
    const changed=new Set((yield* git('diff','--name-only','--no-renames','-z',base,target)).split('\0'))
    const projected=yield* read()
    for (const path of changed) delete projected[path]
    const tree=yield* git('ls-tree','-rlz',target,'--',manifest,'rows','standards','bindings','codebooks','lineage')
    let found=false
    for (const entry of tree.split('\0').filter(Boolean)) {
      const tab=entry.indexOf('\t'),path=entry.slice(tab+1)
      const [mode,type,oid,size]=entry.slice(0,tab).split(/\s+/)
      const isManifest=path===manifest
      if (!/^100(644|755)$/.test(mode) || type!=='blob') throw Error('团队目录包含链接或特殊文件，请检查 '+path)
      if (!isManifest && !path.endsWith('.json')) continue
      if ((!isManifest && !resource.test(path)) || Number(size)>(isManifest?1000000:2000000)) throw Error('团队文件路径或大小无效 '+path)
      if (isManifest) found=true
      if (!changed.has(path)) continue
      const text=yield* git('cat-file','blob',oid)
      if (isManifest) {
        let doc
        try { doc=JSON.parse(text) } catch {}
        if (doc?.format!=='queryshelf-team' || doc.schemaVersion!==1 || typeof doc.teamName!=='string' || !doc.teamName.trim()) throw Error('远端团队清单格式无效。')
      } else projected[path]=text
    }
    if (!found) throw Error('远端缺少团队清单。')
    parseFiles(projected)
  }
  function* write(path, before, after) {
    const reply = yield {path,before,after}
    if (reply.error) throw Error(reply.error)
  }
  const editing = r.mode==='edit'
  let committed=false
  try {
    if (r.mode==='github') {
      const name=githubName(r.url)
      const author=String(r.author||'').trim()
      if(!name || !author || author.length>60 || /[<>\r\n]/.test(author)) throw Error('请填写 GitHub 仓库地址和提交署名。')
      const github=yield* privateRepo(name)
      const url=r.protocol==='https'?'https://github.com/'+name+'.git':'git@github.com:'+name+'.git'
      yield* git('clone','--no-recurse-submodules','--single-branch','--',url,'.')
      const origin=yield* git('remote','get-url','origin')
      if(githubName(origin).toLowerCase()!==name.toLowerCase() || (yield* git('remote','get-url','--push','--all','origin'))!==origin) throw Error('克隆地址与指定 GitHub 仓库不一致。')
      yield* git('ls-files','--error-unmatch','--','queryshelf.team.json')
      parseFiles(yield* read())
      yield* git('config','--local','user.name',author)
      yield* git('config','--local','user.email','member@queryshelf.invalid')
      return {ok:true,github}
    }
    if (yield* git('rev-parse','--show-prefix')) throw Error('请选择独立 Git 仓库的根目录。')
    yield* clean()
    yield* git('ls-files','--error-unmatch','--','queryshelf.team.json')
    const branch = yield* git('branch','--show-current')
    if (!branch) throw Error('请先切换到团队分支。')
    let head = yield* git('rev-parse','HEAD')
    let creator = ''
    try { creator = yield* git('config','--local','user.name') } catch {}
    const before = head
    if (editing && (!r.remote || !r.head || !head.startsWith(r.head) || r.repo!==input.repo)) throw Error('团队库已变化，请重新读取并核对后再编辑。')
    if (r.mode==='rollback' && r.head && !head.startsWith(r.head)) throw Error('团队库已变化，请重新读取后再回滚。')
    let origin = '', outgoing = [], pending = [], github=null
    if (r.mode !== 'publish') {
      const up = yield* git('rev-parse','--abbrev-ref','--symbolic-full-name','@{u}')
      if (up !== 'origin/'+branch) throw Error('请将上游设为 origin 下的同名分支。')
      origin = yield* git('remote','get-url','origin')
      if ((yield* git('remote','get-url','--push','--all','origin')) !== origin) throw Error('拉取和推送地址不同，请检查 origin 配置。')
      if (r.repo && r.repo!==input.repo) throw Error('团队目录发生变化，请重新读取。')
      if (r.remote && r.remote!==origin && !(githubName(r.remote) && githubName(r.remote)===githubName(origin))) throw Error('上游地址发生变化，请重新读取并核对目标团队。')
      const name = githubName(origin)
      if (!name && /github\.com[:/]/i.test(origin)) throw Error('请使用不含凭据的 GitHub HTTPS 或 SSH 仓库地址。')
      if (name && r.mode!=='pull') github=yield* privateRepo(name,editing||r.mode==='rollback')
      if (r.mode==='verify') {
        if (!github) throw Error('当前上游不是 GitHub.com 仓库。')
        const ref='refs/heads/'+branch
        const remote=yield* git('ls-remote','--exit-code','--refs','origin',ref)
        parseFiles(yield* read())
        const same=remote.split(/\s/)[0]===head
        if (same && github.writable) yield* git('push','--dry-run','--no-follow-tags','origin',head+':'+ref)
        const access=!github.writable?'账号只读':same?'推送演练通过':'账号有写权限'
        return {ok:true,github,message:'GitHub 私有仓库 '+github.name+' · '+access+' · '+(same?'分支一致':'分支有差异，请先拉取或预览')+' · 本机文件校验通过'}
      }
      yield* git('fetch','--prune','--no-recurse-submodules','origin')
      const [ahead,behind] = (yield* git('rev-list','--left-right','--count','HEAD...@{u}')).split(/\s+/).map(Number)
      if ((editing||r.mode==='rollback') && ahead) throw Error('本机已有待上传提交。请先到团队同步页预览并处理，避免一并上传。')
      if (behind) {
        if (r.mode==='rollback') throw Error('团队已有新提交，请先拉取并核对后再回滚。')
        const target=yield* git('rev-parse','@{u}')
        const base=ahead ? yield* git('merge-base','HEAD',target) : head
        if (editing) {
          const changed=(yield* git('diff','--name-only','--no-renames','HEAD',target)).split('\n')
          const conflict=changed.filter(path=>Object.hasOwn(r.files||{},path))
          if(conflict.length) return {ok:false,conflict,message:'同事已更新该资料，请先拉取并核对后再编辑。'}
        }
        if (r.mode==='confirm') throw Error('团队已有新提交，请重新预览变更。')
        if (ahead) {
          const mine = new Set((yield* git('diff','--name-only','--no-renames',base,'HEAD')).split('\n').filter(Boolean))
          const conflicts = (yield* git('diff','--name-only','--no-renames',base,target)).split('\n').filter(p=>mine.has(p))
          if (conflicts.length) return {ok:false,message:'本地和远端提交修改了同一文件，请人工核对并在 Git 中合并。',conflict:conflicts}
        }
        yield* checkIncoming(base,target)
        yield* clean()
        if ((yield* git('rev-parse','HEAD'))!==head) throw Error('仓库版本已变化，请重新拉取。')
        try { yield* git('merge',ahead?'--no-edit':'--ff-only',target) }
        catch (err) {
          let conflict = ''
          try { conflict = yield* git('diff','--name-only','--diff-filter=U') } catch {}
          const merging = yield {git:['rev-parse','-q','--verify','MERGE_HEAD']}
          if (merging.status===0) yield* git('merge','--abort')
          if (r.mode==='pull') {
            const list = String(conflict||'').split('\n').filter(Boolean)
            return {ok:false,conflict:list,message:list.length?'拉取与本地修改冲突：'+list.join('、')+'。请人工核对并在 Git 中合并。':'拉取失败：'+(err.message||String(err))}
          }
          throw err
        }
        head = yield* git('rev-parse','HEAD')
      }
      if (ahead) {
        outgoing = (yield* git('log','--format=%h %an · %s','@{u}..HEAD')).split('\n').filter(Boolean)
        pending = (yield* git('diff','--name-status','@{u}','HEAD')).split('\n').filter(Boolean)
      }
    }
    if (r.mode==='rollback') {
      const requested=String(r.target||'').trim()
      if (!/^[0-9a-f]{4,64}$/i.test(requested)) throw Error('无效的回滚版本。')
      let target
      try { target=yield* git('rev-parse','--verify',requested+'^{commit}') }
      catch { throw Error('找不到回滚目标版本。请先拉取刷新活动记录。') }
      let ancestor=true
      try { yield* git('merge-base','--is-ancestor',target,head) } catch { ancestor=false }
      if (!ancestor) throw Error('目标版本不在当前团队历史中，请先拉取刷新活动记录。')
      if (head===target) return {ok:true,changed:0,pushed:false,message:'团队内容已在该版本。'}
      const dirs=['rows','standards','codebooks','bindings','lineage']
      const restore=(yield* git('diff','--name-only','--diff-filter=ACMRT',head,target,'--',...dirs)).split('\n').filter(Boolean)
      const remove=(yield* git('diff','--name-only','--diff-filter=D',head,target,'--',...dirs)).split('\n').filter(Boolean)
      if (!restore.length&&!remove.length) return {ok:true,changed:0,pushed:false,message:'团队内容已在该版本。'}
      let staged=[]
      try {
        for (let i=0;i<restore.length;i+=60) yield* git('checkout',target,'--',...restore.slice(i,i+60))
        for (let i=0;i<remove.length;i+=60) yield* git('rm','-q','--',...remove.slice(i,i+60))
        parseFiles(yield* read())
        staged=(yield* git('diff','--cached','--name-only','--no-renames')).split('\n').filter(Boolean)
        if (staged.length) {
          yield* git('commit','-m','Rollback team content to '+target.slice(0,7))
          committed=true
        }
      } catch (err) {
        if (!committed) { try { yield* git('reset','--hard','HEAD') } catch {} }
        throw err
      }
      if (!staged.length) return {ok:true,changed:0,pushed:false,message:'团队内容已在该版本。'}
      if (github) yield* privateRepo(github.name,true)
      try { yield* git('push','--no-follow-tags','origin','HEAD:refs/heads/'+branch) }
      catch (err) { throw Error('回滚已在本地提交，但推送失败：'+(err.message||String(err))) }
      return {ok:true,changed:staged.length,pushed:true,downloaded:0,message:'已回滚到 '+target.slice(0,7)+' 并推送团队仓库。'}
    }
    const raw = yield* read()
    const files = parseFiles(raw)
    const downloaded = before===head ? 0 : (yield* git('diff','--name-only',before,head)).split('\n').filter(Boolean).length
    if (r.mode==='pull') return {ok:true, downloaded, message:'仅拉取完成，更新 '+downloaded+' 个文件，未上传任何资料。'}
    const {changes,next} = editing ? {changes:[],next:null} : plan(input,files,hash,creator)
    if (editing) {
      for (const [path,local] of Object.entries(r.files||{})) {
        if (!resource.test(path) || (local!==null && (!local || Array.isArray(local) || typeof local!=='object'))) throw Error('团队文件格式无效。')
        const stamped = local===null ? null : stampCreator(path,local,files[path],creator)
        if (stamped===null ? !files[path] : files[path] && hash(stamped)===hash(files[path])) continue
        changes.push({path,local:stamped})
      }
      if (!changes.length) return {ok:true,message:'团队文件没有变化',changed:0,pushed:false}
    }
    const token = hash({repo:input.repo,origin,branch,head,prior:input.prior,changes,files,auto:input.auto,snippets:input.snippets})
    if (r.mode==='preview') return {ok:true,review:{token,changes,outgoing,pending,downloaded,github}}
    if (r.mode==='confirm' && r.token!==token) throw Error('资料或仓库已变化，确认已失效，请重新预览。')
    const unresolved = changes.filter(c=>(c.conflict || (r.mode==='confirm' && c.action==='remove')) && !['local','team'].includes(r.resolutions?.[c.path]))
    if (unresolved.length) return {ok:false, message:'请逐项决定保留哪个版本。',conflict:unresolved.map(c=>c.path)}
    const writes = changes.filter(c=>r.resolutions?.[c.path]!=='team')
    const final = {...files}
    for (const c of writes) {
      if (c.local) final[c.path]=c.local
      else delete final[c.path]
    }
    validate(final)
    if (github && (writes.length || outgoing.length) && !github.writable) throw Error('当前 GitHub 账号没有写权限或仓库已归档，请使用「只拉取」。')
    yield* clean()
    if ((yield* git('rev-parse','HEAD'))!==head || (yield* git('branch','--show-current'))!==branch) throw Error('仓库版本已变化，请重新预览。')
    const done = []
    try {
      for (const {path,local} of writes) {
        if (!resource.test(path)) throw Error('文件路径无效')
        const text = local ? JSON.stringify(local,null,2)+'\n' : null
        yield* write(path,raw[path]??null,text)
        done.push({path,text})
      }
      if (done.length) {
        const paths = done.map(d=>d.path)
        for (let i=0;i<paths.length;i+=80) yield* git('add','-A','--',...paths.slice(i,i+80))
        const staged = (yield* git('diff','--cached','--name-only','--no-renames')).split('\n').sort()
        if (JSON.stringify(staged)!==JSON.stringify(paths.slice().sort())) throw Error('暂存区出现其他修改，已停止提交。')
        yield* git('commit','-m',editing?(r.message||'Update team content'):r.mode==='publish'?'Publish team item':'Sync QueryShelf · '+done.length+' files')
        committed=true
      }
    } catch (err) {
      if ((yield* git('rev-parse','HEAD'))===head) {
        for (let i=0;i<done.length;i+=80) yield* git('reset','-q','HEAD','--',...done.slice(i,i+80).map(d=>d.path))
        for (const {path,text} of done.reverse()) yield* write(path,text,raw[path]??null)
      }
      throw err
    }
    if (!editing) {
      const saved = yield {base:next}
      if (saved.error) throw Error(saved.error)
    }
    if (r.mode==='publish') return {ok:true,message:done.length?'已提交到本机团队仓库，预览同步后可上传。':'该片段已在团队仓库中。'}
    if (done.length || outgoing.length) {
      const commit = yield* git('rev-parse','HEAD')
      if ((yield* git('remote','get-url','--push','--all','origin'))!==origin) throw Error('远端地址已变化，已停止上传。')
      if (github) {
        yield* privateRepo(github.name,true)
        const paths=(yield* git('log','--format=','--name-only','--no-renames','@{u}..HEAD')).split('\n').filter(Boolean)
        if (paths.some(p=>!resource.test(p))) throw Error('待上传提交包含团队资料以外的文件，已停止推送。请在 Git 中核对。')
      }
      try { yield* git('push','--no-follow-tags','origin',commit+':refs/heads/'+branch) }
      catch (err) { throw Error('上传未完成，本地提交已保留，请重新预览。'+err.message) }
    }
    if (editing) return {ok:true,committed,pushed:true,changed:done.length,downloaded,message:'已更新团队资料并推送'}
    return {ok:true,changed:done.length,downloaded,message:'同步完成，拉取 '+downloaded+' 个文件，本次发布 '+done.length+' 个文件。'}
  } catch (e) { return {ok:false,committed,pushed:false,message:(committed?'本地提交已保留。':'')+(e.message||String(e))} }
}
module.exports = {run,plan,resource,githubName,validate,stampCreator}
