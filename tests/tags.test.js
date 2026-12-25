import assert from 'node:assert/strict'
import test from 'node:test'
import {parseTags,previewTagEdits,tagEditor,tagsFor} from '../src/tags.js'

const rows=[
 {id:'a',name:'年度汇总',group:'report',tags:['年度','SQL']},
 {id:'b',name:'月度汇总',group:'report',tags:['月度','SQL']},
 {id:'c',name:'未标记'}
]
test('batch preview excludes unchanged rows and checks each resulting tag count',()=>{
 const full={name:'满额',tags:Array.from({length:50},(_,i)=>String(i))}
 const add=new Set(parseTags('sql，SQL', ['SQL']))
 assert.deepEqual(previewTagEdits(rows,add,new Set()),{changed:1,overflow:null})
 assert.deepEqual(previewTagEdits([rows[2],full],add,new Set()),{changed:2,overflow:full})
 assert.deepEqual(previewTagEdits([full],add,new Set(['49'])),{changed:1,overflow:null})
 assert.equal(full.tags.length,50)
})

// Stub only the DOM interface used by this dialog. Tests exercise the exact
// messages handed to the native host without opening anyone's library.
function panel(){
 const elements=new Map(),sent=[]
 const $=selector=>{
  if(!elements.has(selector))elements.set(selector,{
   value:'',classList:{toggle(){}},setAttribute(){},focus(){},
   showModal(){this.open=true},close(){this.open=false}
  })
  return elements.get(selector)
 }
 const ui=tagEditor({$,send:(op,data)=>sent.push({op,...data}),esc:x=>x,toast(){}})
 return {ui,$,sent}
}
test('manual batch sends only selected ids and explicit deltas, and preserves edits on failure',()=>{
 const {ui,$,sent}=panel()
 ui.openBatch([rows[0],rows[2]],rows)
 $('#tagInput').value='月度，新标签，新标签'
 $('#tagAdd').onclick()
 $('#tagOptions').onclick({target:{closest:()=>({dataset:{removeTag:0}})}})
 $('#tagSave').onclick()
 assert.deepEqual(sent[0],{op:'tags',ids:['a','c'],add:['月度','新标签'],remove:['SQL']})
 assert.equal(ui.finish('保存失败'),false)
 assert.equal($('#tagEditor').open,true)
 assert.equal($('#tagMessage').textContent,'保存失败')
 $('#tagSave').onclick()
 assert.deepEqual(sent[1],sent[0])
 assert.equal(ui.finish(),true)
 assert.equal($('#tagEditor').open,false)
 assert.deepEqual(rows[0].tags,['年度','SQL'])
 assert.equal(rows[2].tags,undefined)
})
test('split siblings are opt-in and receive only the current edits',()=>{
 const {ui,$,sent}=panel()
 ui.open(rows[0],rows)
 assert.equal($('#tagGroup').checked,false)
 $('#tagGroup').checked=true
 $('#tagInput').value='报表'
 $('#tagSave').onclick()
 assert.deepEqual(sent[0],{op:'tags',ids:['a','b'],add:['报表'],remove:[]})
 assert.equal(ui.finish(),false)
 ui.open(rows[1],rows)
 $('#tagInput').value='仅本条'
 $('#tagSave').onclick()
 assert.deepEqual(sent[1],{op:'tags',ids:['b'],add:['仅本条'],remove:[]})
})
test('suggested tags are only committed when the user saves',()=>{
 const {ui,$,sent}=panel()
 ui.open(rows[2],rows,'月度')
 assert.match($('#tagPicked').innerHTML,/月度/)
 assert.deepEqual(sent,[])
 $('#tagCancel').onclick()
 assert.deepEqual(sent,[])
 ui.open(rows[2],rows,'月度')
 $('#tagSave').onclick()
 assert.deepEqual(sent,[{op:'tags',ids:['c'],add:['月度'],remove:[]}])
})
test('DDL is skipped by direct, batch and split group tag operations',()=>{
 const ddl={id:'d',kind:'SQL',ddl:true,group:'report',tags:['旧标签']}
 const old={id:'old',kind:'SQL',analysis:{defs:[{}]},group:'report'}
 const all=[...rows,ddl,old]
 assert.deepEqual(tagsFor(all),tagsFor(rows))
 assert.equal(previewTagEdits(all,new Set(['新标签']),new Set()).changed,rows.length)
 const {ui,$,sent}=panel()
 ui.open(ddl,all)
 assert.ok(!$('#tagEditor').open)
 ui.open(rows[0],all)
 $('#tagGroup').checked=true
 $('#tagInput').value='新标签'
 $('#tagSave').onclick()
 assert.deepEqual(sent[0].ids,['a','b'])
 ui.finish()
 ui.openBatch(all,all)
 $('#tagInput').value='新标签'
 $('#tagSave').onclick()
 assert.deepEqual(sent[1].ids,['a','b','c'])
 assert.deepEqual(ddl.tags,['旧标签'])
})
