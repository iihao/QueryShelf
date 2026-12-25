import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {normalizeTeamPayload,combineRows,combineRules,combineBooks,combineLineage} from '../src/teamCore.js'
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
 assert.match(team.page(),/选择团队内容仓库/)
 team.receive('teamLoaded',{configured:true,path:'/tmp/team',manifest:{teamName:'示例团队'},state:{branch:'main',upstream:'origin/main',ahead:1,behind:0},rows:[{id:'r1',kind:'SQL',name:'<unsafe>',body:'SELECT 1;',ddl:true,time:1}],standards:[],books:[],bindings:{},lineage:{},problems:[]})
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
