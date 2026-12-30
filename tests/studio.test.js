import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {explorer} from '../src/explorer.js'
import {studio} from '../src/studio.js'

const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')

// Only the DOM and the native bridge are simulated. Keep the actual catalog,
// ranking, prompt construction, conversation state and issue checks in the loop.
function fixture(t,refBudget=0,{deferSave=false}={}){
 t.mock.timers.enable({apis:['setTimeout','setInterval']})
 const elements=new Map()
 const element=()=>({
  setAttribute(k,v){this[k]=v},value:'',textContent:'',innerHTML:'',dataset:{},classList:{toggle(){}},
  querySelectorAll:()=>[],querySelector:()=>null,removeAttribute(k){delete this[k]},append(){},replaceChildren(){},clientHeight:100,
  showModal(){this.open=true},close(){this.open=false},
  focus(){document.activeElement=this},
  setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},
  click(){if(!this.disabled)return this.onclick()}
 })
 const $=selector=>{
  if(!elements.has(selector))elements.set(selector,element())
  return elements.get(selector)
 }
 globalThis.document={body:element(),createElement:element,querySelectorAll:()=>[]}
 globalThis.getComputedStyle=()=>({lineHeight:'20px'})
 t.after(()=>{delete globalThis.document;delete globalThis.getComputedStyle})
 $('#compactContext').checked=$('#stream').checked=true
 $('#dialect').value='Vertica'

 const padding=Array.from({length:45},(_,i)=>'spare_'+i+' int').join(', ')
 const rows=[
  'CREATE TABLE school.pupils (pupil_id int PRIMARY KEY, '+padding+', status char(2), archived_metric int)',
  'CREATE TABLE warehouse.parcels (parcel_id int PRIMARY KEY, weight int)'
 ].map((raw,i)=>({id:String(i),name:'DDL '+i,raw,kind:'SQL'}))
 const map=catalog(rows)
 map.get('school.pupils').fields.find(f=>f.name==='status').enums=[{value:'01',label:'在读'}]
 const requests=[],drafts=[]
 const ai=studio({$,esc,library:()=>({map,rows,rules:[]}),isPage:()=>true,
  showPage(view){ai.setView(view);ai.enter()},
  send(kind,data){
   if(kind==='draft'){drafts.push(structuredClone(data.value));if(!deferSave)ai.receive('draftSaved',data.seq)}
   else if(kind==='generate')requests.push(data)
   else assert.ok(['saveFeedback','stop'].includes(kind),kind)
  }
 })
 ai.receive('settings',{url:'https://studio.invalid/v1',model:'test',refBudget})
 const input=(selector,value)=>{$(selector).value=value;$(selector).oninput()}
 const generate=async()=>{
  const count=requests.length
  await $('#generate').click()
  assert.equal(requests.length,count+1)
  return JSON.parse(requests.at(-1).prompt)
 }
 const reply=(value,kind='generated')=>ai.receive('generation',{token:requests.at(-1).token,kind,value})
 return {$,ai,input,requests,generate,reply,map,rows,drafts}
}
const tables=prompt=>prompt.参考资料.filter(r=>r.类别==='表结构')
const datasets=prompt=>prompt.参考资料.filter(r=>r.类别==='已有数据集')

function datasetFixture(t,budget=0){
 const f=fixture(t,budget)
 f.rows.push(
  {kind:'SQL',name:'上游数据源接入情况',id:'up',tags:['平台接入'],raw:'SELECT app_id, count(*) AS source_count FROM ops.sources GROUP BY app_id'},
  {kind:'SQL',name:'下游数据订阅情况',id:'down',tags:['开放资产'],raw:'SELECT app_id, count(*) AS sub_count FROM ops.subscriptions GROUP BY app_id'}
 )
 const updated=catalog(f.rows)
 for(const [key,entry] of updated)if(!f.map.has(key))f.map.set(key,entry)
 f.ai.refreshReferences()
 const pick=(ref,checked=true)=>f.$('#refList').onchange({target:{dataset:{ref},checked}})
 return {...f,pick}
}

test('缺少物理表字典时，优先展示点名数据集并允许重点、排除和恢复',async t=>{
 const {$,input,generate,reply}=datasetFixture(t)
 input('#request','把「上游数据源接入情况」和「下游数据订阅情况」通过 app_id 关联')
 t.mock.timers.tick(150)
 assert.match($('#references').innerHTML,/相关数据集/)
 assert.match($('#cacheStatus').textContent,/2 数据集/)
 assert.doesNotMatch($('#notice').textContent,/暂无/)
 const action=refAct=>{
  const row=$('#references').innerHTML.split('<div class="reference').find(row=>row.includes('title="上游数据源接入情况"'))
  const id=row?.match(new RegExp('data-ref-act="'+refAct+'" data-i="(\\d+)"'))?.[1]
  assert.ok(id,'缺少操作 '+refAct)
  $('#references').onclick({target:{closest:()=>({dataset:{refAct,i:id}})}})
 }
 const sent=async()=>{
  const result=datasets(await generate())
  reply('模拟停止','aiError')
  return result
 }
 const up=refs=>refs.find(r=>r.名称==='上游数据源接入情况')
 const matched=await sent()
 assert.equal(matched.length,2)
 assert.match(up(matched).内容,/ops\.sources/i)
 assert.equal(up(matched).重点关注,true)
 action('focus')
 assert.match($('#references').innerHTML,/重点关注.*上游数据源接入情况/)
 action('unfocus')
 action('exclude')
 assert.equal(up(await sent()),undefined)
 assert.match($('#references').innerHTML,/已排除/)
 action('include')
 assert.ok(up(await sent()))
})

test('重点选择支持按标签和 SQL 搜索、跨页勾选、取消与重置，空需求时也显示已选数据集',async t=>{
 const {$,input,pick,generate,reply}=datasetFixture(t)
 $('#addRef').click()
 assert.equal($('#refDatasets')['aria-pressed'],'true')
 assert.doesNotMatch($('#refList').innerHTML,/DDL/)
 input('#refSearch','平台接入')
 assert.match($('#refList').innerHTML,/上游数据源接入情况/)
 assert.doesNotMatch($('#refList').innerHTML,/下游数据订阅情况/)
 pick('up')
 input('#refSearch','OPS.SUBSCRIPTIONS')
 assert.match($('#refList').innerHTML,/下游数据订阅情况/)
 pick('down')
 $('#refTables').click()
 assert.match($('#refList').innerHTML,/warehouse\.parcels/)
 pick('warehouse.parcels')
 assert.match($('#refCount').textContent,/2 个数据集 · 1 张表/)
 $('#refDatasets').click()
 assert.match($('#refList').innerHTML,/data-ref="down" checked/)
 pick('down',false)
 $('#refSave').click()
 assert.match($('#references').innerHTML,/重点关注.*上游数据源接入情况/)
 $('#addRef').click()
 pick('up',false)
 $('#refCancel').click()
 input('#request','列出包裹重量')
 const prompt=await generate()
 assert.ok(datasets(prompt).some(r=>r.名称==='上游数据源接入情况'&&r.重点关注))
 assert.ok(tables(prompt).some(r=>r.内容.includes('warehouse.parcels')&&r.重点关注))
 reply('模拟停止','aiError')
 await $('#newChat').click()
 $('#addRef').click()
 assert.match($('#refCount').textContent,/0 个数据集 · 0 张表/)
})

test('重点数据集超过参考上限时明确提示，资料库刷新时清理失效选择',async t=>{
 const {$,ai,input,rows,pick,generate,reply}=datasetFixture(t,1)
 $('#addRef').click()
 pick('up')
 $('#refSave').click()
 input('#request','统计总数')
 assert.equal(datasets(await generate()).length,0)
 assert.match($('#notice').textContent,/1 项重点超出上限/)
 reply('模拟停止','aiError')
 $('#addRef').click()
 rows.splice(rows.findIndex(row=>row.id==='up'),1)
 ai.refreshReferences()
 assert.doesNotMatch($('#refList').innerHTML,/上游数据源接入情况/)
 assert.match($('#refCount').textContent,/0 个数据集/)
 $('#refCancel').click()
 assert.doesNotMatch($('#references').innerHTML,/重点关注/)
})

test('编辑需求后立即生成，发送最新检索结果',async t=>{
 const {$,input,generate}=fixture(t)
 input('#request','统计 warehouse.parcels')
 t.mock.timers.tick(300)
 assert.match($('#references').innerHTML,/warehouse\.parcels/)
 input('#request','统计 school.pupils 中在读人数')
 const prompt=await generate()
 assert.equal(prompt.需求,$('#request').value)
 assert.match(tables(prompt)[0].内容,/school\.pupils[\s\S]*status.*01.*在读/)
 assert.doesNotMatch(tables(prompt)[0].内容,/parcel_id/)
})

test('归档改写保留原 SQL，精简时优先保留宽表末尾已用字段',async t=>{
 const {$,ai,input,generate}=fixture(t,28)
 const original='SELECT p.archived_metric FROM school.pupils p'
 assert.equal(await ai.modify(original,'归档 SQL'),true)
 assert.equal($('#sql').value,original)
 input('#request','改成求和')
 const prompt=await generate()
 assert.equal(prompt.当前SQL,original)
 assert.deepEqual(prompt.前序需求,[])
 const ref=tables(prompt)[0]
 assert.match(ref.内容,/school\.pupils[\s\S]*archived_metric/)
 assert.doesNotMatch(ref.内容,/spare_30/)
 assert.match($('#references').innerHTML,/当前 SQL/)
})

test('手工更换草稿后立即生成，参考与最新 SQL 一致',async t=>{
 const {ai,input,generate}=fixture(t)
 ai.receive('draft',{request:'按数量排序',sql:'SELECT parcel_id FROM warehouse.parcels'})
 const sql='SELECT archived_metric FROM school.pupils'
 input('#sql',sql)
 const prompt=await generate()
 assert.equal(prompt.当前SQL,sql)
 assert.match(tables(prompt)[0].内容,/school\.pupils[\s\S]*archived_metric/)
})

test('生成后能定位错列、码值，填入修改要求只改草稿且不会重复发送',async t=>{
 const {$,input,requests,generate,reply}=fixture(t)
 input('#request','统计 school.pupils 在读人数')
 await generate()
 const sql="SELECT p.ghost FROM school.pupils p\nWHERE p.status='在读'"
 reply(sql)
 assert.equal($('#sqlReview').hidden,false)
 assert.match($('#issueCount').textContent,/2 处/)
 const html=$('#sqlIssues').innerHTML
 assert.match(html,/第 1 行.*p\.ghost/)
 assert.match(html,/第 2 行.*在读.*01/)
 for(const [i,expected] of ['ghost',"'在读'"].entries()){
  assert.ok(html.includes('data-issue="'+i+'"'))
  $('#sqlIssues').onclick({target:{closest:()=>({dataset:{issue:String(i)}})}})
  const editor=$('#sql')
  assert.equal(document.activeElement,editor)
  assert.equal(editor.value.slice(editor.selectionStart,editor.selectionEnd),expected)
 }
 $('#fixIssues').click()
 const instruction=$('#request').value
 assert.match(instruction,/p\.ghost.*在读.*01/)
 assert.equal(document.activeElement,$('#request'))
 $('#fixIssues').click()
 t.mock.timers.tick(500)
 assert.equal($('#request').value,instruction)
 assert.equal(requests.length,1)
 assert.equal($('#sql').value,sql)
 input('#sql',"SELECT p.pupil_id FROM school.pupils p WHERE p.status='01'")
 t.mock.timers.tick(500)
 assert.equal($('#sqlReview').hidden,true)
})

test('关闭精简后恢复原检索片段，排除后不会送入请求',async t=>{
 const {$,input,generate,reply}=fixture(t)
 input('#request','统计 warehouse.parcels 数量')
 const compact=tables(await generate())[0]
 reply('模拟停止','aiError')
 $('#compactContext').checked=false
 $('#compactContext').onchange()
 const original=tables(await generate())[0]
 assert.notEqual(compact.内容,original.内容)
 assert.match(original.内容,/warehouse\.parcels[\s\S]*字段定义/)
 reply('模拟停止','aiError')
 const row=$('#references').innerHTML.match(/warehouse\.parcels.*?data-ref-act="exclude" data-i="(\d+)"/)
 assert.ok(row)
 $('#references').onclick({target:{closest:()=>({dataset:{refAct:'exclude',i:row[1]}})}})
 assert.match($('#references').innerHTML,/已排除/)
 const prompt=await generate()
 assert.ok(prompt.参考资料.every(r=>!r.内容.includes('warehouse.parcels')))
})

test('数据字典入口使用正确的表索引，新建会话并设为重点',async t=>{
 const {$,ai,map,rows,input,generate,requests}=fixture(t)
 const tabs=[...map.values()].map(e=>e.name).reverse()
 const html=explorer({map,tabs,rows,mode:'数据字典',table:'school.pupils',esc,icon:()=>'',date:()=>''})
 const button=html.match(/data-writetable="(\d+)"[^>]*>用此表写 SQL/)
 assert.ok(button)
 ai.receive('draft',{request:'旧需求',sql:'SELECT weight FROM warehouse.parcels'})
 await ai.useTable(tabs[Number(button[1])])
 assert.equal(ai.view(),'write')
 assert.equal($('#sql').value,'')
 assert.equal($('#request').value,'')
 assert.match($('#references').innerHTML,/重点关注.*school\.pupils/)
 assert.equal(requests.length,0)
 input('#request','统计总数')
 const prompt=await generate()
 assert.equal(prompt.当前SQL,undefined)
 assert.equal(tables(prompt)[0].重点关注,true)
 assert.match(tables(prompt)[0].内容,/school\.pupils/)
})

test('合并快速输入，切换会话和退出前保存完整草稿',async t=>{
 const {ai,input,drafts}=fixture(t)
 for(let i=1;i<=20;i++)input('#request','统计'+i)
 assert.equal(drafts.length,0)
 t.mock.timers.tick(210)
 assert.equal(drafts.length,1)
 assert.equal(drafts[0].request,'统计20')
 input('#request','新的需求')
 await ai.modify('SELECT 2','归档')
 assert.equal(drafts[1].request,'新的需求')
 assert.equal(drafts[2].sql,'SELECT 2')
 input('#sql','SELECT 3')
 assert.equal(await ai.flush(),true)
 assert.equal(drafts.at(-1).sql,'SELECT 3')
 t.mock.timers.tick(500)
 assert.equal(drafts.length,4)
})

test('刷新资料库后能使用更新的字典和码表',async t=>{
 const {map,ai,input,generate,reply}=fixture(t)
 input('#request','school.pupils 在读人数')
 assert.match(tables(await generate())[0].内容,/"01"=在读/)
 reply('模拟停止','aiError')
 const field=map.get('school.pupils').fields.find(f=>f.name==='status')
 field.enums=[{label:'在籍',value:'02'}]
 ai.refreshReferences()
 input('#request','school.pupils 在籍人数')
 const text=tables(await generate())[0].内容
 assert.match(text,/"02"=在籍/)
 assert.doesNotMatch(text,/"01"=在读/)
})

test('只按成功生成时采用的历史复合键复核草稿',async t=>{
 const {ai,input,$,generate,reply,map,rows}=fixture(t)
 const history='SELECT s.pupil_id FROM school.pupils s JOIN school.grades g ON s.pupil_id=g.sid AND s.school_year=g.yr'
 rows.push({kind:'SQL',name:'成绩册字典',id:'grades',raw:'ALTER TABLE school.pupils ADD COLUMN school_year int; CREATE TABLE school.grades (sid int, yr int, grade int)'},
  {kind:'SQL',name:'历史报表',id:'report',raw:history})
 const updated=catalog([...rows].reverse())
 map.clear()
 for(const [key,value] of updated)map.set(key,value)
 ai.refreshReferences()
 input('#request','按 school.pupils 和 school.grades 计算平均成绩')
 const prompt=await generate()
 assert.ok(prompt.参考资料.some(r=>r.类别==='历史关联条件'&&r.内容.includes('school_year')))
 reply(history.split(' AND ')[0])
 assert.match($('#sqlIssues').innerHTML,/核对关联粒度/)
 input('#sql',history)
 t.mock.timers.tick(300)
 assert.equal($('#sqlReview').hidden,true)
})

test('生成期间锁定导航和草稿按钮，停止后忽略过期响应和空围栏',async t=>{
 const {input,$,requests,generate,reply}=fixture(t)
 const text='SELECT pupil_id FROM school.pupils'
 const actions=['#archiveAI','#formatAI','#copyAI']
 assert.ok(actions.every(s=>$(s).disabled))
 input('#sql',text)
 assert.ok(actions.every(s=>!$(s).disabled))
 input('#request','按学号排序')
 await generate()
 assert.ok([...actions,'#expandSQL','#newChat','#studioBack'].every(s=>$(s).disabled))
 assert.ok($('aside').inert)
 await $('#generate').click()
 assert.equal($('aside').inert,false)
 reply('select 99')
 assert.equal($('#sql').value,text)
 await generate()
 reply('```sql\n\n```')
 assert.equal(requests.length,2)
 assert.equal($('#sql').value,text)
 assert.ok(actions.every(s=>!$(s).disabled))
})

test('草稿保存失败时保留原文，允许重试并在最新成功回执后恢复',async t=>{
 const {ai,input,$}=fixture(t,0,{deferSave:true})
 input('#sql','SELECT 1')
 t.mock.timers.tick(200)
 ai.receive('draftError','磁盘不可用')
 assert.equal(await ai.modify('SELECT 2','归档'),false)
 assert.equal($('#sql').value,'SELECT 1')
 assert.equal($('#saveRecovery').hidden,false)
 $('#retryDraft').click()
 ai.receive('draftSaved',2)
 assert.equal($('#saveRecovery').hidden,true)
 assert.equal(await ai.flush(),true)
 assert.equal(await ai.modify('SELECT 2','归档'),true)
})

test('在等候保存时开始生成，不能将响应写入空白新会话',async t=>{
 const {ai,input,$,generate,reply}=fixture(t,0,{deferSave:true})
 input('#request','学生人数')
 const next=$('#newChat').click()
 const pending=generate()
 ai.receive('draftSaved',1)
 await next
 const prompt=await pending
 assert.equal(prompt.需求,'学生人数')
 assert.equal($('#request').value,'学生人数')
 reply('SELECT count(*) FROM school.pupils')
 assert.match($('#roundInfo').textContent,/学生人数/)
})

test('等待保存时冻结旧历史操作，搜索旧版 SQL 后仍能打开正确会话',async t=>{
 const {ai,input,$}=fixture(t,0,{deferSave:true})
 const session=(request,time)=>({request,sql:'',time,parent:-1,turns:[]})
 const older=session('旧需求',1)
 older.turns.push({sql:'SELECT old_metric',request:'旧版',time:1,parent:-1})
 ai.receive('chats',{sessions:[session('新需求',2),older],legacy:[],skipped:0})
 input('#sql','SELECT 1')
 const history=$('#chatHistory').click()
 assert.equal($('#chatView').inert,true)
 ai.receive('draftSaved',1)
 await history
 assert.equal($('#chatView').inert,false)
 input('#chatQuery','OLD_METRIC')
 assert.match($('#chatRows').innerHTML,/data-session="1"/)
 assert.doesNotMatch($('#chatRows').innerHTML,/新需求/)
 assert.match($('#chatDetail').innerHTML,/旧版/)
 const clickDetail=button=>$('#chatDetail').onclick({target:{closest:()=>button}})
 await clickDetail({dataset:{turn:'0'}})
 await clickDetail({id:'continueTurn',dataset:{}})
 assert.equal($('#sql').value,'SELECT old_metric')
})

test('展开编辑器、切换方言和滚动代码时保持行号与内容一致',t=>{
 const {$,ai,input}=fixture(t)
 input('#sql','SELECT\n  1;')
 assert.equal($('#sqlLines').textContent,'1\n2')
 $('#dialect').value='Hive'
 $('#dialect').onchange()
 assert.equal($('#editorDialect').textContent,'Hive')
 $('#expandSQL').click()
 assert.equal($('#expandSQL')['aria-pressed'],'true')
 assert.equal(ai.collapse(),true)
 assert.equal($('#expandSQL')['aria-pressed'],'false')
 assert.equal(ai.collapse(),false)
 $('#sql').scrollTop=22;$('#sql').scrollLeft=18
 $('#sql').onscroll()
 assert.equal($('#sqlLines').scrollTop,22)
 assert.equal($('#sqlPaint').scrollLeft,18)
})

test('长提示词展开和收起时保留原文与选区，开始生成后恢复双栏',async t=>{
 const {$,ai,input,generate,reply}=fixture(t)
 const prompt='统计学生人数\n'+('SELECT * FROM school.pupils\n').repeat(30)
 input('#request',prompt)
 $('#request').setSelectionRange(15,28)
 $('#expandRequest').click()
 assert.equal(document.activeElement,$('#request'))
 assert.equal($('#expandRequest')['aria-pressed'],'true')
 assert.equal($('#studio').dataset.expanded,'request')
 assert.equal(ai.collapse(),true)
 assert.equal($('#expandRequest')['aria-pressed'],'false')
 assert.equal($('#request').value,prompt)
 assert.equal($('#request').selectionStart,15)
 assert.equal($('#request').selectionEnd,28)
 $('#expandRequest').click()
 assert.equal((await generate()).需求,prompt)
 assert.equal($('#studio').dataset.expanded,'')
 assert.equal($('#expandRequest').disabled,true)
 reply('模拟停止','aiError')
 assert.equal($('#expandRequest').disabled,false)
 assert.equal($('#request').value,prompt)
})

test('模型将订阅侧前缀套到供给侧时显示差异，可定位并一键在本地还原，历史原文不变',async t=>{
 const {$,input,requests,drafts,generate,reply}=fixture(t)
 const prompt='  订阅侧SQL：SELECT * FROM ops.platformxt_source a JOIN ops.platformxt_log b ON a.id=b.id\n'+
  '供给侧SQL：select * from ops.platform_supply 。按部门全关联。\n '
 input('#request',prompt)
 const sent=await generate(),sources=['ops.platformxt_source','ops.platformxt_log','ops.platform_supply']
 assert.equal(sent.需求,prompt)
 assert.deepEqual(sent.指定来源表,sources)
 const wrong='-- 供给侧 ops.platformxt_supply\nWITH a AS (SELECT * FROM ops.platformxt_source a JOIN ops.platformxt_log b ON a.id=b.id),\n'+
  'b AS (SELECT * FROM "ops"."platformxt_supply") SELECT * FROM a FULL OUTER JOIN b ON a.dept=b.dept'
 reply(wrong)
 assert.equal($('#sqlReview').hidden,false)
 assert.match($('#phase').textContent,/核对来源表/)
 assert.match($('#sqlIssues').innerHTML,/<mark>xt<\/mark>.*还原表名/)
 const act=dataset=>$('#sqlIssues').onclick({target:{closest:()=>({dataset})}})
 act({issue:'0'})
 const sql=$('#sql')
 assert.equal(sql.value.slice(sql.selectionStart,sql.selectionEnd),'"ops"."platformxt_supply"')
 act({issue:'0',restore:'true'})
 t.mock.timers.tick(300)
 assert.equal(sql.value,wrong.replaceAll('platformxt_supply','platform_supply'))
 assert.equal($('#sqlReview').hidden,true)
 const saved=drafts.at(-1)
 assert.equal(saved.turns[0].request,prompt)
 assert.equal(saved.turns[0].sql,wrong)
 assert.equal(saved.sql,sql.value)
 assert.equal(requests.length,1)
})

test('旧会话还原后仍按最初提示词校验，修改要求不会固化模型生成的错误表名',async t=>{
 const {$,ai,generate}=fixture(t)
 const request='SELECT * FROM ops.platform_supply',sql='SELECT * FROM ops.platformxt_supply'
 const turn={request,sql,parent:-1}
 ai.receive('chats',{sessions:[{turns:[turn],parent:0,request:'',sql,time:1}],legacy:[],skipped:0})
 assert.equal($('#sqlReview').hidden,false)
 $('#fixIssues').click()
 const prompt=await generate()
 assert.deepEqual(prompt.指定来源表,['ops.platform_supply'])
 assert.doesNotMatch(prompt.需求,/platformxt_supply/)
 assert.equal(prompt.当前SQL,sql)
})

test('停止或失败后原提示词可找回，后续生成不发送失败轮次',async t=>{
 const {$,input,drafts,generate,reply}=fixture(t)
 input('#request','原始提示词一')
 await generate()
 await $('#generate').click()
 input('#request','原始提示词二')
 await generate()
 reply('模拟网络中断','aiError')
 input('#request','新的需求')
 const prompt=await generate()
 assert.deepEqual(drafts.at(-1).attempts.map(x=>[x.request,x.status]),[['原始提示词一','已停止'],['原始提示词二','生成失败']])
 assert.doesNotMatch(JSON.stringify(prompt),/原始提示词/)
})

test('从多个入口追加表与字段，保留工作区，预览与实际请求一致，复用会话后仍可还原原约束',async t=>{
 const {ai,$,input,requests,drafts,generate,reply}=fixture(t)
 input('#request','全部转为部门维度，只要一方有部门就显示，未匹配的指标留空')
 input('#sql','SELECT pupil_id FROM school.pupils')
 ai.addSources({tables:['school.pupils'],fields:[{table:'school.pupils',name:'archived_metric'}]})
 ai.addSources({tables:['warehouse.parcels']})
 assert.equal(requests.length,0)
 assert.equal($('#sql').value,'SELECT pupil_id FROM school.pupils')
 $('#focusOnly').checked=true;$('#focusOnly').onchange()
 input('#grain','部门、月份')
 $('#previewInput').click()
 assert.match($('#inputText').textContent,/archived_metric/)
 $('#closeInput').click()
 const p=await generate()
 assert.equal(p.取数要求.结果粒度,'每个「部门、月份」一行')
 assert.equal(p.取数要求.保留范围,'两侧都保留')
 assert.equal(p.取数要求.指定字段[0].字段,'archived_metric')
 assert.deepEqual(p.指定来源表,['school.pupils','warehouse.parcels'])
 reply('SELECT * FROM school.pupils p LEFT JOIN warehouse.parcels x ON p.pupil_id=x.parcel_id WHERE x.weight>0')
 assert.match($('#sqlIssues').innerHTML,/右侧|丢失/)
 const session=structuredClone(drafts.at(-1))
 await $('#newChat').click()
 assert.equal($('#grain').value,'')
 assert.equal($('#focusOnly').checked,false)
 ai.receive('chats',{sessions:[session],legacy:[],skipped:0})
 assert.equal($('#grain').value,'部门、月份')
 assert.equal($('#focusOnly').checked,true)
 assert.match($('#taskSources').innerHTML,/archived_metric/)
 assert.match($('#sqlIssues').innerHTML,/右侧|丢失/)
})

test('仅用所选数据集后，未选的历史材料和额外表不会混入下一次生成',async t=>{
 const {ai,$,input,generate,reply}=datasetFixture(t)
 ai.addSources({datasets:['up']})
 $('#focusOnly').checked=true;$('#focusOnly').onchange()
 input('#request','统计接入情况')
 const p=await generate()
 assert.deepEqual(p.取数要求.允许读取,['ops.sources'])
 assert.deepEqual(datasets(p).map(x=>x.名称),['上游数据源接入情况'])
 reply('SELECT * FROM ops.sources s JOIN ops.other x ON s.id=x.id')
 assert.match($('#sqlIssues').innerHTML,/所选范围以外的表 ops.other/)
 $('#fixIssues').click()
 const next=await generate()
 assert.ok(!next.取数要求.允许读取.includes('ops.other'))
 assert.doesNotMatch(next.需求,/undefined/)
})
