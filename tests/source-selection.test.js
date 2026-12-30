import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {tablesPage,explorer} from '../src/views.js'
import {selectedSources,updateSelection} from '../src/sourceSelection.js'
import {createShelf} from '../src/shelf.js'

const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const icon=()=>''

function fixture(raw){
 const rows=raw.map((text,i)=>({kind:'SQL',name:'数据集'+i,raw:text,body:text,id:String(i),time:i}))
 const map=catalog(rows),tabs=[...map.values()].map(t=>t.name).reverse(),state={}
 const bar={querySelector:()=>({})}
 const root={querySelector:()=>bar,querySelectorAll:()=>[]}
 const pick=(sourcePick,checked=true)=>updateSelection(root,state.selection,{dataset:{sourcePick},checked})
 const clear=()=>updateSelection(root,state.selection)
 const show=(q='',table='')=>explorer({map,tabs,rows,state,mode:'数据字典',table,q,esc,icon,date:()=>''})
 const list=(q='')=>tablesPage({map,tabs,state,q,esc,icon})
 const chosen=()=>selectedSources(state.selection)
 return {rows,map,state,pick,clear,bar,chosen,show,list}
}

test('表目录跨搜索和分页保留完整表名，排除已 DROP 的表并清理失效选择',()=>{
 const {map,list,state,pick,clear,bar,chosen}=fixture(Array.from({length:54},(_,i)=>'CREATE TABLE dw.t_'+i+' (id INT)'))
 assert.match(list(),/data-source-pick="dw.t_0"/)
 pick('dw.t_0')
 assert.equal(bar.hidden,false)
 state.page=2
 assert.match(list(),/data-source-pick="dw.t_53"/)
 pick('dw.t_53')
 assert.deepEqual(chosen(),{tables:['dw.t_0','dw.t_53']})
 assert.match(list('t_53'),/已选 <b>2/)
 assert.match(list('t_53'),/data-source-pick="dw.t_53"[^>]* checked/)
 assert.match(list('不存在'),/data-source-action="add"/)
 map.get('dw.t_0').dropped=true
 assert.doesNotMatch(list('t_0'),/data-source-pick="dw.t_0"/)
 assert.deepEqual(chosen(),{tables:['dw.t_53']})
 clear()
 assert.equal(bar.hidden,true)
 assert.deepEqual(chosen(),{tables:[]})
})

test('字典内按需勾选字段，搜索后保留选择，切换同名表不沿用其他表的字段',()=>{
 const {show,pick,chosen,state}=fixture(['CREATE TABLE dw.people (id INT, dept_id INT, name TEXT)','CREATE TABLE ods.people (id INT, name TEXT)'])
 const html=show('','dw.people')
 const id=html.match(/data-target="(\d+)" title="dw.people/)[1]
 assert.ok(html.includes('data-addtable="'+id+'"'))
 assert.ok(html.includes('data-writetable="'+id+'"'))
 pick('dept_id')
 state.fieldQuery='name'
 assert.doesNotMatch(show('','dw.people'),/data-source-pick="dept_id"/)
 pick('name')
 assert.deepEqual(chosen(),{tables:['dw.people'],fields:[{table:'dw.people',name:'dept_id'},{table:'dw.people',name:'name'}]})
 assert.match(show('','ods.people'),/class="sourceChoices" hidden/)
 assert.deepEqual(chosen(),{tables:['ods.people'],fields:[]})
})

test('引用字段只带入物理名，字段名经过 HTML 转义，选择中不包含 SQL 正文',()=>{
 const {show,pick,chosen}=fixture(['SELECT a.staff_no AS "工号" FROM app.staff a','CREATE TABLE dw.info ("id<code>" INT)'])
 assert.match(show('工号'),/data-source-pick="staff_no"/)
 pick('staff_no')
 assert.deepEqual(chosen(),{tables:['app.staff'],fields:[{table:'app.staff',name:'staff_no'}]})
 assert.match(show('','dw.info'),/data-source-pick="id&lt;code&gt;"/)
})

test('批量引用只带入可复用的查询，混合选择保留原有标签操作',()=>{
 const {rows,map}=fixture(['SELECT * FROM ods.a','SELECT * FROM ods.b','DELETE FROM ods.a','CREATE TABLE ods.a (id INT)'])
 rows.push({id:'md',kind:'MD',name:'笔记',raw:'hello',body:'hello',time:10})
 const elements=new Map()
 const $=s=>{if(!elements.has(s))elements.set(s,{});return elements.get(s)}
 const shelf=createShelf({$,esc,icon,badge:()=>'',toast:()=>{},send:()=>assert.fail('不应发送')})
 shelf.refresh(rows,map)
 shelf.prepare()
 const click=(shelfAction,open)=>shelf.click({dataset:{shelf:shelfAction}},false,open)
 click('multi')
 assert.match(shelf.list().html,/data-shelf="datasets"[^>]* disabled/)
 click('all')
 assert.deepEqual(shelf.selectedDatasets().map(row=>row.id).sort(),['0','1'])
 assert.match(shelf.list().html,/加入 AI · 2/)
 click('label',items=>assert.deepEqual(items.map(row=>row.id).sort(),['0','1','2','md']))
 click('multi')
 assert.deepEqual(shelf.selectedDatasets(),[])
})
