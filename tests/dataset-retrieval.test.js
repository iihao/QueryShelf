import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {isDataset,retrieve,snapshotRetriever,recordFeedback} from '../src/retrieve.js'
import {planReferences,modelPrompt} from '../src/sqlContext.js'

const sql=(id,name,raw,tags=[])=>({id,name,kind:'SQL',raw,tags})
const example='把「上游数据源接入情况」和「下游数据订阅情况」通过「应用系统」关联，形成一张宽表'
const ids=plan=>plan.refs.filter(it=>it.datasetMatch).map(it=>it.sourceId)
const asPrompt=(plan,topic)=>JSON.parse(modelPrompt({},topic,'Vertica',plan.refs)).参考资料

function reports(){
 const rows=[
  sql('schema','人员宽表字典',"CREATE TABLE legacy.person (method text COMMENT '形成方式', other text COMMENT '关联接口', stamp date COMMENT '数据时间戳') COMMENT '全量宽表'"),
  sql('up','部门及业务系统接入情况','SELECT system_label AS 系统, source_name AS 数据源名称, COUNT(*) AS 表数量 FROM ingress.feeds GROUP BY system_label, source_name'),
  sql('down','数据资产订阅情况',"SELECT s.label AS applicant_system_name, a.asset_name FROM portal.subscription a JOIN ops.app s ON a.app_id=s.id WHERE a.order_status='sensitive'"),
  {id:'doc',kind:'MD',name:'人员信息规范',raw:'无关的考核口径'.repeat(700)}
 ]
 for(let i=0;i<12;i++){
  rows.push(sql('noise'+i,'应用系统数据资产订阅明细'+i,'SELECT app_name AS 系统名称, response_status, request_param FROM logs.api_calls'))
 }
 const map=catalog(rows)
 const feedback=recordFeedback(null,{query:example,added:['legacy.person']})
 return {map,rows,feedback,search:snapshotRetriever(map,rows)}
}

test('two complementary, differently named queries outrank irrelevant DDL, feedback and similarly titled access logs',()=>{
 const {map,feedback,search}=reports()
 for(const topic of [
  example,example.replace(/[「」]/g,''),'业务系统的数据源接入和资产订阅，通过系统名称关联',
  '按应用系统统计接入的数据源数、订阅的资产数'
 ]){
  const items=search(topic,[],feedback)
  const plan=planReferences(items,{map,topic})
  assert.deepEqual(ids(plan),['up','down'],topic)
  assert.equal(plan.refs.length,2)
  const refs=asPrompt(plan,topic)
  assert.ok(refs.every(x=>x.重点关注&&x.类别==='已有数据集'&&x.名称))
  assert.match(refs[0].内容,/GROUP BY system_label, source_name/)
  assert.match(refs[1].内容,/JOIN ops.app s ON a.app_id=s.id WHERE a.order_status=/)
  assert.doesNotMatch(JSON.stringify(refs),/legacy|sensitive|api_calls|人员|考核|feedback/)
  assert.equal(plan.joins.length,0,'system labels alone cannot establish an equality')
  if(topic===example){
   assert.match(refs[0].内容,/候选输出.*系统/)
   assert.match(refs[1].内容,/候选输出.*applicant_system_name/)
  }
 }
})

test('an exact dataset name overrides business heuristics and a manual pin works even without any request',()=>{
 const {map,search}=reports()
 const topic='使用「应用系统数据资产订阅明细7」分析失败原因'
 const plan=planReferences(search(topic),{map,topic})
 assert.deepEqual(ids(plan),['noise7'])
 const pinned=search('',[],null,{pinnedDatasets:new Set(['down'])})
 assert.deepEqual(ids(planReferences(pinned,{map})),['down'])
 assert.ok(pinned[0].focus)
})

test('query title, selected fields, output aliases and business synonyms can each identify a reusable dataset',()=>{
 const rows=[
  sql('ddl','薪酬台账字段',"CREATE TABLE pay.detail (person int, net int COMMENT '实发薪酬', gross int COMMENT '税前收入', unit text COMMENT '发放部门')"),
  sql('net','月末处理 A','SELECT unit, SUM(net) AS amount_net FROM pay.detail GROUP BY unit'),
  sql('gross','月末处理 B','SELECT unit, SUM(gross) AS amount_gross FROM pay.detail GROUP BY unit'),
  sql('credit','看板 C','SELECT id, AVG(val) AS 毕业学分绩点 FROM lab.marks GROUP BY id'),
  sql('grant','发放 D','SELECT user_code, value_amt FROM lab.grants',['奖学金评定']),
  sql('staff','学院教职工工资汇总','SELECT dept_no, SUM(salary) FROM hr.staff GROUP BY dept_no')
 ]
 const map=catalog(rows)
 for(const [topic,winner] of [
  ['按发放部门统计实发薪酬','net'],['统计税前收入','gross'],['毕业学分绩点排名','credit'],
  ['奖学金评定结果','grant'],['各院系老师的薪资','staff']
 ]){
  const plan=planReferences(retrieve(topic,map,rows),{map,topic})
  assert.deepEqual(ids(plan),[winner],topic)
  assert.equal(plan.refs[0].sourceId,winner)
 }
 assert.equal(isDataset(rows[0]),false)
 assert.equal(isDataset({...rows[0],raw:rows[0].raw+'; SELECT mark_design_ksafe(1)'}),false)
})

test('a tiny budget reserves both sources, keeps late output keys and flags summaries without leaking other statements',()=>{
 const fields=Array.from({length:180},(_,i)=>'a.metric_'+i+' AS metric_'+i).join(', ')
 const rows=['收入报表','支出报表'].map((name,i)=>sql('r'+i,name,
  'DROP TABLE private_destination; SELECT '+fields+', a.key AS "商户编号" FROM pay.flow_'+i+' a WHERE a.valid=1'))
 const topic='将「收入报表」与「支出报表」按「商户编号」关联'
 const map=catalog(rows),items=retrieve(topic,map,rows)
 for(const compact of [true,false]){
  const plan=planReferences(items,{map,topic,budget:180,compact})
  assert.deepEqual(ids(plan),['r0','r1'])
  assert.equal(plan.limited.size,2)
  assert.ok(plan.tokens<=180)
  for(const r of plan.refs){
   assert.ok(r.summarized)
   assert.match(r.text,/商户编号/)
   assert.match(r.text,/pay\.flow_/)
   assert.doesNotMatch(r.text,/private_destination/)
  }
  for(const key of ['pay.flow_0','历史 SQL:r0']){
   const filtered=planReferences(items,{map,topic,compact,excluded:new Set([key])})
   assert.deepEqual(ids(filtered),['r1'])
   assert.doesNotMatch(JSON.stringify(asPrompt(filtered,topic)),/pay\.flow_0/)
  }
 }
})

test('large query summaries keep complete outer predicates and the requested projection',()=>{
 const cols=Array.from({length:550},(_,i)=>'f.col_'+i+' AS extra_'+i).join(', ')
 const rows=[sql('r','每日库存变动','SELECT '+cols+', f.balance AS 可用余额 FROM shop.stock f JOIN shop.day d ON d.id=f.day AND d.org=f.org WHERE f.ok=1 GROUP BY f.balance')]
 const map=catalog(rows),topic='在每日库存变动中查询可用余额'
 const plan=planReferences(retrieve(topic,map,rows),{map,topic})
 const r=plan.refs[0]
 assert.ok(r.summarized)
 assert.match(r.text,/f.balance AS 可用余额/)
 assert.match(r.text,/d.id=f.day AND d.org=f.org/)
 assert.match(r.text,/WHERE f.ok=1/)
 assert.match(r.text,/GROUP BY f.balance/)
 assert.doesNotMatch(r.text,/extra_500/)
})

test('the most recent matching requirement remains available during follow-up edits',()=>{
 const {map,search}=reports()
 const request='再增加一列排名',topic=request+' '+example
 const items=search(topic,[],null,{request,prior:['改成倒序',example]})
 const plan=planReferences(items,{map,topic,request})
 assert.deepEqual(ids(plan),['up','down'])
})

test('reports on the same subject prefer the requested calculation even with identical labels',()=>{
 const rows=['SUM(amount)','COUNT(DISTINCT buyer_id)','AVG(amount)','COUNT(*)'].map((expr,i)=>
  sql('op'+i,'商城交易分析','SELECT region, '+expr+' AS metric FROM mall.orders GROUP BY region'))
 const map=catalog(rows),search=snapshotRetriever(map,rows)
 for(const [i,metric] of ['交易总额','购买人数','平均金额','交易笔数'].entries()){
  const topic='按地区统计商城交易'+metric
  const plan=planReferences(search(topic),{map,topic})
  assert.deepEqual(ids(plan),['op'+i],metric)
 }
})

test('matching the organisation and person alone is insufficient for a salary request',()=>{
 const rows=[sql('other','各学院教师代表','SELECT teacher_id, dept_id FROM campus.ballots')]
 const map=catalog(rows),topic='各院系老师的薪资'
 const plan=planReferences(retrieve(topic,map,rows),{map,topic})
 assert.deepEqual(plan.refs,[])
})
