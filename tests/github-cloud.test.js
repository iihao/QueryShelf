import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {normalizeTeamPayload} from '../src/teamCore.js'
const require=createRequire(import.meta.url)
const {Host}=require('../desktop/host.cjs')
const core=require('../desktop/team-engine.cjs')
const cloud=require('../desktop/github-cloud.cjs')(core)
const name='example/shelf',base='/repos/'+name,remote='https://github.com/'+name
const sha=n=>String(n).padStart(40,'0')
const response=data=>({data,status:200})
const key='test-access',refresh='test-refresh'
const session={access_token:key,refresh_token:refresh,expires_in:28800}
const pathA='rows/a.json'
const fileA={id:'a',name:'Sample',kind:'SQL',body:'select 1'}
const manifest={format:'queryshelf-team',schemaVersion:1,teamName:'Sample team'}

function fixture(t) {
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'qs-cloud-test-')))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const log=[],requests=[]
 const repo={id:91,full_name:name,private:true,visibility:'private',default_branch:'main',permissions:{push:true}}
 const author={name:'Alice',date:'2026-01-01T00:00:00Z'}
 const initial={'queryshelf.team.json':manifest,[pathA]:fileA}
 const server={head:1,tree:2,files:{...initial},pending:null,conflict:false,commitTrees:{1:2},
  treeFiles:new Map([[2,JSON.parse(JSON.stringify(initial))]]),blobs:{}}
 const make=async()=>{
  const host=new Host({dataDir:dir,emit:(event,data)=>log.push([event,data]),gitBinary:'/no/git',
    encryption:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).toString('base64'),decryptString:s=>Buffer.from(s,'base64').toString()}})
  host.gitAsync=host.gitSync=()=>assert.fail('unexpected git invocation')
  host.cloud.request=async (op,blob)=>{
   const {path:p,fields,method,access}=op
   requests.push({path:p,fields,method})
   if (p==='/login/device/code') return response({user_code:'ABCD-EFGH',device_code:'private-device-code',expires_in:900,interval:5})
   if (p==='/login/oauth/access_token') return response(session)
   assert.equal(access,key)
   if (p==='/user')return response({login:'alice'})
   if (p.startsWith('/user/installations?'))return response({installations:[{id:1,permissions:{contents:'write'}}]})
   if (p.startsWith('/user/installations/1/repositories?'))return response({repositories:[repo,{...repo,id:10,private:false,visibility:'public'}]})
   if (p===base)return response(repo)
   if (p.startsWith(base+'/commits?')&&p.includes('&path='))return response([{sha:sha(1),author:{login:'alice'},commit:{author,message:'init'}}])
   if (p===base+'/commits?sha=main&per_page=12'){
    const list=[]
    for (let n=server.head;n>=1&&list.length<12;n--) {
     const tree=server.commitTrees[n] ?? (n===server.head?server.tree:null)
     if (tree) list.push({sha:sha(n),commit:{author,message:n===server.head?'test':'prior',tree:{sha:sha(tree)}}})
    }
    return response(list)
   }
   if (method==='GET'&&p.startsWith(base+'/git/commits/')){
    const n=Number(p.slice((base+'/git/commits/').length)),tree=server.commitTrees[n]
    if (!tree)return {status:404,data:{message:'Not Found'}}
    return response({sha:sha(n),tree:{sha:sha(tree)}})
   }
   if (p.startsWith(base+'/git/trees/')&&p.endsWith('?recursive=1')){
    const treeN=Number(p.slice((base+'/git/trees/').length).split('?')[0])
    const files=server.treeFiles.get(treeN) ?? (treeN===server.tree?server.files:null)
    if (!files)return {status:404,data:{message:'Not Found'}}
    const tree=Object.entries(files).map(([path,obj],i)=>{
     const id=sha(path==='queryshelf.team.json'?5000:treeN*100+i)
     server.blobs[id]=obj==='broken'?'{':JSON.stringify(obj)
     return {path,type:'blob',mode:'100644',size:server.blobs[id].length,sha:id}
    })
    return response({tree,truncated:false})
   }
   if (blob)return response(server.blobs[p.split('/').pop()])
   if (p===base+'/git/trees'){
    assert.equal(fields.base_tree,sha(server.tree))
    server.pending={...server.files}
    for (const item of fields.tree) {
     if (item.sha===null)delete server.pending[item.path]
     else server.pending[item.path]=JSON.parse(item.content)
    }
    return response({sha:sha(server.tree+1)})
   }
   if (p===base+'/git/commits'){
    assert.deepEqual(fields.parents,[sha(server.head)])
    return response({sha:sha(server.head+1),author})
   }
   if (p===base+'/git/refs/heads/main'){
    assert.equal(method,'PATCH')
    assert.equal(fields.force,false)
    if (server.conflict)return {status:422,data:{}}
    server.head++;server.tree++;server.files=server.pending
    server.commitTrees[server.head]=server.tree
    server.treeFiles.set(server.tree,JSON.parse(JSON.stringify(server.files)))
    return response({object:{sha:fields.sha}})
   }
   assert.fail('Unexpected endpoint '+p)
  }
  const step=host.cloud.step.bind(host.cloud)
  host.cloud.step=async(repo,op,signal)=>op.wait?{}:step(repo,op,signal)
  await host.handle({op:'load'})
  return host
 }
 return {make,log,repo,requests,server,dir}
}
async function connect(host,log){
 await host.handle({op:'teamCloud',mode:'start'})
 assert.equal(log.at(-1)[0],'teamCloudResult')
 assert.deepEqual(log.at(-1)[1].repos,[{name,id:91,writable:true}])
 await host.handle({op:'teamCloud',mode:'join',name,id:91})
 assert.equal(log.at(-1)[1].ok,true,log.at(-1)[1].message)
 return {repo:host.teamRepoURL(),remote,management:false}
}

test('device flow obeys polling and backoff, supports cancellation, expiry and refresh without a client secret',()=>{
 const flow=cloud.run({request:{mode:'start'}})
 assert.equal(flow.next().value.vault,'read')
 const init=flow.next({}).value.http
 assert.equal(init.path,'/login/device/code')
 assert.deepEqual(Object.keys(init.fields),['client_id'])
 assert.equal(flow.next(response({user_code:'ABCD-EFGH',device_code:'private',interval:7,expires_in:900})).value.device,'ABCD-EFGH')
 assert.equal(flow.next({}).value.wait,7)
 assert.equal(flow.next({}).value.http.fields.device_code,'private')
 assert.equal(flow.next(response({error:'authorization_pending'})).value.wait,7)
 flow.next({})
 assert.equal(flow.next(response({error:'slow_down'})).value.wait,12)
 assert.equal(flow.next({error:'已取消登录。'}).value.ok,false)
 const resume=cloud.run({request:{mode:'repos'}})
 resume.next()
 const op=resume.next({session:{clientId:init.fields.client_id,access:key,refresh,expires:1}}).value.http
 assert.equal(op.fields.grant_type,'refresh_token')
 assert.equal(op.fields.refresh_token,refresh)
 assert.ok(!('client_secret' in op.fields))
 const saved=resume.next(response({...session,refresh_token:'rotated'})).value
 assert.equal(saved.vault,'save')
 assert.equal(saved.session.refresh,'rotated')
 const expired=cloud.run({request:{mode:'start'}})
 expired.next();expired.next({})
 expired.next(response({user_code:'ABCD-EFGH',device_code:'private'}));expired.next({});expired.next({})
 assert.match(expired.next(response({error:'expired_token'})).value.message,/过期/)
})

test('built-in login, private repository selection, offline cache and logout require no git or CLI',async t=>{
 const {make,log,requests,dir}=fixture(t),host=await make()
 const target=await connect(host,log)
 const data=normalizeTeamPayload(host.teamPayload())
 assert.equal(data.state.cloud,true)
 assert.equal(data.rows[0].body,'select 1')
 assert.equal(data.rows[0].createdBy,'alice')
 assert.equal(host.teamPayload().state.viewer,'alice')
 assert.equal(log.find(([e])=>e==='teamDevice')[1].code,'ABCD-EFGH')
 assert.doesNotMatch(JSON.stringify(log),/private-device-code|test-access|test-refresh/)
 for (const file of ['settings.json','.github-session','GitHubTeams/91/snapshot.json'])
  assert.doesNotMatch(fs.readFileSync(path.join(dir,file),'utf8'),/private-device-code|test-access|test-refresh/)
 requests.length=0
 const reopened=await make()
 assert.equal(requests.length,0)
 assert.equal(reopened.teamPayload().manifest.teamName,'Sample team')
 assert.ok((await reopened.teamSync([],{...target,mode:'pull'})).ok)
 assert.equal(requests.filter(r=>r.path.includes('/blobs/')).length,0)
 await reopened.handle({op:'teamCloud',mode:'logout'})
 assert.equal(fs.existsSync(path.join(dir,'.github-session')),false)
 assert.match((await reopened.teamSync([],{...target,mode:'pull'})).message,/登录/)
 assert.equal(reopened.teamPayload().configured,true)
})

test('REST sync publishes one commit only after review, protects stale decisions and keeps valid cache on failure',async t=>{
 const {make,log,server,requests,repo}=fixture(t),host=await make()
 const target=await connect(host,log)
 const sync=(mode,extra={})=>host.teamSync(['b','c'],{...target,mode,...extra})
 host.records=Object.fromEntries(['b','c'].map(id=>[id,{...fileA,id,name:id}]))
 let review=(await sync('preview')).review
 assert.equal(review.changes.length,2)
 assert.equal(server.pending,null)
 server.head++
 assert.equal((await sync('confirm',{token:review.token})).ok,false)
 review=(await sync('preview')).review
 repo.permissions.push=false
 assert.equal((await sync('confirm',{token:review.token})).ok,false)
 assert.equal(server.pending,null)
 repo.permissions.push=true
 const res=await sync('confirm',{token:review.token})
 assert.equal(res.ok,true,res.message)
 assert.equal(res.changed,2)
 assert.equal(requests.filter(r=>r.method==='PATCH').length,1)
 assert.equal(Object.keys(server.files).length,4)
 assert.equal(server.files['rows/b.json'].createdBy,'alice')
 const before=host.teamPayload().state.revision
 const edit={...target,head:before,files:{'lineage/a.json':{rowId:'a',upstream:['a'],downstream:['b']}}}
 server.conflict=true
 assert.equal((await host.teamWrite(edit)).ok,false)
 assert.equal(host.teamPayload().state.revision,before)
 server.conflict=false
 assert.equal((await host.teamWrite(edit)).pushed,true)
 assert.equal((await host.teamWrite(edit)).ok,false)
 assert.deepEqual(normalizeTeamPayload(host.teamPayload()).lineage.a.upstream,['a'])
 assert.ok((await host.teamWrite({...edit,head:host.teamPayload().state.revision,files:{'lineage/a.json':null}})).ok)
 assert.equal(server.files['lineage/a.json'],undefined)
 server.head++;server.tree++;server.files[pathA]='broken'
 assert.match((await sync('pull')).message,/格式无效/)
 assert.equal(host.teamPayload().cloudFiles[pathA].body,'select 1')
 repo.visibility='public'
 assert.equal((await sync('verify')).ok,false)
 assert.equal((await sync('preview')).ok,false)
})

test('built-in GitHub sync can roll back a pushed change with a new commit',async t=>{
 const {make,log,server,repo}=fixture(t),host=await make()
 const target=await connect(host,log)
 const before=host.teamPayload().state.revision
 const edit={...target,head:before,files:{[pathA]:{...fileA,body:'select 2'}}}
 const pushed=await host.teamWrite(edit)
 assert.equal(pushed.ok,true,pushed.message)
 assert.equal(server.files[pathA].body,'select 2')
 assert.equal(server.files[pathA].createdBy,'alice')
 const head=host.teamPayload().state.revision
 assert.notEqual(head,before)
 repo.permissions.push=false
 const denied=await host.teamSync([],{...target,mode:'rollback',target:before,head,repo:target.repo,remote})
 assert.equal(denied.ok,false)
 assert.equal(server.files[pathA].body,'select 2')
 repo.permissions.push=true
 const rolled=await host.teamSync([],{...target,mode:'rollback',target:before,head,repo:target.repo,remote})
 assert.equal(rolled.ok,true,rolled.message)
 assert.equal(server.files[pathA].body,'select 1')
 assert.notEqual(host.teamPayload().state.revision,head)
 assert.match(host.teamPayload().state.history[0].title,/Rollback team content/)
})

test('manual private repository lookup validates addresses and refuses public repositories',async t=>{
 const {make,repo,log,requests}=fixture(t),host=await make()
 await host.handle({op:'teamCloud',mode:'start'})
 const lookup=async url=>{
  await host.handle({op:'teamCloud',mode:'lookup',url})
  return log.at(-1)[1]
 }
 const before=requests.length
 assert.equal((await lookup('https://secret@github.com/example/shelf')).ok,false)
 assert.equal(requests.length,before)
 assert.equal((await lookup(remote)).found.name,name)
 repo.visibility='public'
 assert.equal((await lookup(remote)).ok,false)
 assert.equal(host.teamRepoURL(),'')
})
