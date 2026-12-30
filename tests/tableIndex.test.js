import assert from 'node:assert/strict'
import test from 'node:test'
import {catalog} from '../src/catalog.js'
import {tablesPage} from '../src/views.js'

function directory(map){
 const tabs=[...map.values()].map(e=>e.name).reverse()
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 return (state={},q='')=>tablesPage({map,tabs,q,state,esc,icon:()=>''})
}
const show=directory(catalog([
 'select * from DW.students join report.v on 1=1',
 'select * from report.v',
 'select * from scratch',
 'create table dw.students (student_id int, dept_code varchar(20)); comment on column dw.students.dept_code is \'学院代码\'; comment on table dw.students is \'学生档案\';'
].map(raw=>({raw,kind:'SQL'}))))
const targets=html=>[...html.matchAll(/class="tableLink" data-view="数据血缘" data-target="(\d+)"/g)].map(m=>Number(m[1]))

test('table directory filters schema, dictionary and missing schema independently',()=>{
 assert.deepEqual(targets(show({schema:'.dw',status:'dict'})),[2])
 assert.deepEqual(targets(show({schema:'.'})),[1])
 assert.equal(targets(show({status:'missing'})).length,2)
 assert.match(show({schema:'.dw',status:'missing'}),/没有匹配的数据表/)
 assert.match(show({schema:'.dw',status:'missing'}),/data-table-reset/)
 assert.match(show(),/data-rename="dw.students"/)
})

test('keywords can match different columns and Chinese dictionary comments',()=>{
 const hits=show({},'  学生档案   STUDENT_ID 学院 ')
 assert.deepEqual(targets(hits),[2])
 assert.match(hits,/class="fieldHit" data-view="数据字典" data-target="2"/)
 assert.match(hits,/学院代码/)
 assert.deepEqual(targets(show({},'report 学院')),[])
})

test('field links carry original column indices even when an exact match ranks ahead of a substring',()=>{
 const list=directory(catalog([
  {kind:'SQL',raw:'CREATE TABLE db.alpha (old_dept_code VARCHAR(8))'},
  {kind:'SQL',raw:'CREATE TABLE db.zeta (id INT, old_dept_code INT, dept_code INT, dept_code_2 INT, dept_code_3 INT, dept_code_4 INT)'}
 ]))
 const html=list({},'dept_code')
 assert.deepEqual(targets(html),[1,0])
 assert.deepEqual(targets(list({sort:'name'},'dept_code')),[0,1])
 const first=html.split('</tbody>')[0]
 const fields=[...first.matchAll(/class="fieldHit" data-view="数据字典" data-target="1" data-field="(\d+)"/g)]
 assert.equal(fields.length,3)
 assert.equal(fields[0][1],'2')
 assert.match(first,/class="dictLink" data-view="数据字典" data-target="1" data-field="2"/)
 assert.match(first,/class="moreHits" data-view="数据字典" data-target="1" data-field="2">查看全部 5 个匹配字段/)
 assert.match(first,/<mark>dept_code<\/mark>/)
 assert.doesNotMatch(list(),/data-field=/)
})

test('qualified field and enum searches link to the same dictionary index',()=>{
 const map=catalog([{kind:'SQL',raw:'CREATE TABLE app.people (id INT, state VARCHAR(2))'}])
 const state=map.get('app.people').fields[1]
 state.bookName='人员状态'
 state.enums=[{value:'01',label:'在岗'}]
 const list=directory(map)
 for(const q of ['"app"."people"."state"','人员状态','在岗']){
  const html=list({},q)
  assert.match(html,/class="fieldHit" data-view="数据字典" data-target="0" data-field="1"/,q)
  assert.match(html,/class="dictLink" data-view="数据字典" data-target="0" data-field="1"/,q)
 }
 assert.match(list({},'在岗'),/<mark>在岗<\/mark>/)
})

test('observed fields retain missing-dictionary status and are individually navigable',()=>{
 const list=directory(catalog([{kind:'SQL',name:'系统清单',id:'ids',raw:'SELECT s.system_id, s.system_name FROM app.systems s'}]))
 const html=list({status:'missing'},'system_name')
 assert.match(html,/SQL 引用字段/)
 assert.match(html,/class="fieldHit" data-view="数据字典" data-target="0" data-field="\d+"/)
 assert.match(html,/无字典/)
 assert.doesNotMatch(html,/class="dictLink"/)
 assert.deepEqual(targets(list({status:'dict'},'system_name')),[])
 assert.doesNotMatch(list(),/SQL 引用字段/)
})

test('pagination limits DOM size and preserves targets after ranking',()=>{
 assert.equal(targets(show())[0],2)
 assert.equal(targets(show({sort:'refs'}))[0],0)
 const large=directory(catalog(Array.from({length:110},(_,n)=>({kind:'SQL',raw:'SELECT * FROM src.table_'+n}))))
 assert.equal(targets(large()).length,50)
 assert.match(large(),/data-table-page="2"/)
 assert.equal(targets(large({page:99})).length,10)
 assert.equal(new Set([1,2,3].flatMap(page=>targets(large({page})))).size,110)
})

test('field results count the complete filtered set and page by table without losing field targets',()=>{
 const map=catalog(Array.from({length:51},(_,i)=>({kind:'SQL',raw:'CREATE TABLE hr.staff_'+i+'(id INT, email TEXT, work_email TEXT)'})))
 const html=directory(map)({page:2,schema:'.hr'},'email')
 assert.match(html,/102 个字段/)
 assert.deepEqual(targets(html),[50])
 assert.deepEqual([...html.matchAll(/class="fieldHit" data-view="数据字典" data-target="50" data-field="(\d+)"/g)].map(m=>m[1]),['1','2'])
})

test('table names, schema labels and field comments are escaped',()=>{
 const html=directory(new Map([['x',{name:'a"<x>.b',docs:new Set([1]),sql:new Set(),up:new Map(),down:new Map(),fields:[{name:'id',comment:'<img src="x">'}]}]]))({},'img')
 assert.doesNotMatch(html,/<img|<x>/)
 assert.match(html,/&lt;img/)
})
