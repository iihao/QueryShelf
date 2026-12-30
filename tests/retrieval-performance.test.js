import assert from 'node:assert/strict'
import test from 'node:test'
import {retrieve,retrievalCacheStats,recordFeedback} from '../src/retrieve.js'

function table(name){
 return {name,comment:'教师档案',up:new Map(),down:new Map(),docs:new Set(),sql:new Set(),fields:[
  {name:'worker_id',type:'INT',comment:'工号',pk:true},
  {name:'org_code',type:'STRING',comment:'学院代码'},
  {name:'salary_amt',type:'DECIMAL',comment:'薪酬金额'},
  {name:'sex',type:'STRING',comment:'性别',enums:[{label:'女',value:'F'},{label:'男',value:'M'}]}
 ]}
}
const byName=(...tables)=>new Map(tables.map(e=>[e.name,e]))
const historical=items=>items.find(it=>it.type==='历史 SQL')

test('field and enum edits of equal length invalidate cached terms and exact matches',()=>{
 const e=table('db.worker'),map=byName(e)
 const before=retrieve('教师档案 女 薪酬金额',map,[])[0]
 assert.equal(before.evidence.title,true)
 assert.ok(before.evidence.exact.includes(2))
 assert.deepEqual(before.evidence.enumMatches,[[3,[{label:'女',value:'F'}]]])
 const builds=retrievalCacheStats().builds
 e.fields[2].comment='科研经费'
 const after=retrieve('科研经费',map,[])[0]
 assert.deepEqual(after.evidence.exact,[2])
 assert.equal(after.evidence.ranked[0],2)
 e.fields[3].enums[0]={label:'甲',value:'A'}
 assert.deepEqual(retrieve('甲',map,[])[0].evidence.enumMatches,[[3,[{label:'甲',value:'A'}]]])
 e.fields[2].name='grants_amt'
 const rules=retrieve('',map,[],['grants_amt'])[0]
 assert.deepEqual(rules.evidence.ranked,[2])
 assert.equal(rules.evidence.base,55)
 e.dropped=true
 assert.deepEqual(retrieve('教师档案',map,[]),[])
 assert.equal(retrievalCacheStats().builds,builds+4)
})

test('same-id history replacement and in-place SQL edits refresh references and full join evidence',()=>{
 const a=table('db.worker'),b=table('db.rewards'),map=byName(a,b)
 const raw="select a.worker_id from db.worker a join db.rewards b on a.worker_id=b.worker_id "+
  "and a.org_code=b.org_code where a.sex='sensitive' and a.worker_id=123456789 -- private\n"
 const row={kind:'SQL',id:'shared',name:'奖励名单',analysis:{queries:[a.name,b.name]},raw}
 const read=r=>historical(retrieve('奖励名单',map,[r]))
 const one=read(row)
 assert.equal(one.sourceId,row.id)
 assert.equal(one.titleHit,true)
 assert.equal(one.truncated,false)
 assert.deepEqual(one.tables,[a.name,b.name])
 assert.deepEqual(one.joins,[{left:a.name,right:b.name,pairs:[['worker_id','worker_id'],['org_code','org_code']]}])
 assert.doesNotMatch(JSON.stringify(one),/sensitive|123456789|private/)
 one.joins[0].pairs[0][0]='changed'
 assert.equal(read(row).joins[0].pairs[0][0],'worker_id')
 const builds=retrievalCacheStats().builds
 row.raw=raw.replace('a.org_code','a.bad_code')
 assert.deepEqual(read(row).joins,[])
 row.analysis.queries[1]='db.bonuses'
 assert.equal(read(row).tables[1],'db.bonuses')
 const replacement={...row,raw:raw.replace('from',' '.repeat(2000)+'from')}
 const long=read(replacement)
 assert.equal(long.truncated,true)
 assert.equal(long.joins[0].pairs.length,2)
 b.fields[1].name='org_name'
 assert.deepEqual(read(replacement).joins,[])
 assert.equal(retrievalCacheStats().builds,builds+4)
})

test('document body, tags and title refresh even when id, length and opening text stay unchanged',()=>{
 const map=new Map(),r={id:'notes',kind:'MD',name:'备注',tags:['业务'],body:'x '.repeat(11000)+'alpha_topic'}
 const find=q=>retrieve(q,map,[r]).find(it=>it.doc)
 assert.equal(find('alpha_topic').sourceId,r.id)
 r.body=r.body.replace('alpha_topic','omega_topic')
 assert.match(find('omega_topic').preview,/关键词 omega_topic/)
 r.tags[0]='技能'
 assert.equal(find('other').type,'技能')
 r.name='项目汇总'
 assert.match(find('项目汇总').preview,/命中 项目汇总/)
})

test('changing queries, active rules and personal feedback reuse one index, without stale rankings',t=>{
 const map=new Map(),rows=[]
 for(let i=0;i<1000;i++){
  const e=table('db.t'+i)
  map.set(e.name,e)
  if(i%5===0)rows.push({kind:'SQL',name:'学院薪资'+i,id:'h'+i,
   raw:'select a.worker_id from '+e.name+' a join db.t'+(i+1)+' b on a.worker_id=b.worker_id',
   analysis:{queries:[e.name,'db.t'+(i+1)]}})
 }
 const start=retrievalCacheStats(),topic='教师档案 薪酬金额'
 const first=retrieve(topic,map,rows)
 assert.ok(first.some(it=>it.joins?.length))
 assert.equal(first.filter(it=>it.type==='表结构').length,10)
 const feedback=recordFeedback(null,{query:topic,added:['db.t999']})
 assert.equal(retrieve(topic,map,rows,[],feedback).find(it=>it.type==='表结构').name,'db.t999')
 const times=[]
 for(const q of ['统计各学院老师工资','按学院汇总薪酬','性别','db.t250','工号','薪酬金额','学院薪资','女']){
  const begin=performance.now()
  const items=retrieve(q,map,[...rows],['worker_id'])
  times.push(performance.now()-begin)
  assert.equal(items.filter(it=>it.type==='表结构').length,10)
 }
 assert.deepEqual(retrieve(topic,map,rows),first)
 assert.deepEqual(retrievalCacheStats(),{builds:start.builds+1,hits:start.hits+times.length+2})
 t.diagnostic('1000 tables + 200 JOINs, mean warm search '+(times.reduce((a,b)=>a+b)/times.length).toFixed(1)+' ms')
})
