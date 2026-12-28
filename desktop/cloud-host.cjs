'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {setTimeout:delay}=require('node:timers/promises')
const cloud=require('./github-cloud.cjs')(require('./team-engine.cjs'))

async function request({path,method='GET',fields,access},blob=false,signal) {
  const oauth=path==='/login/device/code'||path==='/login/oauth/access_token'
  const url=new URL((oauth?'https://github.com':'https://api.github.com')+path)
  if (!path.startsWith('/') || (access&&url.origin!=='https://api.github.com')) throw Error('无效的 GitHub 地址。')
  const headers={Accept:'application/json','Content-Type':'application/json','User-Agent':'QueryShelf'}
  if (access) headers.Authorization='Bearer '+access
  try {
    const timeout=AbortSignal.timeout(35000)
    const response=await fetch(url,{method,headers,body:JSON.stringify(fields),redirect:'error',
      signal:signal?AbortSignal.any([timeout,signal]):timeout})
    const data=await response.json()
    if (blob&&response.ok) {
      if (data.encoding!=='base64'||data.size>2000000) throw Error()
      return {status:response.status,data:new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(data.content,'base64'))}
    }
    return {status:response.status,data}
  } catch {
    throw Error(signal?.aborted?'已取消登录。':'GitHub 请求失败，请检查网络连接后重试。')
  }
}

class CloudHost {
  constructor(host,hash,read,write) {
    this.host=host
    this.hash=hash
    this.read=read
    this.write=write
    this.root=path.join(host.dataDir,'GitHubTeams')
    this.secrets=path.join(host.dataDir,'.github-session')
    this.request=request
  }
  folder(id) {
    if (!/^[1-9]\d*$/.test(String(id))) throw Error('无效的仓库编号。')
    return path.join(this.root,String(id))
  }
  active(repo) {
    return !!repo&&path.dirname(repo)===this.root&&/^[1-9]\d*$/.test(path.basename(repo))
  }
  snapshot(repo) {
    const file=path.join(repo,'snapshot.json')
    if (fs.existsSync(file)&&fs.realpathSync(file)!==file) throw Error('缓存路径无效。')
    const cache=this.read(file,null)
    if (cache&&this.folder(cache.id)!==repo) throw Error('团队缓存不匹配。')
    return cache
  }
  vault(op) {
    const enc=this.host.encryption
    if (op.vault==='clear') { fs.rmSync(this.secrets,{force:true}); return {} }
    if (!enc?.isEncryptionAvailable()) throw Error('系统安全存储不可用，请检查当前用户的加密设置。')
    try {
      if (op.vault==='read') {
        const data=this.read(this.secrets,null)
        return {session:data?JSON.parse(enc.decryptString(data)):null}
      }
      this.write(this.secrets,enc.encryptString(JSON.stringify(op.session)))
      return {}
    } catch { throw Error('系统无法存取 GitHub 登录信息，请重新登录。') }
  }
  async step(repo,op,signal) {
    if (signal?.aborted) throw Error('已取消登录。')
    if (op.vault) return this.vault(op)
    if (op.http) return this.request(op.http,false,signal)
    if (op.blobs) return Promise.all(op.blobs.map(path=>this.request({path,access:op.access},true,signal)))
    if (op.wait) { await delay(op.wait*1000,null,{signal}); return {} }
    if (op.device) { this.host.emit('teamDevice',{code:op.device}); return {} }
    if (op.cache && this.folder(op.cache.id)===repo) {
      fs.mkdirSync(repo,{recursive:true,mode:0o700})
      if (fs.realpathSync(repo)!==repo) throw Error('缓存目录包含链接。')
      this.write(path.join(repo,'snapshot.json'),op.cache)
      return {}
    }
    throw Error('无法处理 GitHub 操作。')
  }
  async run(input,signal) {
    if (input.repo) input.cache=this.snapshot(input.repo)
    const engine=cloud.run(input,this.hash)
    let step=engine.next()
    while(!step.done) {
      let reply
      try { reply=await this.step(input.repo,step.value,signal) }
      catch(error) { reply={error:error.message} }
      step=engine.next(reply)
    }
    return step.value
  }
  async connect(d) {
    if (d.mode==='cancel') { this.login?.abort(); return }
    if (!['login','start','lookup','repos','join','logout'].includes(d.mode)||this.host.teamSyncing) throw Error('请等待当前操作完成。')
    this.host.teamSyncing=true
    const controller=new AbortController()
    if (['login','start','lookup','repos'].includes(d.mode)) this.login=controller
    try {
      const repo=d.mode==='join'?this.folder(d.id):''
      const result=await this.run({repo,request:d},controller.signal)
      if (controller.signal.aborted) return
      if (result.ok&&repo) {
        const settings={...this.host.settings,teamRepoPath:repo}
        this.write(this.host.settingsPath,settings)
        this.host.settings=settings
        this.host.emitTeamLoaded()
      }
      this.host.emit('teamCloudResult',result)
    } finally { this.host.teamSyncing=false; this.login=null }
  }
}
module.exports={CloudHost}
