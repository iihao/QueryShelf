import test from 'node:test'
import assert from 'node:assert/strict'
import {checkTask,describeTask,intentFrom,readableInput,selectedColumns,taskSources} from '../src/sqlTask.js'
import {catalog} from '../src/catalog.js'
import {manualReference} from '../src/retrieve.js'
import {modelPrompt,planReferences} from '../src/sqlContext.js'
import {checkSources} from '../src/sqlSources.js'
import {datasetEvidence} from '../src/datasetEvidence.js'

const wide=()=>{
 const defs=Array.from({length:143},(_,i)=>'col_'+i+" INT COMMENT '指标"+i+"'")
 const map=catalog([{kind:'SQL',raw:'CREATE TABLE dw.wide ('+defs.join(', ')+')'}])
 const table=map.get('dw.wide')
 table.fields.at(-1).chineseName='最终人数'
 return {map,ref:{...manualReference(table),focus:true}}
}

test('手选宽表在两种模式下完整覆盖，限额小的时候优先保留明确选中的尾列及其两种说明',()=>{
 const {map,ref}=wide()
 for(const compact of [true,false]){
  const plan=planReferences([ref],{map,compact,specified:[ref.name]})
  assert.equal(plan.tables[0].fieldCount,143)
  assert.match(plan.tables[0].text,/col_142 INT 最终人数 指标142/)
 }
 const fields=[{table:'DW.WIDE',name:'col_142'}]
 const plan=planReferences([ref],{map,specified:[ref.name],selectedFields:selectedColumns(fields,[]),budget:100})
 assert.ok(plan.limited.has(ref))
 assert.ok(plan.tokens<=100)
 assert.match(plan.tables[0].text,/col_142 INT 最终人数 指标142/)
})

test('手写查询优先，短标题命中不会带入其他业务，显式点名或选入的数据集可用',()=>{
 const {map,ref}=wide()
 const foreign={name:'其他系统部门统计',type:'历史 SQL',sourceId:'id',text:'SELECT * FROM edu.courses',reads:['edu.courses'],titleHit:true,datasetMatch:true}
 const other={type:'表结构',name:'app.other',text:'无关',evidence:{title:true,exact:[],ranked:[],enumMatches:[]}}
 const doc={name:'其他系统规范',type:'规范文档',doc:true,text:'其他部门资料',background:false}
 const options={map,request:'SELECT * FROM dw.wide，按部门汇总',specified:[ref.name]}
 const plan=planReferences([ref,foreign,other,doc],options)
 assert.deepEqual(plan.refs.map(r=>r.name),['dw.wide'])
 const named=planReferences([ref,foreign],{...options,request:options.request+' 并合并「其他系统部门统计」'})
 assert.ok(named.sent.has(foreign))
})

test('多来源需求识别保留范围和目标粒度，明确选择覆盖推断，不从 SQL 注释猜需求',()=>{
 const text="SELECT '每人一行' AS note FROM dw.a -- 仅保留匹配项\n转为部门维度，两侧如果没有的部门需要各自为空，只要一方有部门则就要显示部门"
 assert.deepEqual(intentFrom(text),{grain:'部门',coverage:'both',nulls:'null'})
 const task=describeTask({request:text,criteria:{grain:'部门、月份',coverage:'matched'},sources:[],map:new Map()})
 assert.equal(task.design.结果粒度,'每个「部门、月份」一行')
 assert.equal(task.design.保留范围,'仅保留匹配项')
 assert.equal(task.design.缺失指标,'保留 NULL')
})

test('绑定到当前可用的字典与数据集输出。失效的关联、已排除数据集不进入提示词',()=>{
 const {map,ref}=wide()
 const history={name:'往年统计',sourceId:'private-local-id',type:'历史 SQL',text:'select id from ops.stats',outputs:[{name:'id'}]}
 const links=[[{id:'dw.wide',name:'col_1'},{id:'历史 SQL:private-local-id',name:'id'}]]
 const fields=[{table:'dw.wide',name:'col_2'}]
 const plan={refs:[ref,history]}
 const make=()=>describeTask({request:'两侧合并',sources:taskSources(plan,map),links,fields,map})
 const design=make().design
 assert.deepEqual(design.指定等值关联,[[{表:'dw.wide',字段:'col_1'},{数据集:'往年统计',输出列:'id'}]])
 assert.deepEqual(design.指定字段,[{表:'dw.wide',字段:'col_2'}])
 const text=readableInput(modelPrompt({当前SQL:'SELECT 1',前序需求:['之前']},'汇总','Vertica',plan.refs,[ref.name],design))
 assert.doesNotMatch(text,/private-local-id/)
 for(const s of ['之前','SELECT 1','汇总','指定等值关联','往年统计','最终人数'])assert.ok(text.includes(s))
 plan.refs.pop()
 assert.equal(make().design.指定等值关联,undefined)
 assert.match(make().warnings.join(''),/未能匹配/)
})

test('仅用所选模式禁止偷换或追加表，允许已选数据集来源和 CTE，普通模式允许补充关联',()=>{
 const query='WITH a AS (SELECT * FROM ops.stats) SELECT * FROM a JOIN ops.other ON a.id=ops.other.id'
 assert.deepEqual(checkSources(query,[]),[])
 const [issue]=checkSources(query,[],['ops.stats'])
 assert.equal(issue.unexpected,'ops.other')
 assert.equal(query.slice(issue.start,issue.end),'ops.other')
 assert.deepEqual(checkSources(query,[],['ops.stats','ops.other']),[])
})

test('空串条件不会脱敏成未知筛选值，仍屏蔽实际常量',()=>{
 const ref=datasetEvidence("SELECT * FROM t WHERE coalesce(dept,'')<>'' AND name='sensitive'")
 assert.equal(ref.sql,"SELECT * FROM t WHERE coalesce(dept,'')<>'' AND name='?'")
})

test('复核明确选定的字段与关联键，兼容表别名交换，通配符不推断字段缺失',()=>{
 const map=catalog([{kind:'SQL',raw:'CREATE TABLE a(id int, dept int, amount int); CREATE TABLE b(sid int, dept int)'}])
 const selection={fields:[{table:'a',name:'amount'}],links:[[{id:'a',name:'id'},{id:'b',name:'sid'}]]}
 const issues=checkTask('SELECT COUNT(*) FROM a x JOIN b y ON x.dept=y.dept',map,selection)
 assert.deepEqual(issues.map(i=>i.code),['missing-fields','required-join'])
 assert.deepEqual(checkTask('SELECT * FROM b y JOIN a x ON x.id=y.sid',map,selection),[])
 assert.deepEqual(checkTask('SELECT x.amount FROM a x JOIN b y ON y.sid=x.id',map,selection),[])
})

test('粘贴的查询原文不会再次自动发一个脱敏副本，手动固定仍生效',()=>{
 const map=new Map(),options={map,specified:['ops.orders'],request:"订单侧：SELECT id FROM ops.orders -- 过滤\nWHERE code = '05'。计算数量"}
 const ref={type:'历史 SQL',datasetMatch:true,name:'旧查询',reads:['ops.orders'],text:"select id from ops.orders where code='?'"}
 assert.equal(planReferences([ref],options).refs.length,0)
 assert.equal(planReferences([{...ref,focus:true}],options).refs.length,1)
})
