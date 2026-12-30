import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import http from 'node:http'

const require=createRequire(import.meta.url)
const {Host}=require('../desktop/host.cjs')

function fixture(dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'queryshelf-desktop-test-'))){
 const events=[]
 const host=new Host({
  dataDir,emit:(kind,data)=>events.push([kind,data]),
  dialog:{showOpenDialog:async()=>({canceled:true,filePaths:[]})},
  shell:{openPath:async()=>'',showItemInFolder:()=>{},trashItem:async()=>{}},
  clipboard:{read:async()=>[],writeText:async()=>{}},
  encryption:{isEncryptionAvailable:()=>false,encryptString:x=>x,decryptString:x=>x},
 })
 return {dataDir,events,host}
}

test('desktop host loads, saves, edits, tags, trashes, restores and restores versions',async()=>{
 const {dataDir,events,host}=fixture()
 await host.handle({op:'load'})
 assert.deepEqual(events.find(([kind])=>kind==='loaded')[1],[])
 await host.handle({op:'save',row:{kind:'SQL',name:'示例 查询',body:'select 1;',raw:'select 1;',refs:[],tips:[],tags:[]}})
 const saved=events.findLast(([kind])=>kind==='saved')[1]
 assert.match(saved.id,/^[0-9a-f-]{36}$/)
 assert.match(saved.file,/^示例_查询-[0-9a-f]{8}\.sql$/)
 assert.ok(fs.existsSync(host.filePath(saved)))
 const id=saved.id
 await host.handle({op:'star',id,star:true})
 assert.equal(host.records[id].star,true)
 await host.handle({op:'tags',ids:[id],add:['月报'],remove:[]})
 assert.deepEqual(host.records[id].tags,['月报'])
 await host.handle({op:'edit',id,row:{...host.records[id],name:'新名称',file:'new.sql',body:'select 2;'}})
 assert.equal(host.records[id].body,'select 2;')
 assert.ok(!fs.existsSync(path.join(host.root,'SQL',saved.file)))
 assert.ok(fs.existsSync(path.join(host.root,'SQL','new.sql')))
 await host.handle({op:'delete',id})
 assert.equal(host.records[id],undefined)
 assert.equal(host.trash[id].id,id)
 assert.ok(fs.existsSync(path.join(host.root,'.trash',require('node:crypto').createHash('sha256').update(id).digest('hex'))))
 await host.handle({op:'restoreTrash',id})
 assert.ok(host.records[id])
 assert.equal(host.trash[id],undefined)
 assert.ok(events.some(([kind,data])=>kind==='restoredTrash'&&data===id))
 await host.handle({op:'history'})
 const history=events.findLast(([kind])=>kind==='history')[1]
 assert.ok(history.length>0)
 await host.handle({op:'restore',i:0})
 const restored=events.findLast(([kind])=>kind==='restored')[1]
 assert.ok(restored.id!==id)
 assert.match(restored.name,/^恢复 · /)
 fs.rmSync(dataDir,{recursive:true,force:true})
})

test('desktop host saves multiple imported rows in one batch',async()=>{
 const {dataDir,events,host}=fixture()
 await host.handle({op:'load'})
 await host.handle({op:'saveMany',rows:[{kind:'SQL',name:'导入查询',body:'select 1;',teamSourceId:'t1'},{kind:'MD',name:'导入说明',body:'# 说明',teamSourceId:'t2'}]})
 const batch=events.findLast(([kind])=>kind==='savedBatch')[1]
 assert.equal(batch.length,2)
 assert.ok(batch.every(row=>fs.existsSync(host.filePath(row))))
 assert.equal(Object.keys(host.records).length,2)
 await host.handle({op:'saveMany',rows:[{kind:'SQL',name:'导入查询',body:'select 1;',teamSourceId:'t1'},{kind:'SQL',name:'新片段',body:'select 2;',teamSourceId:'t3'}]})
 assert.equal(events.findLast(([kind])=>kind==='savedBatch')[1].length,1)
 assert.equal(Object.keys(host.records).length,3)
 await host.handle({op:'save',row:{kind:'SQL',name:'导入查询',body:'select 1;',teamSourceId:'t1'}})
 assert.equal(events.at(-1)[0],'error')
 assert.match(events.at(-1)[1],/未重复保存/)
 assert.equal(Object.keys(host.records).length,3)
 await host.handle({op:'saveMany',rows:[]})
 assert.equal(events.at(-1)[0],'error')
 assert.equal(Object.keys(host.records).length,3)
 fs.rmSync(dataDir,{recursive:true,force:true})
})

test('desktop host persists standards, codebooks, lineage and drafts',async()=>{
 const {dataDir,events,host}=fixture()
 await host.handle({op:'load'})
 await host.handle({op:'saveRules',rows:[{id:'r1',name:'示例口径',aliases:[],sql:'t.status = 1',note:'',enabled:true}]})
 await host.handle({op:'saveEnums',db:{version:2,books:[{id:'b1',name:'状态',items:[{value:'1',label:'是'}],source:''}],bindings:{}}})
 await host.handle({op:'saveLineage',lineage:{version:1,rows:{x:{upstream:['t'],downstream:[]}}}})
 await host.handle({op:'saveFeedback',feedback:{version:1,tables:{},terms:{}}})
 await host.handle({op:'draft',seq:7,value:{id:'11111111-1111-1111-1111-111111111111',turns:[],sql:'select 1;',request:'需求',dialect:'Vertica',parent:-1,time:1}})
 const savedEvents=events.filter(([kind])=>['rulesSaved','enumSaved','lineageSaved','feedbackSaved','draftSaved'].includes(kind))
 assert.equal(savedEvents.length,5)
 assert.equal(events.findLast(([kind])=>kind==='draftSaved')[1],7)
 const other=fixture(dataDir)
 await other.host.handle({op:'load'})
 assert.equal(other.events.find(([kind])=>kind==='rules')[1][0].name,'示例口径')
 assert.equal(other.events.find(([kind])=>kind==='enums')[1].books[0].id,'b1')
 assert.deepEqual(other.events.find(([kind])=>kind==='lineage')[1].rows.x.upstream,['t'])
 assert.equal(other.events.find(([kind])=>kind==='chats')[1].sessions.length,1)
 fs.rmSync(dataDir,{recursive:true,force:true})
})

test('desktop host team publish and git sync work against a local bare remote',async()=>{
 const {dataDir,events,host}=fixture()
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'queryshelf-desktop-team-'))
 const remote=path.join(base,'remote.git'),repo=path.join(base,'repo')
 const git=(args,cwd=base)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']})
 git(['init','--bare','--initial-branch=main',remote],base)
 fs.mkdirSync(repo,{recursive:true})
 git(['init','-b','main'],repo)
 git(['config','user.name','Test'],repo);git(['config','user.email','test@example.com'],repo)
 fs.writeFileSync(path.join(repo,'queryshelf.team.json'),JSON.stringify({format:'queryshelf-team',schemaVersion:1,teamName:'Desktop Test'}))
 git(['add','queryshelf.team.json'],repo);git(['commit','-m','init'],repo);git(['remote','add','origin',remote],repo);git(['push','-u','origin','main'],repo)
 host.settings.teamRepoPath=repo
 await host.handle({op:'load'})
 assert.equal(events.findLast(([kind])=>kind==='teamLoaded')[1].configured,true)
 host.records['test-id']={id:'test-id',kind:'SQL',name:'Shared test',body:'select 42;',raw:'select 42;',ddl:false,time:123,refs:[],tips:[]}
 await host.handle({op:'teamPublish',id:'test-id'})
 const localLog=git(['log','--oneline','-2'],repo)
 assert.match(localLog,/Publish team item/)
 const sync=await host.teamSync()
 assert.equal(sync.ok,true)
 assert.match(git(['log','--oneline','-1'],remote),/Publish team item/)
 const team=host.teamPayload()
 assert.equal(team.configured,true)
 assert.equal(team.rows.length,1)
 assert.equal(team.rows[0].team,true)
 fs.rmSync(dataDir,{recursive:true,force:true})
 fs.rmSync(base,{recursive:true,force:true})
})

test('desktop host configures a model and handles probe and generation events',async()=>{
 const {dataDir,events,host}=fixture()
 const requests=[]
 const server=http.createServer((req,res)=>{
  const chunks=[]
  req.on('data',chunk=>chunks.push(chunk))
  req.on('end',()=>{
   const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString('utf8')):null
   requests.push({url:req.url,auth:req.headers.authorization,body})
   res.setHeader('Content-Type','application/json')
   if(req.url.endsWith('/models'))res.end(JSON.stringify({data:[{id:'test-model'},{id:'second-model'}]}))
   else if(body?.messages?.[0]?.content==='Reply only OK.')res.end(JSON.stringify({choices:[{message:{content:'OK'},finish_reason:'stop'}]}))
   else if(body?.messages?.[0]?.role==='system')res.end(JSON.stringify({choices:[{message:{content:'<think>hidden</think>select 42;'},finish_reason:'stop'}]}))
   else {res.statusCode=500;res.end('{}')}
  })
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const port=server.address().port
 const base=`http://127.0.0.1:${port}`
 await host.handle({op:'settings',url:base,model:'test-model',key:'secret',remember:false,refBudget:0})
 assert.equal(events.findLast(([kind])=>kind==='configured')[1].url,base+'/v1/chat/completions')
 await host.handle({op:'probe',token:1,action:'models',url:base,model:'',key:''})
 assert.deepEqual(events.findLast(([kind])=>kind==='probeResult')[1].models,['second-model','test-model'])
 await host.handle({op:'probe',token:2,action:'chat',url:base,model:'test-model',key:''})
 assert.match(events.findLast(([kind])=>kind==='probeResult')[1].message,/对话测试成功/)
 await host.handle({op:'generate',token:3,url:base,model:'test-model',prompt:'hello',stream:true})
 const generated=events.findLast(([kind])=>kind==='generation')[1]
 assert.equal(generated.kind,'generated')
 assert.equal(generated.value,'select 42;')
 assert.ok(requests.every(r=>r.auth==='Bearer secret'))
 await new Promise(resolve=>server.close(resolve))
 fs.rmSync(dataDir,{recursive:true,force:true})
})

test('desktop host auto-syncs data management and applies quick snippet selection',async()=>{
 const {dataDir,host}=fixture()
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'queryshelf-desktop-auto-'))
 const remote=path.join(base,'remote.git'),repo=path.join(base,'repo'),other=path.join(base,'other')
 const git=(args,cwd=base)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']})
 git(['init','--bare','--initial-branch=main',remote],base)
 fs.mkdirSync(repo,{recursive:true});git(['init','-b','main'],repo)
 git(['config','user.name','Test'],repo);git(['config','user.email','test@example.com'],repo)
 fs.writeFileSync(path.join(repo,'queryshelf.team.json'),JSON.stringify({format:'queryshelf-team',schemaVersion:1,teamName:'Auto Test'}))
 git(['add','-A'],repo);git(['commit','-m','init'],repo);git(['remote','add','origin',remote],repo);git(['push','-u','origin','main'],repo)
 host.settings.teamRepoPath=repo
 await host.handle({op:'load'})
 host.records={
  ddl1:{id:'ddl1',kind:'SQL',name:'表结构',body:'CREATE TABLE demo.t (id INT, status VARCHAR(8));',raw:'CREATE TABLE demo.t (id INT, status VARCHAR(8));',ddl:true,time:1,refs:[],tips:[]},
  lineageSql:{id:'lineageSql',kind:'SQL',name:'血缘查询',body:'select id from demo.t;',raw:'select id from demo.t;',ddl:false,time:2,refs:[],tips:[]},
  snippet1:{id:'snippet1',kind:'MD',name:'要共享的文档',body:'# 说明',raw:'# 说明',ddl:false,time:3,refs:[],tips:[]},
  snippet2:{id:'snippet2',kind:'SQL',name:'未选择的个人 SQL',body:'select 99;',raw:'select 99;',ddl:false,time:4,refs:[],tips:[]},
 }
 host.rules=[{id:'rule1',name:'示例口径',sql:'t.status = 1',aliases:['即有效'],note:'',enabled:true}]
 host.enums={version:2,books:[{id:'book1',name:'状态码',items:[{value:'1',label:'启用'}],source:''}],bindings:{'["demo.t","status"]':'book1'}}
 host.lineage={version:1,rows:{lineageSql:{upstream:['demo.t'],downstream:['demo.out']}}}
 let result=await host.teamSync(['snippet1'])
 assert.equal(result.ok,true)
 let files=git(['ls-files'],repo).trim().split('\n')
 assert.ok(files.includes('rows/ddl1.json'))
 assert.ok(files.includes('rows/lineageSql.json'),'lineage dependency is automatic')
 assert.ok(files.includes('rows/snippet1.json'),'selected snippet is shared')
 assert.ok(!files.includes('rows/snippet2.json'),'unselected snippet stays private')
 assert.ok(files.includes('standards/rule1.json'))
 assert.ok(files.includes('codebooks/book1.json'))
 assert.ok(files.includes('lineage/lineageSql.json'))
 assert.equal(fs.readdirSync(path.join(repo,'bindings')).length,1)
 const payload=host.teamPayload()
 assert.equal(payload.rows.length,3)
 assert.equal(payload.standards.length,1)
 assert.equal(payload.books.length,1)
 assert.equal(payload.lineage.lineageSql.upstream[0],'demo.t')
 // Another member updates a shared standard. Our unchanged personal copy must not overwrite it.
 git(['clone',remote,other],base)
 git(['config','user.name','Other'],other);git(['config','user.email','other@example.com'],other)
 const otherRule=path.join(other,'standards','rule1.json')
 const changedRule=JSON.parse(fs.readFileSync(otherRule,'utf8'));changedRule.name='团队更新后口径';changedRule.sql='t.status = 2'
 fs.writeFileSync(otherRule,JSON.stringify(changedRule,null,2)+'\n')
 git(['add','-A'],other);git(['commit','-m','remote rule'],other);git(['push'],other)
 result=await host.teamSync([])
 assert.equal(result.ok,true,result.message)
 assert.equal(JSON.parse(fs.readFileSync(path.join(repo,'standards','rule1.json'),'utf8')).name,'团队更新后口径')
 files=git(['ls-files'],repo).trim().split('\n')
 assert.ok(files.includes('rows/snippet1.json'),'clearing selection keeps the shared snippet')
 assert.ok(files.includes('rows/ddl1.json'))
 assert.equal(host.teamPayload().standards[0].name,'团队更新后口径')
 fs.rmSync(dataDir,{recursive:true,force:true})
 fs.rmSync(base,{recursive:true,force:true})
})

test('reviewed sync with two independent clones protects teammates, handles conflicts and rejects stale decisions',async t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'queryshelf-review-'))
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
 const remote=path.join(base,'remote.git'),repo=path.join(base,'mine'),other=path.join(base,'other')
 const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
 git(base,'init','--bare','--initial-branch=main',remote)
 git(base,'init','-b','main',repo)
 const config=cwd=>{git(cwd,'config','user.email','tester@example.com');git(cwd,'config','user.name','Test')}
 config(repo)
 const write=(cwd,name,value)=>fs.writeFileSync(path.join(cwd,name),JSON.stringify(value,null,2)+'\n')
 const row=(id,body)=>({id,kind:'SQL',name:id,body,raw:body,time:1,ddl:false,schemaVersion:1})
 write(repo,'queryshelf.team.json',{format:'queryshelf-team',schemaVersion:1,teamName:'Team'})
 git(repo,'add','queryshelf.team.json');git(repo,'commit','-m','init')
 git(repo,'remote','add','origin',remote);git(repo,'push','-u','origin','main')
 git(base,'clone',remote,other);config(other)
 const {host,events}=fixture(path.join(base,'home'))
 fs.mkdirSync(host.dataDir);host.settings.teamRepoPath=repo
 await host.handle({op:'load'})
 host.records={a:{...row('a','select 1'),tags:['private'],star:true},private:row('private','select 2')}
 host.rules=[{id:'r',name:'rule',sql:'private'}]
 const sync=async(mode,options={})=>{
  await host.handle({op:'teamSync',mode,selection:['a'],management:false,...options})
  const [kind,result]=events.at(-1)
  assert.equal(kind,'teamSyncResult',String(result))
  return result
 }
 const preview=async(options={})=>{
  const {ok,message,review}=await sync('preview',options)
  assert.ok(ok,message)
  return review
 }
 const confirm=(review,resolutions={})=>sync('confirm',{token:review.token,resolutions})
 const peer=(id,sql)=>{
  git(other,'pull','--ff-only')
  fs.mkdirSync(path.join(other,'rows'),{recursive:true})
  write(other,'rows/'+id+'.json',row(id,sql));git(other,'add','rows');git(other,'commit','-m','peer');git(other,'push')
 }
 const upstream=id=>JSON.parse(git(remote,'show','main:rows/'+id+'.json'))
 peer('colleague','select 7')
 assert.equal((await sync('pull')).ok,true)
 assert.equal(git(repo,'rev-parse','HEAD'),git(remote,'rev-parse','main'))
 const plan=await preview()
 assert.deepEqual(plan.changes.map(c=>c.path),['rows/a.json'])
 assert.equal(fs.existsSync(path.join(repo,'rows/a.json')),false)
 assert.equal((await confirm(plan)).ok,true)
 assert.deepEqual(upstream('a'),{...row('a','select 1'),createdBy:'Test'})
 assert.equal(upstream('colleague').body,'select 7')
 assert.deepEqual((await preview({selection:[],remove:['colleague']})).changes,[])
 peer('a','select 3')
 assert.equal((await preview()).changes.length,0,'old personal copy must not overwrite another member')
 host.records.a=row('a','select 4')
 const conflict=await preview()
 assert.equal(conflict.changes[0].conflict,true)
 assert.equal((await confirm(conflict)).ok,false)
 assert.equal((await confirm(conflict,{'rows/a.json':'team'})).ok,true)
 assert.equal(host.records.a.body,'select 4')
 assert.equal(upstream('a').body,'select 3')
 assert.equal((await preview()).changes.length,0)
 host.records.a=row('a','select 5')
 const stale=await preview()
 peer('a','select 6')
 assert.equal((await confirm(stale)).ok,false)
 const newer=await preview()
 assert.equal(newer.changes[0].conflict,true)
 assert.equal((await confirm(newer,{'rows/a.json':'local'})).ok,true)
 assert.equal(upstream('a').body,'select 5')
 host.records.a=row('a','select 8')
 const edited=await preview()
 host.records.a=row('a','select 9')
 assert.equal((await confirm(edited)).ok,false)
 assert.equal(upstream('a').body,'select 5')
 fs.writeFileSync(path.join(repo,'unrelated.txt'),'keep')
 assert.match((await sync('preview')).message,/未提交/)
 assert.equal(fs.readFileSync(path.join(repo,'unrelated.txt'),'utf8'),'keep')
 fs.unlinkSync(path.join(repo,'unrelated.txt'))
 git(repo,'remote','set-url','origin',path.join(base,'offline.git'))
 assert.equal((await sync('preview')).ok,false)
 git(repo,'remote','set-url','origin',remote)
 assert.equal(git(repo,'status','--porcelain'),'')
 assert.equal((await confirm(await preview())).ok,true)
 assert.equal(upstream('a').body,'select 9')
 assert.equal(upstream('colleague').body,'select 7')
 const remove={selection:[],remove:['a']}
 const review=await preview(remove)
 assert.equal(review.changes[0].action,'remove')
 assert.equal((await sync('confirm',{...remove,token:review.token})).ok,false)
 assert.equal(upstream('a').body,'select 9')
 assert.equal((await sync('confirm',{...remove,token:review.token,resolutions:{'rows/a.json':'local'}})).ok,true)
 assert.equal(fs.existsSync(path.join(repo,'rows/a.json')),false)
 assert.equal(upstream('colleague').body,'select 7')
 const failPlan=await preview()
 const originalGit=host.gitAsync.bind(host)
 host.gitAsync=async(args,...rest)=>{
  if(args[0]!=='commit')return originalGit(args,...rest)
  fs.writeFileSync(path.join(repo,'external.txt'),'created while syncing')
  return {status:1,stderr:'simulated failure'}
 }
 assert.equal((await confirm(failPlan)).ok,false)
 assert.equal(fs.existsSync(path.join(repo,'rows/a.json')),false)
 assert.equal(fs.readFileSync(path.join(repo,'external.txt'),'utf8'),'created while syncing')
 assert.equal(git(repo,'diff','--cached','--name-only'),'')
})

test('local Git team sync can roll back a pushed version and push a new commit',async t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'queryshelf-rollback-'))
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
 const remote=path.join(base,'remote.git'),repo=path.join(base,'repo')
 const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
 git(base,'init','--bare','--initial-branch=main',remote)
 git(base,'init','-b','main',repo)
 git(repo,'config','user.email','tester@example.com');git(repo,'config','user.name','Test')
 fs.writeFileSync(path.join(repo,'queryshelf.team.json'),JSON.stringify({format:'queryshelf-team',schemaVersion:1,teamName:'Rollback'},null,2)+'\n')
 git(repo,'add','queryshelf.team.json');git(repo,'commit','-m','init')
 git(repo,'remote','add','origin',remote);git(repo,'push','-u','origin','main')
 const {host}=fixture(path.join(base,'home'))
 host.settings.teamRepoPath=repo
 await host.handle({op:'load'})
 const repoPath=host.teamRepoURL()
 host.records={a:{id:'a',kind:'SQL',name:'A',body:'select 1',raw:'select 1',ddl:false,time:1}}
 let preview=await host.teamSync(['a'],{mode:'preview',management:false,repo:repoPath,remote})
 assert.equal(preview.ok,true,preview.message)
 let done=await host.teamSync(['a'],{mode:'confirm',management:false,repo:repoPath,remote,token:preview.review.token})
 assert.equal(done.ok,true,done.message)
 const first=git(repo,'rev-parse','HEAD')
 host.records.a.body='select 2'
 host.records.b={id:'b',kind:'MD',name:'B',body:'# B',raw:'# B',ddl:false,time:2}
 preview=await host.teamSync(['a','b'],{mode:'preview',management:false,repo:repoPath,remote})
 assert.equal(preview.ok,true,preview.message)
 done=await host.teamSync(['a','b'],{mode:'confirm',management:false,repo:repoPath,remote,token:preview.review.token})
 assert.equal(done.ok,true,done.message)
 const second=git(repo,'rev-parse','HEAD')
 assert.notEqual(first,second)
 assert.equal(host.teamPayload().state.history[0].sha,second)
 assert.ok(host.teamPayload().state.history.some(h=>h.sha===first))
 const rolled=await host.teamSync([],{mode:'rollback',target:first,head:git(repo,'rev-parse','--short','HEAD'),repo:repoPath,remote})
 assert.equal(rolled.ok,true,rolled.message)
 assert.equal(JSON.parse(git(repo,'show','HEAD:rows/a.json')).body,'select 1')
 assert.equal(fs.existsSync(path.join(repo,'rows','b.json')),false)
 assert.equal(git(remote,'rev-parse','refs/heads/main'),git(repo,'rev-parse','HEAD'))
 assert.match(git(repo,'log','-1','--format=%s'),/Rollback team content/)
})

test('two colleagues can create and join via a shared folder without uploading their library',async t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'queryshelf-lan-'))
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
 const folder=path.join(base,'共享 团队')
 fs.mkdirSync(folder)
 const remote=path.join(folder,'QueryShelf-Team.git')
 async function connect(mode,author,dir){
  const {host,events}=fixture(path.join(base,author))
  await host.handle({op:'load'})
  host.records.mine={id:'mine',kind:'SQL',name:'示例',body:'select 1',time:1,ddl:false}
  host.dialog.showOpenDialog=async()=>({filePaths:[dir]})
  await host.handle({op:'teamConnect',mode,author,name:'内网团队'})
  const [kind,data]=events.at(-1)
  assert.equal(kind,'teamLoaded',String(data))
  assert.equal(data.manifest.teamName,'内网团队')
  assert.equal(data.state.upstream,'origin/main')
  assert.equal(data.rows.length,0)
  return {host,events}
 }
 const a=await connect('create','甲',folder)
 const b=await connect('join','乙',remote)
 assert.notEqual(a.host.teamRepoURL(),b.host.teamRepoURL())
 assert.equal((await a.host.teamSync(['mine'])).ok,true)
 assert.equal((await b.host.teamSync([],{mode:'pull'})).ok,true)
 assert.equal(b.host.teamPayload().rows[0].body,'select 1')
 assert.equal(b.host.teamPayload().state.history[0].author,'甲')
 await a.host.handle({op:'teamConnect',mode:'create',name:'二次创建',author:'甲'})
 assert.equal(a.events.at(-1)[0],'teamError')
 assert.equal(a.host.teamPayload().manifest.teamName,'内网团队')
})

test('Windows filenames, failed writes and a rejected recycle request preserve the original document',async t=>{
 const {dataDir,host,events}=fixture()
 t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}))
 await host.handle({op:'load'})
 await host.handle({op:'save',row:{kind:'SQL',name:'NUL.report',body:'select 1;'}})
 const row=events.findLast(([kind])=>kind==='saved')[1]
 assert.ok(row.file.startsWith('_NUL.report-'))
 const file=host.filePath(row),id=row.id
 for(const name of ['CON.sql','lpt2.sql','bad:file.sql','..\\outside.sql']){
  await host.handle({op:'edit',id,row:{...row,file:name}})
  assert.equal(events.at(-1)[0],'editError')
 }
 const commit=host.commitRecords
 host.commitRecords=()=>{throw Error('index write failed')}
 await host.handle({op:'edit',id,row:{...row,body:'select 2;'}})
 assert.equal(events.at(-1)[0],'editError')
 assert.equal(fs.readFileSync(file,'utf8'),row.body)
 await host.handle({op:'delete',id})
 assert.ok(!host.trash[id]&&fs.existsSync(file))
 host.commitRecords=commit
 await host.handle({op:'delete',id})
 const reopened=fixture(dataDir).host
 await reopened.handle({op:'load'})
 assert.equal(reopened.trash[id].body,row.body)
 reopened.shell.trashItem=async()=>{throw Error('not recycled')}
 await reopened.handle({op:'purgeTrash',id})
 await reopened.handle({op:'restoreTrash',id})
 assert.equal(fs.readFileSync(file,'utf8'),row.body)
})

test('remembering a model key is scoped to one endpoint; changing or disabling it clears stored data',async t=>{
 const {dataDir,host}=fixture()
 t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}))
 const settings={op:'settings',url:'https://one.example/v1',model:'test',key:'dummy',remember:true}
 host.encryption={isEncryptionAvailable:()=>true,encryptString:()=> 'encrypted-test-value',decryptString:()=> 'dummy'}
 await host.handle(settings)
 const url=host.publicSettings().url
 assert.ok(!fs.readFileSync(host.settingsPath,'utf8').includes('dummy'))
 host.sessionKey=''
 assert.equal(host.keyFor(url,''),'dummy')
 assert.equal(host.keyFor('https://two.example/v1/chat/completions',''),'')
 await host.handle({...settings,remember:false,key:''})
 assert.ok(!host.settings.apiKeyEnc)
 assert.equal(host.keyFor(url,''),'dummy')
 await host.handle(settings)
 await host.handle({...settings,url:'https://two.example/v1',key:''})
 assert.ok(!host.settings.apiKeyEnc&&!host.publicSettings().remember)
 assert.equal(host.keyFor(host.publicSettings().url,''),'')
})

test('Windows model host handles a local keyless stream and rejects unfinished SQL',async t=>{
 const {dataDir,events,host}=fixture()
 t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}))
 const requests=[]
 const server=http.createServer(async(req,res)=>{
  let data=''
  for await(const part of req)data+=part
  requests.push({auth:req.headers.authorization,body:JSON.parse(data)})
  res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'})
  for(const content of ['select ',"'中文' as title;"]){
   const line=Buffer.from('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\r\n\r\n')
   res.write(line.subarray(0,20));res.write(line.subarray(20))
  }
  res.end(requests.length===1?'data: [DONE]\n\n':'')
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>new Promise(resolve=>server.close(resolve)))
 await host.handle({op:'settings',url:`http://127.0.0.1:${server.address().port}`,model:'local'})
 const generate={op:'generate',...host.publicSettings(),stream:true,prompt:'test',token:1}
 await host.handle(generate)
 assert.equal(requests[0].auth,undefined)
 assert.equal(requests[0].body.stream,true)
 assert.ok(events.some(([k,d])=>k==='generation'&&d.kind==='preview'))
 assert.deepEqual(events.at(-1),['generation',{token:1,kind:'generated',value:"select '中文' as title;"}])
 await host.handle({...generate,token:2})
 assert.equal(events.at(-1)[1].kind,'aiError')
 assert.equal(events.at(-1)[1].token,2)
})

test('GitHub sync requires a verified private target and protects direct edits across clones',async t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'queryshelf-github-'))
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
 const {host}=fixture(path.join(base,'home'))
 await host.handle({op:'load'})
 host.dialog.showOpenDialog=async()=>({filePaths:[base]})
 await host.teamConnect({mode:'create',name:'Test',author:'Alice'})
 const bare=path.join(base,'QueryShelf-Team.git'),other=path.join(base,'other')
 const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
 const original=host.teamRepoURL(),remote='git@github.com:example/knowledge.git'
 // Keep actual clone, fetch, commit and push local. Only substitute GitHub's identity and API.
 const transport=host.gitAsync.bind(host)
 let visibility='public',push=true,pushes=0,clones=0,dryRuns=0,offline=false
 host.githubMetadata=async name=>({status:0,stdout:[name,visibility,push,false,'main'].join('\t')})
 host.gitAsync=async(args,cwd)=>{
  if(args[0]==='remote'&&args[1]==='get-url')return {status:0,stdout:remote}
  if(args[0]==='clone'){
   assert.equal(args.at(-2),remote)
   clones++
   return transport([...args.slice(0,-2),bare,'.'],cwd)
  }
  if(args[0]==='push'){
   if(args.includes('--dry-run'))dryRuns++
   else if(offline)return {status:1,stderr:'disconnected'}
   else pushes++
  }
  return transport(args,cwd)
 }
 const connection={mode:'github',author:'Bob',url:'https://github.com/example/knowledge'}
 await assert.rejects(host.teamConnect({...connection,url:'https://secret@github.com/example/knowledge'}),/仓库地址/)
 await assert.rejects(host.teamConnect(connection),/私有状态/)
 assert.equal(host.teamRepoURL(),original)
 assert.equal(clones,0)
 visibility='private'
 await host.teamConnect(connection)
 const repo=host.teamRepoURL(),head=()=>git(repo,'rev-parse','--short','HEAD')
 assert.notEqual(repo,original)
 assert.equal(clones,1)
 const check=await host.teamSync([],{mode:'verify',repo,remote})
 assert.equal(check.ok,true,check.message)
 assert.equal(check.github.writable,true)
 assert.equal(dryRuns,1)
 assert.equal(pushes,0)
 const file='standards/t.json',standard={id:'t',name:'Test',sql:'a=1'}
 const edit={repo,remote,head:head(),files:{[file]:standard}}
 push=false
 assert.match((await host.teamWrite(edit)).message,/没有写权限/)
 assert.equal(head(),edit.head)
 push=true
 const result=await host.teamWrite(edit)
 assert.equal(result.ok,true,result.message)
 assert.deepEqual(JSON.parse(git(bare,'show','main:'+file)),standard)
 assert.match((await host.teamWrite(edit)).message,/已变化/)
 edit.head=head()
 assert.equal((await host.teamWrite(edit)).changed,0)
 git(base,'clone',bare,other)
 const peerUpdate=text=>{
  fs.writeFileSync(path.join(other,file),text)
  git(other,'-c','user.name=Peer','-c','user.email=peer@example.com','commit','-am','peer')
  git(other,'push')
 }
 peerUpdate('{broken')
 const broken=await host.teamSync([],{mode:'pull'})
 assert.match(broken.message,/无法解析团队文件/)
 assert.equal(head(),edit.head)
 assert.equal(git(repo,'status','--porcelain'),'')
 peerUpdate(JSON.stringify({...standard,sql:'a=2'}))
 edit.files[file]=null
 assert.deepEqual((await host.teamWrite(edit)).conflict,[file])
 assert.equal(head(),edit.head)
 assert.equal((await host.teamSync([],{mode:'pull'})).ok,true)
 edit.head=head()
 visibility='public'
 assert.match((await host.teamWrite(edit)).message,/私有状态/)
 assert.equal(pushes,1)
 visibility='private'
 assert.equal((await host.teamWrite(edit)).ok,true)
 assert.equal(pushes,2)
 assert.equal(git(bare,'ls-tree','--name-only','main','--',file),'')
 // A failed push keeps the commit local. Retrying must not duplicate it or
 // include unreviewed changes from the personal library.
 offline=true
 edit.head=head()
 edit.files[file]=standard
 const interrupted=await host.teamWrite(edit)
 assert.equal(interrupted.ok,false)
 assert.equal(interrupted.committed,true)
 const saved=head()
 assert.notEqual(saved,edit.head)
 offline=false
 const review=await host.teamSync([],{mode:'preview',repo,remote,management:false})
 assert.equal(review.review.outgoing.length,1)
 assert.equal(review.review.changes.length,0)
 const retry=await host.teamSync([],{mode:'confirm',repo,remote,management:false,token:review.review.token})
 assert.equal(retry.ok,true,retry.message)
 assert.equal(git(bare,'rev-parse','--short','main'),saved)
 assert.equal(pushes,3)
})
