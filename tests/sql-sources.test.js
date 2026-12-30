import test from 'node:test'
import assert from 'node:assert/strict'
import {checkSources,requestedSources,restoreSource} from '../src/sqlSources.js'
import {modelPrompt,planReferences} from '../src/sqlContext.js'

const first='ods.ods_test_platformxt_source',second='ods.ods_test_platformxt_detail'
const supply='ods.ods_test_platform_supply',typo='ods.ods_test_platformxt_supply'
const prompt='订阅侧SQL：SELECT a.business_dept_name AS 部门, COUNT(*) AS 数量\n'+
 'FROM '+first+' a -- 订阅\nLEFT JOIN '+second+' b ON a.source_id=b.ds_id\n'+
 "WHERE ISNULL(a.business_dept_name,'') <>'' AND b.ds_type<>'Vertica'\n"+
 '--${if(len(xt)==0,"","and xt=1")}\nGROUP BY a.business_dept_name\n'+
 '供给侧SQL：select * from '+supply+' 。需要合并为部门维度，只要一方有部门就显示'
const quote=s=>'"'+s.replaceAll('.','"."')+'"'

test('无分号的两段 SQL 逐字保留三张来源表，参考上限和字典缺失不影响指定来源',()=>{
 const names=requestedSources(prompt)
 assert.deepEqual(names,[first,second,supply])
 const plan=planReferences([{type:'表结构',name:typo,text:typo}],{map:new Map(),specified:names,budget:1})
 const p=JSON.parse(modelPrompt({},prompt,'Vertica',plan.refs,names))
 assert.equal(p.需求,prompt)
 assert.deepEqual(p.指定来源表,names)
 assert.deepEqual(p.参考资料,[])
})

test('相似名称的自动参考、历史查询和血缘不会替换指定表，明确选入的参考仍可用',()=>{
 const wrong={type:'表结构',name:typo,text:typo}
 const history={type:'历史 SQL',text:'SELECT * FROM '+typo,datasetMatch:true,physicalTables:[typo]}
 const edge={type:'表血缘',text:supply+' → '+typo}
 const right={type:'表结构',name:supply,text:supply}
 for(const compact of [false,true]){
  const opts={map:new Map(),specified:[supply],compact,request:'来源表'}
  const inputs=[history,edge,wrong,right]
  assert.deepEqual(planReferences(inputs,opts).refs.map(x=>x.text),[supply])
  assert.ok(planReferences([...inputs,{...wrong,focus:true}],opts).refs.some(x=>x.name===typo))
  assert.equal(planReferences(inputs,{...opts,specified:[supply,typo]}).refs.length,4)
 }
})

test('跨 CTE 定位多出的 xt，修复重复读取和说明，保留引号、别名、字面量及动态过滤模板',()=>{
 const names=requestedSources(prompt)
 const sql='-- 供给侧表 '+typo+' 按部门汇总\n'+
  'WITH a AS (SELECT * FROM '+quote(first)+' a JOIN '+second+' b ON a.id=b.id),\n'+
  'b AS (SELECT * FROM '+quote(typo)+' q UNION ALL SELECT * FROM '+typo+')\n'+
  "SELECT '"+typo+"' AS source FROM a FULL OUTER JOIN b ON a.id=b.id\n"+'--${if(1,"'+typo+'","")}'
 const issues=checkSources(sql,names)
 assert.equal(issues.length,1)
 const [it]=issues
 assert.equal(it.line,3)
 assert.equal(it.original,supply)
 assert.equal(sql.slice(it.start,it.end),quote(typo))
 const result=restoreSource(sql,it.edits)
 assert.equal(result,sql.replace(typo,supply).replace(quote(typo),quote(supply)).replace('FROM '+typo,'FROM '+supply))
 assert.deepEqual(checkSources(result,names),[])
})

test('区分函数、注释、字面量、动态表名和 CTE，支持方言引号、代码围栏和多段 SQL',()=>{
 const text=['请整合下列 SQL','  ```sql','WITH c AS (SELECT EXTRACT(year FROM dt) FROM "DW"."A")',
  "SELECT 'FROM fake' FROM c JOIN UNNEST(arr) as z ON true -- JOIN dw.skip",'  ```',
  '再关联以下数据','```sql','SELECT * FROM [ods].[B], `ods`.`C` WHERE id IS DISTINCT FROM other_id;',
  'SELECT * FROM ${source}; /* FROM hidden */','```'].join('\n')
 assert.deepEqual(requestedSources(text),['DW.A','ods.B','ods.C'])
 assert.deepEqual(checkSources('select * from dw.a join ods.b on true join ods.c on true',requestedSources(text)),[])
 assert.deepEqual(requestedSources('合并两侧，用 FULL OUTER JOIN 关联部门',['dw.a','dw.b']),['dw.a','dw.b'])
 assert.deepEqual(requestedSources('请按部门汇总',['dw.a']),['dw.a'])
 assert.deepEqual(requestedSources('表改用 dw.b',['dw.a']),[])
 assert.deepEqual(requestedSources('不要更换表，按月聚合',['dw.a']),['dw.a'])
})

test('不猜测不同 schema、多个候选或丢表时的替换关系，字符串及注释不能充当真实来源',()=>{
 const other='backup.'+supply.split('.')[1]
 for(const sql of ['SELECT * FROM '+other,'SELECT * FROM '+typo+', '+supply+'2',"SELECT 'FROM "+supply+"' -- FROM "+supply]){
  const [it]=checkSources(sql,[supply])
  assert.ok(it.source)
  assert.ok(!it.edits?.length)
 }
 assert.deepEqual(checkSources('select * from '+supply+' join dw.department d on true',[supply]),[])
})

test('正文表名正确时单独核对说明，不会替换字符串里相同的字样',()=>{
 const sql='-- 供给侧 '+quote(typo)+"\nSELECT '"+typo+"' FROM "+supply
 const [issue]=checkSources(sql,[supply])
 assert.ok(issue.comment)
 assert.equal(issue.line,1)
 assert.equal(restoreSource(sql,issue.edits),sql.replace(quote(typo),quote(supply)))
})

test('错名被用作列限定符时仅提供定位，避免只还原 FROM 导致限定符失效',()=>{
 const sql='SELECT '+typo.slice(4)+'.dept FROM '+typo
 const [issue]=checkSources(sql,[supply])
 assert.equal(sql.slice(issue.start,issue.end),typo)
 assert.equal(issue.edits.length,0)
})

test('粘贴明确的 SQL 后不因部门等通用字段引入无关表和查询，保留同源数据集和手选参考',()=>{
 const context={map:new Map(),specified:[supply],request:'select * from '+supply+' 。按部门汇总'}
 const unrelated={type:'表结构',name:'edu.courses',text:'edu.courses 部门',evidence:{exact:[0],enumMatches:[],ranked:[0]}}
 const dataset=(name,focus=false)=>({type:'历史 SQL',name,text:'SELECT * FROM '+name,datasetMatch:true,physicalTables:[name],focus})
 const input=[unrelated,dataset('edu.courses'),dataset('ops.selected',true),dataset(supply)]
 const plan=planReferences(input,context)
 assert.deepEqual(plan.refs.map(x=>x.name),['ops.selected',supply])
 assert.equal(planReferences(input,{...context,compact:false}).refs.length,4)
})
