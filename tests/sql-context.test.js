import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import system from '../desktop/prompts.cjs'
import {catalog} from '../src/catalog.js'
import {manualReference,retrieve,snapshotRetriever,referenceTokens,selectWithinBudget} from '../src/retrieve.js'
import {asReference,fieldsOf} from '../src/standards.js'
import {draftHints,modelPrompt,namedTables,planReferences} from '../src/sqlContext.js'

function wide(){
 const cols=Array.from({length:117},(_,i)=>'mark_'+i+" INT COMMENT '学生成绩"+i+"'")
 cols.push('partition_key DATE','person_key BIGINT PRIMARY KEY',"state VARCHAR(2) COMMENT '在读状态'")
 const rows=[{kind:'SQL',id:'wide',name:'成绩数据字典',raw:"CREATE TABLE dw.marks ("+cols.join(',')+") COMMENT '学生成绩'"}]
 const map=catalog(rows),table=map.get('dw.marks')
 table.fields[117].partition=true
 table.fields[119].enums=[...Array.from({length:12},(_,i)=>({value:String(i+10),label:'其他状态'+i})),{value:'01',label:'在读'}]
 return {rows,map,table}
}
const rule=asReference({id:'current',name:'在读',sql:"s.state IN ('01', '04')",note:'沿用学籍口径'})
test('wide table retains late keys, exact code and intact standard even under small budgets',()=>{
 const {rows,map,table}=wide(),topic='查询在读学生成绩'
 const auto=retrieve(topic,map,rows,fieldsOf(rule.rule.sql))
 const long={type:'规范文档',name:'长规范',doc:true,text:'需要遵循完整的文档。'.repeat(300)}
 assert.equal(selectWithinBudget(auto,300).length,0)
 for(const input of [auto,[{...manualReference(table),focus:true}]]){
  for(const budget of [300,600,1200,0]){
   const plan=planReferences([long,rule,...input],{map,topic,budget})
   const text=plan.tables[0].text
   assert.match(text,/partition_key DATE 分区/)
   assert.match(text,/person_key BIGINT PK/)
   assert.match(text,/state VARCHAR.*"01"=在读/)
   assert.doesNotMatch(text,/其他状态/)
   assert.equal(plan.sent.get(rule).text,rule.text)
   assert.ok(!budget||referenceTokens(plan.refs)<=budget)
   assert.equal(plan.sent.has(long),!budget)
  }
 }
})
test('small budgets do not drop the other table or split a composite key',()=>{
 const filler=Array.from({length:90},(_,i)=>'val'+i+" int comment '学生成绩"+i+"'").join(',')
 const rows=[
  {kind:'SQL',name:'字典',raw:`CREATE TABLE dw.grade (${filler}, person BIGINT, term_no INT, mark INT COMMENT '成绩');
   CREATE TABLE dw.roster (${filler}, sid BIGINT, semester INT, org VARCHAR(50) COMMENT '学院');`},
  {kind:'SQL',id:'history-1',name:'旧报表',raw:"select a.mark,b.org from dw.grade a join dw.roster b on a.person=b.sid AND a.term_no=b.semester where b.org='private-data'"}
 ]
 const map=catalog(rows),topic='dw.grade 和 dw.roster 按学院汇总学生成绩'
 const items=retrieve(topic,map,rows)
 for(const budget of [300,600,1200]){
  const plan=planReferences(items,{map,topic,budget})
  assert.equal(plan.tables.length,2)
  assert.equal(plan.joins.length,1)
  const text=plan.refs.map(x=>x.text).join('\n')
  for(const col of ['person','term_no','mark','org','sid','semester'])assert.match(text,new RegExp('\\n'+col+' '))
  assert.match(text,/dw.grade.person=dw.roster.sid AND dw.grade.term_no=dw.roster.semester/)
  assert.doesNotMatch(text,/private-data/)
  assert.ok(plan.tokens<=budget)
 }
 const withoutSQL=planReferences(items.filter(it=>it.type!=='历史 SQL'),{map,topic})
 assert.equal(withoutSQL.joins.length,0)
 const excluded=new Set(['dw.grade'])
 for(const compact of [true,false]){
  const plan=planReferences([...items,{type:'表血缘',text:'dw.roster → dw.grade'}],{map,topic,excluded,compact})
  assert.equal(plan.joins.length,0)
  assert.ok(plan.refs.every(it=>!it.text.includes('dw.grade')))
 }
})
test('exclusions follow the original SQL even when the lineage was overridden',()=>{
 const topic='本期状态统计 dw.private dw.public'
 const ddl={kind:'SQL',name:'字典',raw:'CREATE TABLE dw.private (restricted int); CREATE TABLE dw.public (id int); CREATE TABLE other.private (id int)'}
 for(const [raw,override] of [
  ['-- 上游表：dw.public\nSELECT SUM(restricted) FROM "DW"."PRIVATE"',null],
  ['SELECT SUM(restricted) FROM private',{upstream:['dw.public']}],
  ['INSERT INTO dw.private SELECT id FROM dw.public',{downstream:['dw.report']}]
 ]){
  const rows=[ddl,{kind:'SQL',id:'report',name:'本期状态统计',raw}]
  const map=catalog(rows,{report:override}),search=snapshotRetriever(map,rows)
  assert.ok(!rows[1].analysis.queries.includes('dw.private'))
  for(const compact of [true,false]){
   const options={map,topic,compact}
   const items=search(topic),history=items.find(it=>it.sourceId==='report')
   assert.ok(planReferences(items,options).sent.has(history))
   const filtered=planReferences(items,{...options,excluded:new Set(['dw.private'])})
   assert.ok(!filtered.sent.has(history))
   assert.ok(filtered.tables.some(t=>t.name==='dw.public'))
   assert.doesNotMatch(modelPrompt({},'统计','Vertica',filtered.refs),/restricted|dw\.private/i)
   assert.ok(planReferences(items,options).sent.has(history))
  }
 }
})
test('a cached exclusion reflects changes to the raw SQL with unchanged lineage',()=>{
 const topic='本期状态统计 dw.private dw.public'
 const row={kind:'SQL',id:'report',name:'本期状态统计',raw:'SELECT id FROM dw.private',analysis:{queries:['dw.public']}}
 const map=catalog([{kind:'SQL',name:'字典',raw:'CREATE TABLE dw.private (id int); CREATE TABLE other.private (id int); CREATE TABLE dw.public (id int)'}])
 const included=()=>{
  const items=retrieve(topic,map,[row])
  const plan=planReferences(items,{map,topic,excluded:new Set(['dw.private'])})
  assert.ok(items.some(it=>it.sourceId==='report'))
  return plan.refs.some(it=>it.sourceId==='report')
 }
 assert.equal(included(),false)
 row.raw='SELECT id FROM other.private /* FROM dw.private */'
 assert.equal(included(),true)
})
test('an exact status match does not suppress the only source of the grouping dimension',()=>{
 const rows=[{kind:'SQL',name:'学校数据字典',raw:`
 CREATE TABLE dwd.teacher_basic (teacher_id BIGINT, org_name VARCHAR(100) COMMENT '所在学院') COMMENT '教师基本信息';
 CREATE TABLE dwd.teacher_status (teacher_id BIGINT, zt VARCHAR(10) COMMENT '在职状态') COMMENT '教职工状态';`}]
 const map=catalog(rows)
 map.get('dwd.teacher_status').fields[1].enums=[...Array.from({length:20},(_,i)=>({value:String(i+10),label:'其他状态'+i})),{value:'01',label:'在职'}]
 for(const topic of ['按学院统计在职教师数量','每个院系现在有多少老师在岗']){
  const plan=planReferences(retrieve(topic,map,rows),{map,topic})
  assert.equal(plan.tables.length,2)
  assert.ok(plan.tables.some(t=>t.text.includes('org_name')))
  assert.ok(plan.tables.some(t=>t.text.includes('"01"=在职')))
  assert.equal(plan.joins.length,0)
 }
})
test('draft anchors only use real reads, unambiguous short names, and referenced columns',()=>{
 const {map,table}=wide()
 const sql="WITH q AS (SELECT m.mark_116 FROM marks m WHERE m.state='01') SELECT * FROM q -- FROM fake"
 const draft=draftHints(sql,map)
 assert.deepEqual([...draft.tables],['dw.marks'])
 assert.ok(!draft.columns.has('fake'))
 assert.deepEqual([...namedTables('查询 dw.MARKS，按月',map)],['dw.marks'])
 const plan=planReferences([manualReference(table)],{map,draft,topic:'再按月汇总'})
 assert.match(plan.tables[0].text,/mark_116 /)
 map.set('ods.marks',{...table,name:'ods.marks'})
 assert.equal(draftHints(sql,map).tables.size,0)
})
test('no hard global cap, no partial rule or fabricated equality, raw mode preserves the original text',()=>{
 const {map,table}=wide(),pinned={...manualReference(table),focus:true}
 const lineage={type:'表血缘',text:'dw.other → dw.marks'}
 const skill={type:'技能',doc:true,name:'步骤',text:'说明'.repeat(41000)}
 const plan=planReferences([pinned,rule,lineage,skill],{map,topic:'查询在读学生成绩'})
 assert.ok(plan.tokens>80000)
 assert.equal(plan.joins.length,0)
 assert.ok(!plan.sent.has(lineage))
 const full=planReferences([pinned,rule,lineage],{map,compact:false})
 assert.deepEqual(full.refs.map(x=>x.text),[pinned.text,rule.text,lineage.text])
 const tiny=planReferences([rule],{map,budget:2})
 assert.equal(tiny.refs.length,0)
 assert.ok(tiny.limited.has(rule))
 const prompt=JSON.parse(modelPrompt({当前SQL:'select 1'},'修改','Vertica',plan.refs))
 assert.equal(prompt.当前SQL,'select 1')
 const focused=prompt.参考资料.find(r=>r.重点关注)
 assert.deepEqual(focused,{类别:'表结构',内容:plan.sent.get(pinned).text,重点关注:true})
 assert.ok(!JSON.stringify(prompt).includes('evidence'))
})
test('the two desktop clients use the same SQL instructions',()=>{
 const swift=readFileSync(new URL('../src/Services.swift',import.meta.url),'utf8')
 assert.ok(swift.includes('let system='+JSON.stringify(system.SYSTEM_PROMPT)))
})

test('explanations retrieve whole matching sections past the old cutoff, skills and standards stay ordered',()=>{
 const body='# 设备\n'+'设备维护计划。'.repeat(800)+'\n## 学院认定\n按统计日所属学院分组。\n```sql\n# 保持注释和代码块完整\nSELECT 1\n```\n## 其他\n无关信息'
 const rows=[{id:'doc',kind:'MD',name:'取数笔记',body},
  {id:'skill',kind:'MD',name:'技能：业务步骤',body},
  {id:'spec',kind:'MD',name:'统计规范',body}]
 const map=new Map(),topic='统计学院认定'
 const items=retrieve(topic,map,rows)
 const compact=planReferences(items,{map,topic}),raw=planReferences(items,{map,topic,compact:false})
 const doc=items.find(it=>it.type==='说明文档')
 assert.match(compact.sent.get(doc).text,/学院认定[\s\S]*SELECT 1\n```/)
 assert.doesNotMatch(compact.sent.get(doc).text,/设备维护|无关信息/)
 assert.match(raw.sent.get(doc).text,/设备维护/)
 for(const it of items.filter(i=>i!==doc))assert.equal(compact.sent.get(it).text,it.text)
})
