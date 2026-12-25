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
function plan(input, files, hash) {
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
    if (auto[path] || files[path]?.ddl || files['lineage/'+obj.id+'.json']) continue
    if (selected.has(obj.id)) desired[path] = obj
    else if (files[path] && (removed.has(obj.id) || (r.mode==='direct' && Array.isArray(r.selection)))) desired[path] = null
  }
  if (managed) for (const [path, mark] of Object.entries(prior)) {
    if (!resource.test(path)) continue
    const automatic = !mark.includes(':') || mark.endsWith(':A')
    if (automatic && !auto[path] && !(path in snippets)) desired[path] = null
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
  function* write(path, before, after) {
    const reply = yield {path,before,after}
    if (reply.error) throw Error(reply.error)
  }
  try {
    if (yield* git('rev-parse','--show-prefix')) throw Error('请选择独立 Git 仓库的根目录。')
    yield* clean()
    yield* git('ls-files','--error-unmatch','--','queryshelf.team.json')
    const branch = yield* git('branch','--show-current')
    if (!branch) throw Error('请先切换到团队分支。')
    let head = yield* git('rev-parse','HEAD')
    const before = head
    let origin = '', outgoing = [], pending = []
    if (r.mode !== 'publish') {
      const up = yield* git('rev-parse','--abbrev-ref','--symbolic-full-name','@{u}')
      if (up !== 'origin/'+branch) throw Error('请将上游设为 origin 下的同名分支。')
      origin = yield* git('remote','get-url','origin')
      if ((yield* git('remote','get-url','--push','--all','origin')) !== origin) throw Error('拉取和推送地址不同，请检查 origin 配置。')
      yield* git('fetch','--prune','--no-recurse-submodules','origin')
      const [ahead,behind] = (yield* git('rev-list','--left-right','--count','HEAD...@{u}')).split(/\s+/).map(Number)
      if (behind) {
        if (r.mode==='confirm') throw Error('团队已有新提交，请重新预览变更。')
        if (ahead) {
          if (r.mode==='pull') throw Error('本地有待上传提交，无法快进。请改用预览同步。')
          const base = yield* git('merge-base','HEAD','@{u}')
          const mine = new Set((yield* git('diff','--name-only','--no-renames',base,'HEAD')).split('\n').filter(Boolean))
          const conflicts = (yield* git('diff','--name-only','--no-renames',base,'@{u}')).split('\n').filter(p=>mine.has(p))
          if (conflicts.length) return {ok:false,message:'本地和远端提交修改了同一文件，请先在 Git 中合并。',conflict:conflicts}
        }
        yield* clean()
        try { yield* git('merge',ahead?'--no-edit':'--ff-only','@{u}') }
        catch (err) {
          const merging = yield {git:['rev-parse','-q','--verify','MERGE_HEAD']}
          if (merging.status===0) yield* git('merge','--abort')
          throw err
        }
        head = yield* git('rev-parse','HEAD')
      }
      if (ahead) {
        outgoing = (yield* git('log','--format=%h %an · %s','@{u}..HEAD')).split('\n').filter(Boolean)
        pending = (yield* git('diff','--name-status','@{u}','HEAD')).split('\n').filter(Boolean)
      }
    }
    const raw = yield* read()
    const files = Object.fromEntries(Object.entries(raw).map(([p,v])=>[p,JSON.parse(v)]))
    validate(files)
    const downloaded = before===head ? 0 : (yield* git('diff','--name-only',before,head)).split('\n').filter(Boolean).length
    if (r.mode==='pull') return {ok:true, downloaded, message:'仅拉取完成，更新 '+downloaded+' 个文件，未上传任何资料。'}
    const {changes,next} = plan(input,files,hash)
    const token = hash({repo:input.repo,origin,branch,head,prior:input.prior,changes,files,auto:input.auto,snippets:input.snippets})
    if (r.mode==='preview') return {ok:true,review:{token,changes,outgoing,pending,downloaded}}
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
        yield* git('commit','-m',r.mode==='publish'?'Publish team item':'Sync QueryShelf · '+done.length+' files')
      }
    } catch (err) {
      if ((yield* git('rev-parse','HEAD'))===head) {
        for (let i=0;i<done.length;i+=80) yield* git('reset','-q','HEAD','--',...done.slice(i,i+80).map(d=>d.path))
        for (const {path,text} of done.reverse()) yield* write(path,text,raw[path]??null)
      }
      throw err
    }
    const saved = yield {base:next}
    if (saved.error) throw Error(saved.error)
    if (r.mode==='publish') return {ok:true,message:done.length?'已提交到本机团队仓库，预览同步后可上传。':'该片段已在团队仓库中。'}
    if (done.length || outgoing.length) {
      const commit = yield* git('rev-parse','HEAD')
      if ((yield* git('remote','get-url','--push','--all','origin'))!==origin) throw Error('远端地址已变化，已停止上传。')
      try { yield* git('push','origin',commit+':refs/heads/'+branch) }
      catch (err) { throw Error('上传未完成，本地提交已保留，请重新预览。'+err.message) }
    }
    return {ok:true,changed:done.length,downloaded,message:'同步完成，拉取 '+downloaded+' 个文件，本次发布 '+done.length+' 个文件。'}
  } catch (e) { return {ok:false,message:e.message||String(e)} }
}
module.exports = {run,plan,resource}
