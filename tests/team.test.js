import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {normalizeTeamPayload,combineRows,combineRules,combineBooks,combineLineage,creatorLabel} from '../src/teamCore.js'
import {createTeam} from '../src/team.js'

test('team payload normalizes DDL rows and keeps team identity',()=>{
 const p=normalizeTeamPayload({configured:true,rows:[
  {id:'demo-ddl',kind:'SQL',name:'示例表',body:'CREATE TABLE x (id INT);',raw:'CREATE TABLE x (id INT);',ddl:true,time:10},
  {id:'bad id',kind:'SQL',name:'bad',body:'x'},
  {id:'no-body',kind:'SQL',name:'bad'}
 ],standards:[{id:'rule-1',name:'示例口径',sql:'x.id > 0',aliases:['正数'],enabled:true}],books:[{id:'book-1',name:'状态',items:[{value:'1',label:'是'}]}],bindings:{'["demo.table","status"]':'book-1','bad':'missing'},lineage:{'demo-ddl':{upstream:['x'],downstream:[]}},state:{}})
 assert.equal(p.rows.length,1)
 assert.equal(p.rows[0].team,true)
 assert.equal(p.rows[0].raw,'CREATE TABLE x (id INT);')
 assert.equal(p.standards[0].team,true)
 assert.equal(p.books[0].team,true)
 assert.equal(Object.keys(p.bindings).length,1)
 assert.deepEqual(p.lineage['demo-ddl'].upstream,['x'])
})

test('team data overrides duplicate shared IDs without dropping personal rows',()=>{
 const personal=[{id:'same',name:'个人旧版本',time:1,team:false},{id:'mine',name:'个人资料',time:2}]
 const team=[{id:'same',name:'团队新版本',time:3,team:true},{id:'shared',name:'团队资料',time:4,team:true}]
 const rows=combineRows(personal,team)
 assert.equal(rows.find(r=>r.id==='same').name,'团队新版本')
 assert.ok(rows.some(r=>r.id==='mine'))
 assert.equal(rows.length,3)
 assert.deepEqual(combineRules([{id:'a',name:'个人'},{id:'b',name:'旧'}],[{id:'b',name:'团队'}]).map(r=>r.name),['团队','个人'])
 const db=combineBooks({version:2,books:[{id:'old',name:'个人'},{id:'shared',name:'个人旧'}],bindings:{k:'old'}}, [{id:'shared',name:'团队码表',items:[]}], {k:'shared'})
 assert.equal(db.books.find(b=>b.id==='shared').name,'团队码表')
 assert.equal(db.bindings.k,'shared')
 assert.deepEqual(combineLineage({a:{upstream:['x']},b:{upstream:['old']}},{b:{upstream:['new']}}).b.upstream,['new'])
})

test('team content CLI exports only data-management items by default',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'queryshelf-team-test-'))
 const lib=path.join(tmp,'Library'),repo=path.join(tmp,'team')
 fs.mkdirSync(lib,{recursive:true})
 fs.writeFileSync(path.join(lib,'.library.json'),JSON.stringify({
  ddl:{id:'ddl-1',kind:'SQL',name:'DDL',body:'CREATE TABLE demo.t (id INT);',raw:'CREATE TABLE demo.t (id INT);',ddl:true,star:true,tags:['my-tag'],time:1},
  q:{id:'q-1',kind:'SQL',name:'Personal query',body:'SELECT 1;',raw:'SELECT 1;',time:2}
 }))
 fs.writeFileSync(path.join(lib,'.standards.json'),JSON.stringify([{id:'r1',name:'规则',aliases:[],sql:'t.id > 0',note:'',enabled:true}]))
 fs.writeFileSync(path.join(lib,'.field-enums.json'),JSON.stringify({version:2,books:[{id:'b1',name:'码表',items:[{value:'1',label:'启用'}],source:''}],bindings:{'["demo.t","status"]':'b1'}}))
 fs.writeFileSync(path.join(lib,'.lineage.json'),JSON.stringify({version:1,rows:{'q-1':{upstream:['demo.t'],downstream:[]}}}))
 const cli=path.resolve('scripts/team-content.mjs')
 const run=(...args)=>{const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r}
 run('init','--dir',repo,'--name','测试团队','--no-git')
 run('export','--dir',repo,'--library',lib)
 assert.ok(fs.existsSync(path.join(repo,'rows','ddl-1.json')))
 assert.ok(!fs.existsSync(path.join(repo,'rows','q-1.json')))
 const ddl=JSON.parse(fs.readFileSync(path.join(repo,'rows','ddl-1.json'),'utf8'))
 assert.equal(ddl.star,undefined)
 assert.equal(ddl.tags,undefined)
 assert.equal(ddl.raw,'CREATE TABLE demo.t (id INT);')
 assert.ok(fs.existsSync(path.join(repo,'standards','r1.json')))
 assert.ok(fs.existsSync(path.join(repo,'codebooks','b1.json')))
 assert.equal(fs.readdirSync(path.join(repo,'bindings')).length,1)
 assert.equal(fs.readdirSync(path.join(repo,'lineage')).length,0)
 run('validate','--dir',repo)
 run('export','--dir',repo,'--library',lib,'--all','--include-referenced')
 assert.ok(fs.existsSync(path.join(repo,'rows','q-1.json')))
 assert.ok(fs.existsSync(path.join(repo,'lineage','q-1.json')))
 run('validate','--dir',repo)
 fs.rmSync(tmp,{recursive:true,force:true})
})

test('public example team repository is valid',()=>{
 const r=spawnSync(process.execPath,[path.resolve('scripts/team-content.mjs'),'validate','--dir',path.resolve('examples/team-content')],{encoding:'utf8'})
 assert.equal(r.status,0,r.stderr)
 assert.match(r.stdout,/rows 2/)
})

test('team sync page renders loaded content and reports conflicts without clearing local data',()=>{
 const sent=[],toasts=[];let changed=0
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const team=createTeam({$:()=>null,send:(...args)=>sent.push(args),esc,toast:msg=>toasts.push(msg),icon:n=>`<i data-lucide="${n}"></i>`,onChange:()=>changed++})
 assert.match(team.page(),/选择本地克隆目录/)
 team.receive('teamLoaded',{configured:true,path:'/tmp/team',manifest:{teamName:'示例团队'},state:{branch:'main',upstream:'origin/main',ahead:1,behind:0},rows:[{id:'r1',kind:'SQL',name:'<unsafe>',body:'SELECT 1;',ddl:true,time:1}],standards:[],books:[],bindings:{},lineage:{},problems:[]})
 team.click({dataset:{team:'tab',key:'browse'}})
 assert.ok(!team.page().includes('&lt;unsafe&gt;'))
 team.click({dataset:{team:'include-ddl'}})
 const html=team.page()
 assert.match(html,/示例团队/)
 assert.match(html,/&lt;unsafe&gt;/)
 assert.ok(!html.includes('<unsafe>'))
 assert.match(html,/待上传 1/)
 assert.equal(team.count(),1)
 team.click({dataset:{team:'sync'}})
 assert.equal(sent.at(-1)[0],'teamSync')
 team.receive('teamSyncResult',{ok:false,message:'检测到冲突',conflict:['rows/r1.json']})
 assert.match(team.page(),/同步冲突/)
 assert.equal(team.rows().length,1)
 assert.ok(changed>0)
})

test('team sync page offers quick snippet selection and sends the selection with sync',()=>{
 const sent=[];let changed=0
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const localRows=[
  {id:'sql1',kind:'SQL',name:'已共享 SQL',body:'select 1;',raw:'select 1;',time:3,ddl:false},
  {id:'doc1',kind:'MD',name:'待共享文档',body:'# 文档',raw:'# 文档',time:2,ddl:false},
  {id:'ddl1',kind:'SQL',name:'自动数据字典 DDL',body:'CREATE TABLE t (id INT);',raw:'CREATE TABLE t (id INT);',ddl:true,time:1},
 ]
 const team=createTeam({$:()=>null,send:(...args)=>sent.push(args),esc,toast:()=>{},icon:n=>`<i data-lucide="${n}"></i>`,localRows:()=>localRows,personalLineage:()=>({}),onChange:()=>changed++})
 team.receive('teamLoaded',{configured:true,path:'/tmp/team',manifest:{teamName:'测试团队'},state:{},rows:[
  {id:'sql1',kind:'SQL',name:'已共享 SQL',body:'select 1;',time:3,ddl:false},
  {id:'ddl1',kind:'SQL',name:'自动数据字典 DDL',body:'CREATE TABLE t (id INT);',time:1,ddl:true},
 ],standards:[],books:[],bindings:{},lineage:{},problems:[]})
 let html=team.page('')
 assert.match(html,/已选 1 \/ 可选 2/)
 assert.match(html,/共享片段和文件/)
 assert.match(html,/class="teamOption" role="checkbox" aria-checked="true" data-team="management"/)
 assert.match(html,/同步数据管理/)
 assert.match(html,/data-teampick="sql1" role="checkbox" aria-checked="true"/)
 assert.match(html,/data-teampick="doc1" role="checkbox" aria-checked="false"/)
 assert.ok(!html.includes('data-teampick="ddl1"'))
 team.click({dataset:{teampick:'doc1'}})
 assert.match(team.page(''),/已选 2 \/ 可选 2/)
 team.click({dataset:{team:'pick-none'}})
 assert.match(team.page(''),/已选 0 \/ 可选 2/)
 team.page('待共享')
 team.click({dataset:{team:'pick-visible'}})
 assert.match(team.page(''),/已选 1 \/ 可选 2/)
 team.click({dataset:{team:'sync'}})
 const action=sent.at(-1)
 assert.equal(action[0],'teamSync')
 assert.deepEqual(action[1].selection,['doc1'])
 assert.deepEqual(action[1].remove,[])
 assert.ok(changed>0)
})

test('team sync page filters snippets by kind and status with quick selection actions',()=>{
 const sent=[]
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const localRows=[
  {id:'sql1',kind:'SQL',name:'已共享查询',body:'select 1;',raw:'select 1;',time:4,ddl:false},
  {id:'sql2',kind:'SQL',name:'本机改过的查询',body:'select 2;',raw:'select 2;',time:3,ddl:false},
  {id:'doc1',kind:'MD',name:'待共享说明',body:'# 新文档',raw:'# 新文档',time:2,ddl:false},
  {id:'ddl1',kind:'SQL',name:'自动 DDL',body:'CREATE TABLE t (id INT);',raw:'CREATE TABLE t (id INT);',ddl:true,time:1},
 ]
 const team=createTeam({$:()=>null,send:(...args)=>sent.push(args),esc,toast:()=>{},icon:n=>`<i data-lucide="${n}"></i>`,localRows:()=>localRows,personalLineage:()=>({}),onChange:()=>{}})
 team.receive('teamLoaded',{configured:true,path:'/tmp/team',manifest:{teamName:'筛选测试'},state:{},rows:[
  {id:'sql1',kind:'SQL',name:'已共享查询',body:'select 1;',time:4,ddl:false},
  {id:'sql2',kind:'SQL',name:'本机改过的查询',body:'select 0;',time:1,ddl:false},
  {id:'remote1',kind:'SQL',name:'其他成员的查询',body:'select 3;',time:3,ddl:false},
  {id:'ddl1',kind:'SQL',name:'自动 DDL',body:'CREATE TABLE t (id INT);',time:1,ddl:true},
 ],standards:[],books:[],bindings:{},lineage:{},problems:[]})
 let html=team.page('')
 assert.match(html,/已选 2 \/ 可选 3/)
 assert.match(html,/data-team-filter="kind"/)
 assert.match(html,/<option value="SQL"[^>]*>SQL · 3<\/option>/)
 assert.match(html,/data-team-filter="status"/)
 assert.match(html,/<option value="changed"[^>]*>版本不同 · 1<\/option>/)
 assert.match(html,/版本不同/)
 assert.match(html,/仅团队/)
 team.filterBy('kind','SQL')
 html=team.page('')
 assert.match(html,/value="SQL" selected/)
 assert.match(html,/data-teampick="sql1"/)
 assert.match(html,/data-teampick="sql2"/)
 assert.doesNotMatch(html,/data-teampick="remote1"/)
 assert.match(html,/data-teamrow="remote1"/)
 assert.ok(!html.includes('data-teampick="doc1"'))
 team.click({dataset:{team:'pick-unvisible'}})
 assert.match(team.page(''),/已选 0 \/ 可选 3/)
 team.click({dataset:{team:'pick-pending'}})
 assert.match(team.page(''),/已选 1 \/ 可选 3/)
 team.filterBy('kind','')
 team.filterBy('status','changed')
 html=team.page('')
 assert.match(html,/data-teampick="sql2"/)
 assert.ok(!html.includes('data-teampick="sql1"'))
 team.click({dataset:{team:'pick-visible'}})
 assert.match(team.page(''),/已选 2 \/ 可选 3/)
 team.click({dataset:{team:'sync'}})
 assert.deepEqual(sent.at(-1)[1].selection.slice().sort(),['doc1','sql2'])
 assert.deepEqual(sent.at(-1)[1].remove,[])
 assert.equal(sent.at(-1)[1].mode,'preview')
})

test('team review lists changes and holds confirmation until conflicts are resolved',()=>{
 const sent=[]
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const team=createTeam({$:()=>null,send:(...args)=>sent.push(args),esc,toast:()=>{},icon:n=>`<i data-lucide="${n}"></i>`,localRows:()=>[],personalLineage:()=>({}),onChange:()=>{}})
 const loaded={configured:true,path:'/tmp/team',manifest:{teamName:'核对测试'},state:{branch:'main',upstream:'origin/main'},rows:[{id:'r1',kind:'SQL',name:'片段',body:'select 1;',raw:'select 1;',time:1,ddl:false}],standards:[],books:[],bindings:{},lineage:{},problems:[]}
 team.receive('teamLoaded',loaded)
 team.click({dataset:{team:'sync'}})
 assert.equal(sent.at(-1)[0],'teamSync')
 const teamRow=loaded.rows[0]
 team.receive('teamSyncResult',{mode:'preview',ok:true,payload:loaded,review:{token:'tok',changes:[
  {path:'rows/r1.json',name:'片段',team:teamRow,local:{...teamRow,body:'select 2;'},action:'update',conflict:true},
  {path:'standards/s1.json',name:'口径',local:{sql:'a = 1'},action:'add',automatic:true}
 ],outgoing:[],pending:[],downloaded:1}})
 let html=team.page('')
 assert.match(html,/class="review"/)
 assert.match(html,/发布前核对/)
 assert.match(html,/已拉取 1 个文件/)
 assert.match(html,/data-team="confirm" disabled/)
 assert.match(html,/data-team="resolve" data-index="0" data-key="team"/)
 team.click({dataset:{team:'resolve',index:'0',key:'team'}})
 html=team.page('')
 assert.match(html,/data-team="resolve" data-index="0" data-key="team" aria-pressed="true"/)
 assert.doesNotMatch(html,/data-team="confirm" disabled/)
 team.click({dataset:{team:'confirm'}})
 assert.equal(sent.at(-1)[1].mode,'confirm')
 assert.equal(sent.at(-1)[1].token,'tok')
 assert.deepEqual(sent.at(-1)[1].resolutions,{'rows/r1.json':'team'})
})

test('team sync page uses the compact library list layout and folds repository details by default',()=>{
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const team=createTeam({$:()=>null,send:()=>{},esc,toast:()=>{},icon:n=>`<i data-lucide="${n}"></i>`,localRows:()=>[],personalLineage:()=>({}),onChange:()=>{}})
 const empty=team.page()
 assert.match(empty,/class="explore teamPage"/)
 assert.match(empty,/class="empty teamStart"/)
 assert.match(empty,/class="teamModes"/)
 assert.match(empty,/局域网共享盘/)
 assert.match(empty,/GitHub \/ 远程 Git 仓库/)
 assert.match(empty,/data-team="connect"/)
 assert.match(empty,/data-team="choose"/)
 assert.match(empty,/选择本地克隆目录/)
 assert.match(empty,/选择包含 queryshelf\.team\.json 的本地 Git 克隆目录/)
 assert.doesNotMatch(empty,/teamEmptyCard|teamHelp|teamTip|teamAutoBar|teamStats|teamStatusBar|teamPanel/)
 assert.ok(!empty.includes('<ol>'))
 team.receive('teamLoaded',{configured:true,path:'/tmp/team',manifest:{teamName:'示例团队'},state:{branch:'main',upstream:'origin/main',remote:'https://github.com/iihao/QueryShelf-content.git'},rows:[],standards:[],books:[],bindings:{},lineage:{},problems:[]})
 let html=team.page('')
 assert.match(html,/class="teamHead"/)
 assert.match(html,/class="teamActions"/)
 assert.match(html,/class="teamViews"/)
 assert.match(html,/class="typeBar teamTabs"/)
 assert.match(html,/class="tableFilters teamFilters"/)
 assert.match(html,/class="teamPickList"/)
 assert.match(html,/class="teamListHead"/)
 assert.match(html,/最近修改/)
 assert.match(html,/id="teamRepoDetails" hidden/)
 assert.match(html,/aria-expanded="false"/)
 assert.match(html,/只拉取/)
 assert.match(html,/预览同步/)
 assert.doesNotMatch(html,/teamAutoBar|teamStats|teamStatusBar|teamPanel|teamHelp|teamTip/)
 team.click({dataset:{team:'details'}})
 html=team.page('')
 assert.ok(!html.includes('id="teamRepoDetails" hidden'))
 assert.match(html,/aria-expanded="true"/)
 assert.match(html,/\/tmp\/team/)
 assert.match(html,/main → origin\/main/)
 assert.match(html,/GitHub 远程仓库/)
 assert.match(html,/https:\/\/github\.com\/iihao\/QueryShelf-content\.git/)
 assert.match(html,/打开目录/)
 assert.match(html,/重新读取/)
 team.click({dataset:{team:'details'}})
 assert.match(team.page(''),/id="teamRepoDetails" hidden/)
})

test('team repository details distinguish local shared drive from remote Git origins',()=>{
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const team=createTeam({$:()=>null,send:()=>{},esc,toast:()=>{},icon:n=>`<i data-lucide="${n}"></i>`,localRows:()=>[],personalLineage:()=>({}),onChange:()=>{}})
 const base={configured:true,path:'/tmp/team',manifest:{teamName:'来源测试'},rows:[],standards:[],books:[],bindings:{},lineage:{},problems:[]}
 team.receive('teamLoaded',{...base,state:{branch:'main',upstream:'origin/main',remote:'/Volumes/share/QueryShelf-Team.git'}})
 team.click({dataset:{team:'details'}})
 let html=team.page('')
 assert.match(html,/局域网共享盘/)
 assert.match(html,/\/Volumes\/share\/QueryShelf-Team\.git/)
 team.receive('teamLoaded',{...base,state:{branch:'main',upstream:'origin/main',remote:'git@github.com:iihao/QueryShelf-content.git'}})
 html=team.page('')
 assert.match(html,/GitHub 远程仓库/)
 assert.match(html,/git@github\.com:iihao\/QueryShelf-content\.git/)
 team.receive('teamLoaded',{...base,state:{branch:'main',upstream:'origin/main',remote:'ssh://git@git.example.com/team/content.git'}})
 html=team.page('')
 assert.match(html,/远程 Git 仓库/)
})

test('GitHub verification targets the displayed clone and the review disables read-only uploads',()=>{
 const sent=[]
 const team=createTeam({$:()=>null,send:(op,data)=>sent.push({op,...data}),esc:String,toast:()=>{},icon:()=>''})
 const remote='git@github.com:example/knowledge.git',repo='/tmp/team'
 const payload={configured:true,path:repo,manifest:{teamName:'Test'},state:{branch:'main',upstream:'origin/main',remote}}
 team.receive('teamLoaded',payload)
 team.click({dataset:{team:'details'}})
 assert.match(team.page(),/data-team="verify"/)
 team.click({dataset:{team:'verify'}})
 assert.deepEqual(sent.at(-1),{op:'teamSync',mode:'verify',remote,repo})
 team.receive('teamSyncResult',{mode:'verify',ok:true,payload})
 team.click({dataset:{team:'sync'}})
 team.receive('teamSyncResult',{mode:'preview',ok:true,payload,review:{
  github:{name:'example/knowledge',writable:false},outgoing:['local commit'],pending:['A rows/a.json'],changes:[],downloaded:0
 }})
 assert.match(team.page(),/GitHub 私有仓库 · example\/knowledge · 账号只读/)
 assert.match(team.page(),/data-team="confirm" disabled/)
})

test('direct team edits require confirmation and release the editor on host errors',async()=>{
 const elements={'#teamWriteDialog':{showModal(){this.open=true},close(){this.open=false}}}
 const sent=[]
 const team=createTeam({$:key=>elements[key]??={},send:(op,data)=>sent.push({op,...data}),esc:String,toast:()=>{},icon:()=>''})
 const remote='git@github.com:example/knowledge.git'
 team.receive('teamLoaded',{configured:true,path:'/tmp/team',manifest:{teamName:'Test'},state:{remote,lastCommit:'abc1234',branch:'main'}})
 const files={'standards/a.json':{id:'a',name:'标准',sql:'x=1'}}
 const cancelled=team.write(files)
 assert.equal(sent.length,0)
 elements['#teamWriteCancel'].onclick()
 assert.equal((await cancelled).ok,false)
 const pending=team.write(files)
 elements['#teamWriteConfirm'].onclick()
 assert.equal(sent.length,1)
 assert.equal(sent[0].op,'teamWrite')
 assert.equal(sent[0].head,'abc1234')
 assert.equal(sent[0].remote,remote)
 team.receive('teamError','权限不足')
 assert.deepEqual(await pending,{ok:false,message:'权限不足'})
 assert.ok(team.canClose())
})

test('team rows can be copied into personal snippets from the preview dialog',()=>{
 const elements=new Map()
 const $=selector=>{
  if(!elements.has(selector))elements.set(selector,{textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,dataset:{},classList:{add(){},remove(){}},showModal(){this.open=true},close(){this.open=false}})
  return elements.get(selector)
 }
 const sent=[]
 const payload={configured:true,path:'/tmp/team',manifest:{teamName:'Adopt Test'},state:{},rows:[{id:'team-1',kind:'MD',name:'团队说明',body:'# 团队说明',time:1,createdBy:'alice'}],standards:[],books:[],bindings:{},lineage:{},problems:[]}
 let local=[]
 const team=createTeam({$,send:(op,data)=>sent.push([op,data]),esc:String,toast:()=>{},icon:()=>'',localRows:()=>local,personalLineage:()=>({})})
 team.receive('teamLoaded',payload)
 team.click({dataset:{teamrow:'team-1'}})
 const adopt=elements.get('#teamRowAdopt')
 assert.equal(adopt.hidden,false)
 assert.equal(elements.get('#teamRowDialog').open,true)
 adopt.onclick()
 assert.equal(elements.get('#teamRowDialog').open,false)
 assert.deepEqual(sent.at(-1),['save',{row:{kind:'MD',name:'团队说明',body:'# 团队说明',raw:'# 团队说明',ddl:false,refs:[],tips:[],teamSourceId:'team-1',createdBy:'alice'}}])
 assert.match(team.page(''),/@alice/)
 local=[{id:'team-1'}]
 team.click({dataset:{teamrow:'team-1'}})
 assert.equal(adopt.hidden,true)
})

test('team activity history marks the current commit and sends rollback after confirmation',()=>{
 const elements=new Map()
 const makeElement=()=>({textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,value:'',selectedIndex:0,dataset:{},
  classList:{add(){},remove(){}},showModal(){this.open=true},close(){this.open=false},addEventListener(){},querySelectorAll(){return[]},querySelector(){return makeElement()},replaceChildren(){}})
 const $=selector=>{if(!elements.has(selector))elements.set(selector,makeElement());return elements.get(selector)}
 const sent=[]
 const now=Date.now()
 const payload={configured:true,path:'/tmp/team',manifest:{teamName:'Rollback Test'},state:{branch:'main',upstream:'origin/main',remote:'https://github.com/example/team',
  lastCommit:'bbbbbbb',revision:'b'.repeat(40),history:[
   {id:'bbbbbbb',sha:'b'.repeat(40),at:now,author:'甲',title:'second change'},
   {id:'aaaaaaa',sha:'a'.repeat(40),at:now-1000,author:'乙',title:'first change'}
  ]},rows:[],standards:[],books:[],bindings:{},lineage:{},problems:[]}
 const team=createTeam({$,send:(op,data)=>sent.push({op,...data}),esc:String,toast:()=>{},icon:()=>''})
 team.bind()
 team.receive('teamLoaded',payload)
 team.click({dataset:{team:'tab',key:'history'}})
 const html=team.page('')
 assert.match(html,/data-target="a{40}"/)
 assert.match(html,/teamEventCurrent/)
 assert.ok(!html.includes('data-target="'+'b'.repeat(40)+'"'))
 team.click({dataset:{team:'rollback',target:'a'.repeat(40)}})
 assert.match(elements.get('#teamRollbackText').textContent,/first change/)
 assert.equal(elements.get('#teamRollbackDialog').open,true)
 elements.get('#teamRollbackConfirm').onclick()
 assert.deepEqual(sent.at(-1),{op:'teamSync',mode:'rollback',target:'a'.repeat(40),head:'b'.repeat(40),remote:'https://github.com/example/team',repo:'/tmp/team'})
 assert.equal(elements.get('#teamRollbackDialog').open,false)
})

test('team library can select multiple shared rows and import them in one batch',()=>{
 const elements=new Map()
 const $=selector=>{if(!elements.has(selector))elements.set(selector,{textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,dataset:{},classList:{add(){},remove(){}},showModal(){this.open=true},close(){this.open=false}});return elements.get(selector)}
 const sent=[]
 const payload={configured:true,path:'/tmp/team',manifest:{teamName:'Batch'},state:{},rows:[
  {id:'t1',kind:'SQL',name:'团队查询一',body:'select 1;',time:1},
  {id:'t2',kind:'MD',name:'团队说明二',body:'# 文档',time:2}
 ],standards:[],books:[],bindings:{},lineage:{},problems:[]}
 const team=createTeam({$,send:(op,data)=>sent.push({op,...data}),esc:String,toast:()=>{},icon:()=>'',localRows:()=>[{id:'t1'}]})
 team.receive('teamLoaded',payload)
 team.click({dataset:{team:'tab',key:'browse'}})
 let html=team.page('')
 assert.match(html,/data-team="adopt-selected" disabled/)
 assert.ok(!html.includes('data-browsepick="t1"'))
 assert.match(html,/data-browsepick="t2"/)
 team.click({dataset:{team:'browse-all'}})
 html=team.page('')
 assert.match(html,/data-team="adopt-selected"[^>]*>加入我的片段（1）/)
 assert.match(html,/data-browsepick="t2" role="checkbox" aria-checked="true"/)
 team.click({dataset:{team:'adopt-selected'}})
 assert.equal(sent.at(-1).op,'saveMany')
 assert.deepEqual(sent.at(-1).rows,[{kind:'MD',name:'团队说明二',body:'# 文档',raw:'# 文档',ddl:false,refs:[],tips:[],teamSourceId:'t2'}])
 assert.match(team.page(''),/data-team="adopt-selected" disabled/)
})

test('team rows already imported by source id cannot be added again',()=>{
 const elements=new Map()
 const $=selector=>{if(!elements.has(selector))elements.set(selector,{textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,dataset:{},classList:{add(){},remove(){}},showModal(){this.open=true},close(){this.open=false}});return elements.get(selector)}
 const payload={configured:true,path:'/tmp/team',manifest:{teamName:'Dedup'},state:{},rows:[
  {id:'t1',kind:'SQL',name:'团队查询',body:'select 1;',time:1}
 ],standards:[],books:[],bindings:{},lineage:{},problems:[]}
 const team=createTeam({$,send:()=>{},esc:String,toast:()=>{},icon:()=>'',localRows:()=>[{id:'personal-id',teamSourceId:'t1'}]})
 team.receive('teamLoaded',payload)
 team.click({dataset:{team:'tab',key:'browse'}})
 const html=team.page('')
 assert.ok(!html.includes('data-browsepick="t1"'))
 assert.match(html,/class="teamDup"[^>]*>已在本地</)
 assert.match(html,/已在本地 1/)
 assert.match(html,/data-team="adopt-selected" disabled/)
 team.click({dataset:{teamrow:'t1'}})
 assert.equal(elements.get('#teamRowAdopt').hidden,true)
})

test('team creator labels distinguish GitHub logins and expose the current viewer',()=>{
 assert.equal(creatorLabel('alice'),'@alice')
 assert.equal(creatorLabel('张三'),'张三')
 assert.equal(creatorLabel(''),'')
 const team=createTeam({$:()=>null,send:()=>{},esc:String,toast:()=>{},icon:()=>''})
 team.receive('teamLoaded',{configured:true,path:'/tmp/team',manifest:{teamName:'Creator'},state:{viewer:'bob',author:'Bob'},rows:[],standards:[],books:[],bindings:{},lineage:{},problems:[]})
 assert.equal(team.currentCreator(),'bob')
 const local=createTeam({$:()=>null,send:()=>{},esc:String,toast:()=>{},icon:()=>''})
 local.receive('teamLoaded',{configured:true,path:'/tmp/team',manifest:{teamName:'Creator'},state:{author:'张三'},rows:[],standards:[],books:[],bindings:{},lineage:{},problems:[]})
 assert.equal(local.currentCreator(),'张三')
})
