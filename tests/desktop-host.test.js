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
