import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {catalogIndex,findDocuments,criteria,groupDocuments,tagSuggestions,kinds,isDDL} from '../src/library.js'

const now=new Date(2026,11,24,14)
function row(id,name,raw,extra={}){
 return {id,name,kind:'SQL',raw,body:raw,time:now.getTime(),file:id+'.sql',...extra}
}
const rows=[
 row('a','选课明细','select * from DW.students join dim.courses using (id)',{star:true,tags:['教务','月报']}),
 row('b','分院汇总','insert into ads.report select * from dw.students join DIM.courses using(id)',{time:new Date(2026,11,18,0).getTime()}),
 row('c','说明','详见分院汇总的选课明细',{kind:'MD',time:new Date(2026,11,17,23,59).getTime(),modified:now.getTime()+1,tags:['月报']}),
 row('d','学生结构',"create table dw.students(id int) comment='在校人员';"),
 row('e','临时数据','select * from T;',{body:'select * from T; -- 格式化版本'})
]
const map=catalog(rows)
const index=catalogIndex(rows,map)
function find(f,sort='auto'){
 return findDocuments(index,criteria(f),sort,now).hits.map(h=>h.doc.row.id)
}

test('multi-token searches include tag, table comment and formatted body',()=>{
 assert.deepEqual(find({q:'  #教务  在校人员    DIM.COURSES '}),['a'])
 assert.deepEqual(find({q:'选课明细'}),['a','c'])
 assert.deepEqual(find({q:'格式化版本'}),['e'])
 assert.deepEqual(find({q:'无此内容'}),[])
 assert.equal(find({q:'DW.Stu'}).length,2)
 assert.deepEqual(find({q:'select',kind:'DDL'}),[])
})

test('stack filters, distinguish table usage from DDL and include cross-schema references',()=>{
 assert.deepEqual(find({schema:'@dw',kind:'SQL',untagged:true}),['b'])
 assert.deepEqual(find({ref:'dw.students',role:'sql'}),['a','b'])
 assert.deepEqual(find({ref:'dw.students',role:'docs'}),['d'])
 assert.deepEqual(find({tag:'月报',star:true}),['a'])
 assert.deepEqual(find({schema:'@'}),['e'])
 assert.deepEqual(find({days:7}),['a','e','b'])
 assert.deepEqual(find({days:1}),['a','e'])
 assert.equal(find({},'modified')[0],'c')
})

test('grouping is disjoint, with write table preferred over read tables',()=>{
 const hits=findDocuments(index,{ddl:'include'}).hits
 for(const mode of ['tag','date','schema','type','split','none']){
  const grouped=groupDocuments(hits,mode,'auto',now)
  assert.equal(grouped.reduce((n,g)=>n+g.items.length,0),rows.length)
  if(mode==='schema')assert.deepEqual(grouped.find(g=>g.name==='ads').items.map(h=>h.doc.row.id),['b'])
 }
 assert.equal(groupDocuments(hits,'tag').find(g=>g.name==='#教务').items.length,1)
})
test('overlapping reference tables count each tagged document once',()=>{
 const hints=tagSuggestions(rows[1],map)
 assert.equal(hints.length,2)
 assert.ok(hints.every(h=>h.count===1))
 assert.deepEqual(tagSuggestions(rows[0],map),[])
 assert.deepEqual(tagSuggestions(rows[4],map),[])
 assert.equal(rows[1].tags,undefined)
})
test('editing and clearing overrides refresh the catalog without serializing cached results',()=>{
 const r=row('r','查询','select * from before_table',{__baseAnalysis:{}})
 const patched=catalog([r],{r:{upstream:['other'],downstream:['out']}})
 assert.equal(patched.get('out').up.size,1)
 assert.equal(Object.hasOwn(r,'__baseAnalysis'),false)
 assert.equal(catalog([r]).has('before_table'),true)
 r.raw='select * from next_table'
 assert.equal(catalog([r]).has('next_table'),true)
})
test('large libraries return the full result set before rendering is capped',()=>{
 const docs=Array.from({length:5000},(_,n)=>row(String(n),'月报 '+n,'一段正文',{kind:'MD',tags:[n%2?'月报':'日报']}))
 const idx=catalogIndex(docs,new Map())
 const result=findDocuments(idx,{tag:'月报',q:'月报 正文'},'name')
 assert.equal(result.hits.length,2500)
 assert.equal(result.hits[10].doc.row.name,'月报 21')
})
test('definitions are opt-in SQL, with old DDL bookmarks still scoped to definitions',()=>{
 assert.deepEqual(kinds,['SQL','MD','HTML','JSON'])
 assert.ok(isDDL(rows[3]))
 assert.deepEqual(find({kind:'SQL'}),['a','e','b'])
 assert.deepEqual(find({q:'学生结构'}),[])
 assert.deepEqual(find({kind:'SQL',ddl:'include'}),['a','d','e','b'])
 assert.deepEqual(find({kind:'DDL'}),['d'])
 assert.deepEqual(find({ddl:'only'}),['d'])
 assert.deepEqual(find({ddl:'include',untagged:true}),['e','b'])
 const hits=findDocuments(index,{ddl:'include'}).hits
 const groups=groupDocuments(hits,'type')
 assert.equal(groups.length,2)
 assert.equal(groups.find(g=>g.key==='SQL').items.length,4)
 assert.deepEqual(groupDocuments(hits,'tag').find(g=>g.name==='未打标签').items.map(h=>h.doc.row.id),['e','b'])
})
test('hidden definitions still enrich queries without surfacing old tags or suggestions',()=>{
 const ddl=row('d','定义','CREATE TABLE dw.stu(id int)',{ddl:true,star:true,tags:['旧标签']})
 const query=row('q','查询','select * from dw.stu')
 const another=row('x','另一个查询','select count(*) from dw.stu',{tags:['有用']})
 const all=[ddl,query,another]
 const tables=catalog(all),idx=catalogIndex(all,tables)
 assert.equal(tables.get('dw.stu').docs.has(ddl),true)
 assert.equal(findDocuments(idx,{star:true}).hits.length,0)
 assert.equal(findDocuments(idx,{star:true,ddl:'include'}).hits.length,1)
 assert.equal(findDocuments(idx,{tag:'旧标签',ddl:'include'}).hits.length,0)
 assert.equal(findDocuments(idx,{q:'#旧标签',ddl:'include'}).hits.length,0)
 assert.deepEqual(tagSuggestions(query,tables).map(t=>t.tag),['有用'])
 assert.deepEqual(tagSuggestions({...ddl,tags:[]},tables),[])
 assert.deepEqual(ddl.tags,['旧标签'])
})
