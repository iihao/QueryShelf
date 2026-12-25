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
