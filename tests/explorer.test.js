import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {explorer} from '../src/explorer.js'

function fixture(sql){
 const rows=sql.map((raw,i)=>({kind:'SQL',raw,name:'片段 '+i,time:1}))
 const map=catalog(rows),tabs=[...map.values()].map(e=>e.name).reverse(),state={}
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const show=(options={})=>explorer({map,tabs,rows,state,esc,icon:()=>'',date:()=>'',mode:'数据血缘',...options})
 return {map,tabs,state,show}
}

test('匹配表名、两列及码表信息时保留原字段位置',()=>{
 const {map,show,state}=fixture([
  'select * from db.people',
  "create table db.people (uid int, department varchar(32), status char); comment on table db.people is '人员'; comment on column db.people.department is '院系';"
 ])
 const status=map.get('db.people').fields[2]
 status.bookName='人员状态'
 status.enums=[{value:'01',label:'在职'}]
 const options={mode:'数据字典',q:'人员   院系 STATUS 在职'}
 const first=show(options)
 assert.match(first,/匹配字段 <small>2 \/ 3/)
 assert.match(first,/data-enum="1"/)
 assert.match(first,/data-enum="2"/)
 assert.doesNotMatch(first,/data-enum="0"/)
 state.act('fields')
 assert.match(show(options),/data-enum="0"/)
 assert.match(show({q:'人员状态 01'}),/匹配字段 · status/)
 assert.match(show({q:'人员 院系 销售额'}),/没有匹配的结果/)
})

test('不同库同名表各自展示，表和边跳转仍映射原始索引',()=>{
 const {map,tabs,show,state}=fixture([
  'insert into prod.dw.people select * from ods.people',
  'insert into prod.dw.people select * from ods.changes',
  'select * from local_table'
 ])
 const table='prod.dw.people'
 const first=show({table})
 assert.match(first,/未指定库/)
 assert.match(first,/title="prod.dw"/)
 assert.match(first,/title="ods"/)
 assert.match(first,new RegExp('data-edge="'+tabs.indexOf('ods.people')+'" data-focus="'+tabs.indexOf(table)+'"'))
 const matched=show({table,edge:'ods.people'})
 assert.match(matched,/id="clearEdge"/)
 assert.match(matched,/data-doc="0"/)
 assert.doesNotMatch(matched,/data-doc="1"/)
 state.act('all')
 assert.doesNotMatch(show({table}),/class="card/)
 state.reveal=true
 assert.match(show({table}),/aria-current="true"/)
 state.act('all')
 assert.equal(show({table}).match(/class="card/g).length,map.size)
})

test('大目录分页，直接定位自动展示所选表所在页',()=>{
 const {show,state,tabs}=fixture(Array.from({length:125},(_,i)=>'select * from dw.t'+i))
 assert.equal(show().match(/class="card/g).length,60)
 state.act('next-0')
 assert.match(show(),/data-target="60"/)
 const onLast=show({table:tabs[124]})
 assert.equal(onLast.match(/class="card/g).length,5)
 assert.match(onLast,/aria-current="true" data-view="数据血缘" data-target="124"/)
 state.act('toggle-0')
 assert.doesNotMatch(show({table:tabs[124]}),/class="card/)
})

test('目录和字段展示转义用户内容',()=>{
 const {show}=fixture(["create table dw.t (id int); comment on column dw.t.id is '<script>x</script>'; comment on table dw.t is '<img src=x>';"])
 const html=show({q:'script',mode:'数据字典'})
 assert.doesNotMatch(html,/<img|<script>/)
 assert.match(html,/&lt;script&gt;/)
 assert.match(html,/&lt;img/)
})

test('表名与列名同时匹配时仍展示字段，精确列优先于部分列',()=>{
 const {show,state}=fixture([
  "create table dw.status (old_status int, status int, remark int)",
  "create table dw.logs (old_status int)"
 ])
 const options={mode:'数据字典',q:'status'}
 const html=show(options)
 assert.equal(state.current,'dw.status')
 assert.equal(state.field,1)
 assert.match(html,/data-column="1" class="matchedField" aria-current="true"/)
 assert.match(html,/<mark>status<\/mark>/)
 assert.doesNotMatch(html,/data-enum="2"/)
 state.act('fields')
 const full=show(options)
 assert.match(full,/data-column="1" class="matchedField" aria-current="true"/)
 assert.match(full,/data-enum="2"/)
})

test('按照原始列索引打开列表指定的命中项，显示全部字段和本表搜索不串表',()=>{
 const {show,state}=fixture(['create table dw.person (org_name text,id int, org_id int, org_code text)'])
 const options={mode:'数据字典',q:'org'}
 state.restore={field:3}
 const html=show(options)
 assert.match(html,/data-column="3" class="matchedField" aria-current="true"/)
 assert.doesNotMatch(html,/data-enum="1"/)
 state.act('fields')
 assert.match(show(options),/data-column="3" class="matchedField" aria-current="true"/)
 state.fieldQuery='person'
 assert.match(show(options),/本表没有匹配字段/)
 state.fieldQuery='org_name'
 assert.match(show(options),/data-column="0" class="matchedField" aria-current="true"/)
 assert.match(show({...options,q:'org_code'}),/data-column="3" class="matchedField" aria-current="true"/)
 assert.equal(state.fieldQuery,'')
})

test('SQL 引用字段只在搜索时补充，来源保留数据集原索引，不提供码表编辑',()=>{
 const {show,map}=fixture([
  'CREATE TABLE dict.user_info (id int)',
  'SELECT a.external_code AS "客户编号" FROM ext.people a'
 ])
 const mode='数据字典'
 assert.doesNotMatch(show({mode}),/ext\.people/)
 for(const q of ['客户编号','EXTERNAL_CODE','"ext"."people"."external_code"']){
  const html=show({mode,q})
  assert.match(html,/SQL 引用字段/)
  assert.match(html,/class="fieldSource" data-doc="1"/)
  assert.doesNotMatch(html,/data-enum=|data-importbook=/)
 }
 assert.deepEqual(map.get('ext.people').fields,[])
})

test('码表末尾命中值移到可见区，保留字段原索引，转义枚举文本',()=>{
 const {show,map}=fixture(['CREATE TABLE dw.t (id int, state text)'])
 const f=map.get('dw.t').fields[1]
 f.bookName='学籍码表'
 f.enums=[...Array.from({length:60},(_,i)=>({value:String(i),label:'历史类别'+i})),{value:'0001',label:'<img>在读'}]
 const result=show({mode:'数据字典',q:'在读'})
 assert.match(result,/data-enum="1"/)
 assert.match(result,/<small>0001 · &lt;img&gt;<mark>在读<\/mark>/)
 assert.doesNotMatch(result,/<img>/)
})
