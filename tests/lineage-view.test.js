import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {createLineageView} from '../src/lineageView.js'

const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function fixture(){
 const sql='insert into dw.output select * from ods.source'
 const rows=[
  {id:'auto',kind:'SQL',name:'学院成绩汇总'.repeat(30)+'"<em>',raw:sql},
  {id:'manual',kind:'SQL',name:'手工补录',raw:sql},
  {id:'directive',kind:'SQL',name:'注释补录',raw:'-- @upstream: ods.source\n'+sql}
 ]
 const lineage={manual:{upstream:['ods.source']}},map=catalog(rows,lineage)
 const entry=map.get('dw.output'),tabs=['ods.source',entry.name]
 const diagram=createLineageView({esc,icon:n=>'<i data-icon="'+n+'"></i>',date:()=>'12/28 16:49'})
 const show=()=>diagram.graph({tree:'',entry,map,tabs,rows,lineage,q:'',match:''})
 return {show,diagram,rows}
}

test('血缘记录的解析来源、日期、箭头与长标题分开，整行仅有一个跳转按钮',()=>{
 const {show,rows}=fixture()
 const buttons=show().match(/<button class="dataset"[^>]*>.*?<\/button>/g)
 assert.equal(buttons.length,3)
 for(const [i,mode] of ['自动解析','手动指定','注释指令'].entries()){
  const button=buttons.find(s=>s.includes('data-doc="'+i+'"'))
  assert.ok(button.includes('data-focus="1"'))
  assert.ok(button.includes('title="'+esc(rows[i].name)+'"'))
  assert.ok(button.includes('<span class="lnRecordName">'+esc(rows[i].name)+'</span>'))
  assert.ok(button.includes('<span class="lnMode">'+mode+'</span><time>12/28 16:49</time></small><i data-icon="chevron-right">'))
  assert.doesNotMatch(button,/<em\b|<button.*<button/)
 }
})

test('恢复血缘图时目录和详情按钮的状态与实际内容一致',()=>{
 const {show,diagram}=fixture()
 const initial=show()
 assert.match(initial,/data-graph="directory"[^>]+aria-label="打开表目录"[^>]+aria-pressed="false"/)
 assert.match(initial,/data-graph="details"[^>]+aria-label="收起详情"[^>]+aria-expanded="true"/)
 diagram.restore({...diagram.snapshot(),details:false,tree:true})
 const restored=show()
 assert.match(restored,/data-graph="directory"[^>]+aria-label="收起表目录"[^>]+aria-pressed="true"/)
 assert.match(restored,/data-graph="details"[^>]+aria-label="展开详情"[^>]+aria-expanded="false"/)
 assert.doesNotMatch(restored,/class="lnRecords"/)
})
