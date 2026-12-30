import test from 'node:test'
import assert from 'node:assert/strict'
import {catalogSearch} from '../src/catalogSearch.js'

const people={name:'ods.campus.people',chineseName:'员工名册',fields:[
 {name:'prev_staff_code',comment:'原工号'},
 {name:'staff_code',comment:'工号'},
 {name:'staff_code_source',comment:'系统'.repeat(64)+'人事来源'},
 {name:'state',type:'varchar',bookName:'人员状态',enums:[{value:'101',label:'实习'},{value:'01',label:'在岗'}]}
]}

test('handles quoted full paths, short paths, mixed case and keyword combinations',()=>{
 const other={...people,name:'dw.people'}
 for(const q of ['"ods" . "campus" . "people" . "STAFF_CODE"','[ods].[campus].[people].[staff_code]','campus.people.staff_code']){
  const find=catalogSearch(q)
  assert.deepEqual(find.match(people).hits,[1,2,0])
  assert.equal(find.match(other),null)
 }
 for(const q of ['people.staff_code','员工名册 staffCode','员工名册　ＳＴＡＦＦ＿ＣＯＤＥ','工号']){
  assert.equal(catalogSearch(q).match(people).hits[0],1)
 }
 assert.deepEqual(catalogSearch('员工名册  工号  在岗').match(people).hits.sort(),[0,1,3])
 assert.equal(catalogSearch('工号 缺失字段').match(people),null)
 assert.equal(catalogSearch('员工名册').match(people,true),null)
})

test('type, codebook and code hits include the most useful context',()=>{
 for(const q of ['varchar','人员状态','01','在岗']){
  const find=catalogSearch(q)
  assert.deepEqual(find.match(people).hits,[3])
  assert.ok(find.fieldHint(people.fields[3]).includes(q))
 }
 assert.match(catalogSearch('01').fieldHint(people.fields[3]),/01 · 在岗/)
 assert.match(catalogSearch('人事来源').fieldHint(people.fields[2]),/….*人事来源/)
})

test('highlighting treats user input literally and escapes both matching and unmatched pieces',()=>{
 const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const find=catalogSearch('<img .*')
 assert.equal(find.mark('A <img> & .*',esc),'A <mark>&lt;img</mark>&gt; &amp; <mark>.*</mark>')
 assert.equal(catalogSearch('staffCode').mark('staff_code',esc),'<mark>staff_code</mark>')
})
