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

test('pagination limits DOM size and preserves targets after ranking',()=>{
 assert.equal(targets(show())[0],2)
 assert.equal(targets(show({sort:'refs'}))[0],0)
 const large=directory(catalog(Array.from({length:110},(_,n)=>({kind:'SQL',raw:'SELECT * FROM src.table_'+n}))))
 assert.equal(targets(large()).length,50)
 assert.match(large(),/data-table-page="2"/)
 assert.equal(targets(large({page:99})).length,10)
 assert.equal(new Set([1,2,3].flatMap(page=>targets(large({page})))).size,110)
})

test('table names, schema labels and field comments are escaped',()=>{
 const html=directory(new Map([['x',{name:'a"<x>.b',docs:new Set([1]),sql:new Set(),up:new Map(),down:new Map(),fields:[{name:'id',comment:'<img src="x">'}]}]]))({},'img')
 assert.doesNotMatch(html,/<img|<x>/)
 assert.match(html,/&lt;img/)
})
