// Shared by Node and the isolated JavaScriptCore context. Only native hosts
// execute HTTPS, secure storage and atomic cache operations. Never run in a renderer.
'use strict'
module.exports = function githubCloud({resource,githubName,validate,plan,stampCreator}) {
  // GitHub App public identifier. The device flow never needs a client secret.
  const appClientId='Iv23liOimuWScM9NX9iK'
  const manifestPath='queryshelf.team.json'
  const signIn='请在「切换团队 → GitHub」中重新登录。'
  const denied='当前 GitHub 账号或应用没有写权限，请使用「只拉取」。'
  const stale='团队已有更新，请先拉取并重新核对。'
  const oid=value=>{
    if (!/^[0-9a-f]{40}$/.test(value)) throw Error('GitHub 返回的版本无效。')
    return value
  }
  function checked(reply) {
    if (reply?.error) throw Error(reply.error)
    return reply
  }
  function body(reply) {
    const {status,data}=checked(reply)
    if (status===401) throw Error('GitHub 授权已失效。'+signIn)
    if (status===403||status===429) throw Error('GitHub 拒绝访问，请检查仓库授权、分支保护或稍后重试。')
    if (status===404) throw Error('无法访问团队仓库，请确认已接受邀请且管理员已安装 GitHub App。')
    if (status===409||status===422) throw Error('版本冲突或分支受保护，请重新拉取并检查仓库规则。')
    if (!(status>=200&&status<300)||!data) throw Error('GitHub 请求失败，请检查网络和仓库设置。')
    return data
  }
  function* oauth(path,fields) {
    const reply=checked(yield {http:{path,method:'POST',fields}})
    if (reply.data?.error) return reply.data
    return body(reply)
  }
  function* authorize(clientId) {
    const init=yield* oauth('/login/device/code',{client_id:clientId})
    if (!init.device_code||!init.user_code) throw Error('无法开始登录，请检查 Client ID 并在 GitHub App 启用 Device Flow。')
    const deadline=Date.now()+Math.min(900,Number(init.expires_in)||900)*1000
    let interval=Math.max(5,Number(init.interval)||5)
    checked(yield {device:init.user_code})
    while (Date.now()<deadline) {
      checked(yield {wait:interval})
      if (Date.now()>=deadline) break
      const result=yield* oauth('/login/oauth/access_token',{
        client_id:clientId,device_code:init.device_code,grant_type:'urn:ietf:params:oauth:grant-type:device_code'
      })
      if (result.error==='slow_down') { interval+=5; continue }
      if (result.error==='authorization_pending') continue
      if (result.error==='request_failed') throw Error('GitHub 暂时无法完成登录，请重试。')
      if (result.error==='access_denied') throw Error('已拒绝 GitHub 授权。')
      if (result.access_token) return result
      break
    }
    throw Error('验证码已过期或不可用，请重新登录。')
  }
  function* session(request) {
    const stored=checked(yield {vault:'read'}).session
    const saved=request.mode==='login'||stored?.clientId!==appClientId?null:stored
    const login=!saved&&['login','start'].includes(request.mode)
    const clientId=appClientId
    if (!login&&!saved) throw Error(signIn)
    if (saved?.access && (!saved.expires || saved.expires>Date.now()+90000)) return saved
    if (!login && !saved?.refresh) throw Error(signIn)
    const result=login ? yield* authorize(clientId) : yield* oauth('/login/oauth/access_token',{
      client_id:clientId,grant_type:'refresh_token',refresh_token:saved.refresh
    })
    if (!result.access_token) throw Error('GitHub 登录已过期。'+signIn)
    const fresh={clientId,access:result.access_token,refresh:result.refresh_token||'',
      expires:result.expires_in?Date.now()+result.expires_in*1000:0}
    checked(yield {vault:'save',session:fresh})
    return fresh
  }
  function* list(api) {
    const repos=[]
    function* pages(path,key) {
      const items=[]
      for(let page=1;page<=100;page++){
        const data=yield* api(path+'?per_page=100&page='+page)
        items.push(...data[key])
        if (data[key].length<100 || items.length>=data.total_count) break
      }
      return items
    }
    const user=yield* api('/user')
    for(const app of yield* pages('/user/installations','installations')) {
      if (app.suspended_at || !Number.isSafeInteger(app.id)) continue
      const rows=yield* pages('/user/installations/'+app.id+'/repositories','repositories')
      for (const repo of rows) if (repo.private && repo.visibility==='private' && !repo.disabled) {
        repos.push({name:repo.full_name,id:repo.id,writable:repo.permissions?.push===true&&!repo.archived&&app.permissions?.contents==='write'})
      }
    }
    return {ok:true,login:user.login,repos}
  }
  function* snapshot(api,base,version,previous,access) {
    const tree=yield* api(base+'/git/trees/'+oid(version.commit.tree.sha)+'?recursive=1')
    if (tree.truncated) throw Error('远端文件列表不完整，已保留上次同步的资料。')
    const files={},oids={},sizes={},pending=[]
    let bytes=0,manifest
    for (const entry of tree.tree) {
      const path=entry.path
      if (path!==manifestPath && !/^(rows|standards|lineage|bindings|codebooks)(\/|$)/.test(path)) continue
      if (entry.type==='tree') continue
      if (entry.type!=='blob'||!/^100(644|755)$/.test(entry.mode)) throw Error('团队目录包含链接或特殊文件。')
      if (!path.endsWith('.json')) continue
      if (path!==manifestPath&&!resource.test(path)) throw Error('团队文件路径不符合规范。')
      bytes+=entry.size
      if (!Number.isFinite(bytes)||entry.size>2000000||bytes>80000000) throw Error('团队文件过大，已停止下载。')
      sizes[path]=entry.size
      oids[path]=oid(entry.sha)
      const old=path===manifestPath?previous?.manifest:previous?.files[path]
      if (old && previous.oids[path]===entry.sha) {
        if (path===manifestPath) manifest=old
        else files[path]=old
      } else pending.push(entry)
    }
    if (!oids[manifestPath]) throw Error('此仓库缺少 queryshelf.team.json，请选择已初始化的团队内容库。')
    for (let i=0;i<pending.length;i+=6) {
      const group=pending.slice(i,i+6)
      const results=checked(yield {blobs:group.map(e=>base+'/git/blobs/'+e.sha),access})
      for (let j=0;j<group.length;j++) {
        const {path}=group[j]
        const text=body(results[j])
        let value
        try { value=JSON.parse(text) } catch { throw Error('团队文件格式无效 '+path) }
        if (path===manifestPath) manifest=value
        else files[path]=value
      }
    }
    if (manifest?.format!=='queryshelf-team'||manifest.schemaVersion!==1||typeof manifest.teamName!=='string'||!manifest.teamName.trim()) throw Error('团队清单格式无效。')
    validate(files)
    return {manifest,files,oids,sizes}
  }
  function* run(input,hash) {
    const r=input.request
    let pushed=false,updating=false
    try {
      if (r.mode==='logout') {
        checked(yield {vault:'clear'})
        return {ok:true,loggedOut:true}
      }
      const {access}=yield* session(r)
      function* api(path,method='GET',fields) {
        return body(yield {http:{path,method,fields,access}})
      }
      if (r.mode==='lookup') {
        const name=githubName(r.url)
        if (!name) throw Error('请填写不含令牌的 GitHub 仓库地址。')
        const repo=yield* api('/repos/'+name)
        if (repo.full_name?.toLowerCase()!==name.toLowerCase() || !repo.private || repo.visibility!=='private' || repo.disabled)
          throw Error('请选择可访问的私有仓库。')
        return {ok:true,found:{name:repo.full_name,id:repo.id,writable:repo.permissions?.push===true&&!repo.archived}}
      }
      if (['login','start','repos'].includes(r.mode)) return yield* list(api)
      const join=r.mode==='join',edit=r.mode==='edit'
      if (!['join','verify','pull','preview','confirm','edit','rollback'].includes(r.mode)) throw Error('请使用「预览同步」发布资料。')
      const old=input.cache
      let viewer=''
      try {
        const me=yield* api('/user')
        if (typeof me.login==='string') viewer=me.login.trim()
      } catch {}
      if (!viewer && typeof old?.viewer==='string') viewer=old.viewer
      const name=join?r.name:old?.name
      const id=join?r.id:old?.id
      const remote='https://github.com/'+name
      if (!Number.isSafeInteger(id)||!name||githubName(remote)!==name) throw Error('请选择有效的 GitHub 私有库。')
      if (!join && (r.repo!==input.repo||r.remote!==remote)) throw Error('团队已切换，请重新读取。')
      const base='/repos/'+name
      function* checkRepo() {
        const data=yield* api(base)
        if (data.id!==id||data.full_name!==name||!data.private||data.visibility!=='private'||data.disabled) throw Error('仓库标识或私有状态发生变化，已停止同步。')
        if (!join&&data.default_branch!==old.state.branch) throw Error('默认分支已变更，请重新连接团队。')
        return {name,branch:data.default_branch,writable:!data.archived&&data.permissions?.push===true}
      }
      const github=yield* checkRepo()
      const branch=github.branch
      const latest=yield* api(base+'/commits?sha='+encodeURIComponent(branch)+'&per_page=12')
      const version=latest[0],head=oid(version?.sha)
      if (r.mode==='verify') return {ok:true,github,message:'GitHub 私有库 · '+name+(github.writable?' · 账号可读写':' · 账号只读')+(head===old.head?' · 分支一致':' · 有更新，请拉取')}
      if ((edit||r.mode==='confirm'||r.mode==='rollback') && (!old || old.head!==head || (edit && r.head!==head) || (r.mode==='rollback' && r.head && r.head!==old.head))) throw Error(stale)
      const current=head===old?.head ? {files:old.files,manifest:old.manifest,oids:old.oids,sizes:old.sizes} : yield* snapshot(api,base,version,old,access)
      validate(current.files)
      const creatorCache={...(old?.creators||{})}
      function* enrichCreators(targetFiles) {
        for (const [path,row] of Object.entries(targetFiles)) {
          if (!path.startsWith('rows/') || !row || typeof row!=='object' || Array.isArray(row) || String(row.createdBy||'').trim()) continue
          let creator=creatorCache[path]
          if (!creator) {
            try {
              const commits=yield* api(base+'/commits?sha='+encodeURIComponent(branch)+'&path='+encodeURIComponent(path)+'&per_page=100')
              if (Array.isArray(commits)&&commits.length) {
                const first=commits[commits.length-1]
                creator=String(first?.author?.login||first?.commit?.author?.name||'').trim()
              }
            } catch {}
            if (!creator) creator=String(old?.files?.[path]?.createdBy||viewer||'').trim()
            if (creator) creatorCache[path]=creator
          }
          if (creator) row.createdBy=creator
        }
      }
      yield* enrichCreators(current.files)
      const history=latest.map(v=>({id:v.sha.slice(0,12),sha:v.sha,at:Date.parse(v.commit.author.date)||0,
        author:v.author?.login||v.commit.author.name,title:v.commit.message.split('\n')[0]}))
      const state={cloud:true,revision:head,branch,remote,upstream:'GitHub/'+branch,lastCommit:head.slice(0,12),lastCommitAt:history[0].at,lastSync:Date.now(),history,viewer}
      const cache={...current,head,state,name,id,viewer,creators:creatorCache,prior:old?.prior||{}}
      const paths=new Set([...Object.keys(old?.oids||{}),...Object.keys(current.oids)])
      const downloaded=[...paths].filter(p=>old?.oids[p]!==current.oids[p]).length
      if (join||r.mode==='pull'||r.mode==='preview') checked(yield {cache})
      if (join||r.mode==='pull') return {ok:true,github,downloaded,message:'已更新 '+downloaded+' 个文件，未上传个人资料。'}
      if (r.mode==='rollback') {
        const rawTarget=String(r.target||'').trim()
        let target=''
        if (/^[0-9a-f]{40}$/i.test(rawTarget)) target=rawTarget.toLowerCase()
        else if (/^[0-9a-f]{7,40}$/i.test(rawTarget)) {
          const match=latest.find(v=>v.sha.toLowerCase().startsWith(rawTarget.toLowerCase()))
          if (!match) throw Error('目标版本不在最近提交中，请先拉取刷新活动记录。')
          target=oid(match.sha)
        } else throw Error('无效的回滚版本。')
        const targetCommit=yield* api(base+'/git/commits/'+target)
        const targetVersion={commit:{tree:{sha:oid(targetCommit.tree?.sha)}}}
        const targetSnap=yield* snapshot(api,base,targetVersion,null,access)
        const targetFiles=targetSnap.files
        validate(targetFiles)
        yield* enrichCreators(targetFiles)
        const entries=[], final={...current.files}, sizes={...current.sizes}
        const allPaths=[...new Set([...Object.keys(current.files),...Object.keys(targetFiles)])].sort()
        for (const path of allPaths) {
          const want=targetFiles[path], have=current.files[path]
          if (want===undefined) {
            if (have===undefined) continue
            delete final[path]; delete sizes[path]
            entries.push({path,type:'blob',mode:'100644',sha:null})
          } else {
            if (have!==undefined && hash(want)===hash(have)) continue
            const content=JSON.stringify(want,null,2)+'\n'
            const size=encodeURIComponent(content).replace(/%../g,'x').length
            if (size>2000000) throw Error('文件超过 2 MB '+path)
            final[path]=want; sizes[path]=size
            entries.push({path,type:'blob',mode:'100644',content})
          }
        }
        if (Object.values(sizes).reduce((total,size)=>total+size,0)>80000000) throw Error('团队资料将超过 80 MB，已停止上传。')
        validate(final)
        if (!entries.length) return {ok:true,pushed:false,changed:0,message:'团队内容已在该版本。'}
        if (!github.writable) throw Error(denied)
        const tree=yield* api(base+'/git/trees','POST',{base_tree:oid(version.commit.tree.sha),tree:entries})
        const message='Rollback team content to '+target.slice(0,7)
        const commit=yield* api(base+'/git/commits','POST',{message,tree:oid(tree.sha),parents:[head]})
        const sha=oid(commit.sha)
        const verified=yield* checkRepo()
        if (!verified.writable||verified.branch!==branch) throw Error(denied)
        updating=true
        const ref=yield* api(base+'/git/refs/heads/'+branch.split('/').map(encodeURIComponent).join('/'),'PATCH',{sha,force:false})
        if (ref.object?.sha!==sha) throw Error(stale)
        pushed=true
        cache.head=sha; cache.files=final; cache.sizes=sizes
        for (const {path} of entries) delete cache.oids[path]
        state.revision=sha
        state.lastCommit=sha.slice(0,12)
        state.lastCommitAt=Date.parse(commit.author.date)||Date.now()
        state.history=[{id:state.lastCommit,sha,at:state.lastCommitAt,title:message,author:viewer||commit.author.name},...history].slice(0,12)
        checked(yield {cache})
        return {ok:true,pushed,changed:entries.length,message:'已回滚到 '+target.slice(0,7)+' 并推送。'}
      }
      const files=current.files
      const {changes,next}=edit ? {changes:[],next:cache.prior} : plan({...input,prior:cache.prior},files,hash,viewer)
      if (edit) for (const [path,local] of Object.entries(r.files||{})) {
        if (!resource.test(path)||(local!==null&&(!local||typeof local!=='object'||Array.isArray(local)))) throw Error('团队文件无效。')
        const stamped=local===null?null:stampCreator(path,local,files[path],viewer)
        if (stamped===null?!files[path]:files[path]&&hash(stamped)===hash(files[path])) continue
        changes.push({path,local:stamped})
      }
      const token=hash({repo:input.repo,id,branch,head,changes,prior:cache.prior})
      if (r.mode==='preview') return {ok:true,review:{token,changes,outgoing:[],pending:[],downloaded,github}}
      if (!edit&&r.token!==token) throw Error('预览内容发生变化，请重新核对。')
      for (const c of changes) if ((c.conflict||c.action==='remove')&&!['local','team'].includes(r.resolutions?.[c.path])) throw Error('请逐项确认冲突与移除操作。')
      const writes=changes.filter(c=>edit||r.resolutions?.[c.path]!=='team')
      const final={...files}
      const sizes={...current.sizes}
      const entries=writes.map(({path,local})=>{
        if (!resource.test(path)) throw Error('团队文件路径无效。')
        const entry={path,type:'blob',mode:'100644'}
        if (local===null) { delete final[path]; delete sizes[path]; entry.sha=null }
        else {
          final[path]=local
          entry.content=JSON.stringify(local,null,2)+'\n'
          sizes[path]=encodeURIComponent(entry.content).replace(/%../g,'x').length
          if (sizes[path]>2000000) throw Error('文件超过 2 MB '+path)
        }
        return entry
      })
      if (Object.values(sizes).reduce((total,size)=>total+size,0)>80000000) throw Error('团队资料将超过 80 MB，已停止上传。')
      validate(final)
      if (entries.length) {
        if (!github.writable) throw Error(denied)
        const tree=yield* api(base+'/git/trees','POST',{base_tree:oid(version.commit.tree.sha),tree:entries})
        const message='Sync QueryShelf · '+entries.length+' files'
        const commit=yield* api(base+'/git/commits','POST',{message,tree:oid(tree.sha),parents:[head]})
        const sha=oid(commit.sha)
        const verified=yield* checkRepo()
        if (!verified.writable||verified.branch!==branch) throw Error(denied)
        updating=true
        const ref=yield* api(base+'/git/refs/heads/'+branch.split('/').map(encodeURIComponent).join('/'),'PATCH',{sha,force:false})
        if (ref.object?.sha!==sha) throw Error(stale)
        pushed=true
        cache.head=sha
        cache.files=final
        cache.sizes=sizes
        // Invalidate the changed blob IDs. Re-fetch just these when a peer next pushes.
        for(const {path} of entries)delete cache.oids[path]
        state.revision=sha
        state.lastCommit=sha.slice(0,12)
        state.lastCommitAt=Date.parse(commit.author.date)||Date.now()
        state.history=[{id:state.lastCommit,sha,at:state.lastCommitAt,title:message,author:viewer||commit.author.name},...history].slice(0,12)
      }
      cache.prior=next
      checked(yield {cache})
      return {ok:true,pushed,changed:writes.length,message:pushed?'已推送 '+writes.length+' 项变更。':'已核对，没有需要推送的变更。'}
    } catch (e) {
      const note=pushed?'GitHub 已更新，本机缓存保存失败，请重新拉取。':updating?'请先拉取并确认远端结果，再决定是否重试。':''
      return {ok:false,pushed,message:note+e.message}
    }
  }
  return {run}
}
