import test from 'node:test'
import assert from 'node:assert/strict'
import {conversations} from '../src/conversations.js'

const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')

function fixture(sessions=[],legacy=[],settings={}){
 const els=new Map(),events=[],saved=[]
 const $=id=>{
  if(!els.has(id))els.set(id,{
   dataset:{},value:'',textContent:'',classList:{toggle(){}},
   setAttribute(key,value){this[key]=value},removeAttribute(key){delete this[key]},
   focus(){},querySelector:()=>null
  })
  return els.get(id)
 }
 $('#dialect').value='Vertica'
 const chat=conversations({
  $,esc,flush:()=>true,running:()=>false,reset(){},search(){},
  save:()=>saved.push(structuredClone(chat.snapshot('test'))),
  send:(op,data)=>events.push([op,data]),toast:()=>{},...settings
 })
 chat.load({sessions,legacy,skipped:0})
 const open=()=>$('#chatHistory').onclick()
 const action=(id,dataset={})=>$('#chatDetail').onclick({target:{closest:()=>({id,dataset})}})
 const search=q=>{$('#chatQuery').value=q;$('#chatQuery').oninput()}
 return {$,chat,open,action,search,events,saved}
}

test('保存每轮原始提示词和来源表，搜索旧版直接定位并原样复制含 SQL 的长提示词',async()=>{
 const initial=fixture()
 const prompt='  订阅侧 SQL：\n\tSELECT "<tag>" FROM ods.sub\n'+'-- 分组说明\n'.repeat(200)+'供给侧 SQL：SELECT * FROM ods.assets\n '
 const sources=['ods.sub','ods.assets']
 initial.$('#request').value='编辑中的内容'
 initial.chat.completed('SELECT 1','mock',prompt,sources)
 sources.pop()
 initial.chat.completed('SELECT 2','mock','改成汇总')
 const saved=structuredClone(initial.chat.snapshot('r1'))
 assert.deepEqual(saved.turns[0].sources,['ods.sub','ods.assets'])
 assert.equal(saved.turns[0].request,prompt)
 assert.equal(saved.request,'')
 const {$,open,action,search,events}=fixture([saved])
 await open()
 assert.match($('#chatDetail').innerHTML,/我的提示词.*改成汇总/)
 search('ODS.ASSETS')
 const detail=$('#chatDetail')
 assert.equal(detail._version.index,0)
 assert.match(detail.innerHTML,/&lt;tag&gt;/)
 assert.match(detail.innerHTML,/<mark>ods.assets<\/mark>/)
 action('copyPrompt')
 assert.deepEqual(events,[['copy',{text:prompt}]])
})

test('复用某版的原始输入及手改 SQL 到独立会话，原草稿不变且不自动生成',async()=>{
 const {$,chat,open,action,saved,events}=fixture()
 chat.completed('select 1','mock','第一次',['ods.a'])
 $('#sql').value='select manual'
 chat.completed('select answer','mock','补充分组')
 $('#request').value='尚未发送'
 const original=chat.snapshot('r1'),before=structuredClone(original)
 await open()
 action('',{turn:'2'})
 action('reusePrompt')
 assert.deepEqual(original,before)
 assert.notEqual(saved[0].id,original.id)
 assert.equal($('#request').value,'补充分组')
 assert.equal($('#sql').value,'select manual')
 assert.equal(chat.base().manual,true)
 assert.deepEqual(chat.context(),{当前SQL:'select manual',前序需求:['第一次']})
 assert.deepEqual(events,[])
})

test('已停止和失败的提示词可搜索、可复用，不成为 SQL 版本或后续上下文',async()=>{
 const {chat,$}=fixture()
 chat.completed('SELECT 1','mock','原需求')
 $('#request').value='中途取消'
 chat.attempt($('#request').value,'mock','已停止')
 $('#sql').value='SELECT 2'
 $('#request').value='访问超时'
 chat.attempt($('#request').value,'mock','生成失败')
 const original=structuredClone(chat.snapshot('r'))
 assert.equal(original.turns.length,1)
 assert.deepEqual(chat.prior(),['原需求'])
 const next=fixture([original])
 await next.open()
 assert.match(next.$('#chatDetail').innerHTML,/生成失败/)
 assert.doesNotMatch(next.$('#chatDetail').innerHTML,/当前草稿|归档此版/)
 next.search('中途')
 assert.equal(next.$('#chatDetail')._version.request,'中途取消')
 next.search('超时')
 next.action('reusePrompt')
 assert.equal(next.$('#request').value,'访问超时')
 assert.equal(next.$('#sql').value,'SELECT 2')
 assert.deepEqual(next.chat.prior(),['原需求'])
})

test('旧草稿含 SQL 时仍保留提示词，清空 SQL 后的新问题不继承旧上下文',async()=>{
 const old={id:'legacy',legacy:true,time:1,sql:'SELECT 1',request:'旧提示词',turns:[]}
 const {$,chat,open,action}=fixture([],[old])
 await open()
 action('continueTurn')
 assert.equal($('#request').value,old.request)
 assert.equal($('#sql').value,old.sql)
 chat.completed('SELECT 2','mock')
 $('#sql').value=''
 chat.completed('SELECT 3','mock','新问题')
 assert.equal(chat.base().parent,-1)
 assert.deepEqual(chat.prior(),['新问题'])
 assert.equal(chat.snapshot('r').turns[1].request,old.request)
})

test('与已完成版本完全相同的草稿只展示一次，继续修改仍保留原文',async()=>{
 const request='合并部门',sql='SELECT dept FROM src'
 const session={request,sql,time:2,parent:0,dialect:'Vertica',turns:[{request,sql,dialect:'Vertica',time:1,parent:-1}]}
 const {$,open,action,saved}=fixture([session])
 await open()
 assert.equal($('#chatDetail')._version.index,0)
 assert.doesNotMatch($('#chatDetail').innerHTML,/当前草稿/)
 action('continueTurn')
 assert.equal(session.request,request)
 assert.equal(saved[0].request,'')
 assert.equal(saved[0].turns[0].request,request)
})

function withWorkspace(sessions=[]){
 const state={value:undefined}
 return {...fixture(sessions,[],{
  workspace:()=>structuredClone(state.value),
  reset(value){state.value=value}
 }),state}
}
const workspaceFor=(id,compact=true)=>({
 pinned:[id],off:['exclude-'+id],compact,requirements:{grain:id,filters:['active']}
})

test('每个版本冻结发送时的设置，重新载入后可继续旧版并恢复当时的选项',async()=>{
 const first=withWorkspace(),sent=workspaceFor('A')
 first.state.value=workspaceFor('B',false)
 first.chat.completed('select 1','mock','按部门',[],sent)
 sent.pinned.push('late')
 first.chat.completed('select 2','mock','按学年')
 const session=structuredClone(first.chat.snapshot('r'))
 assert.deepEqual(session.turns[0].workspace,workspaceFor('A'))
 assert.deepEqual(session.turns[1].workspace,workspaceFor('B',false))
 // Native JSON serialization reorders keys. This must not cause a fork.
 session.workspace=Object.fromEntries(Object.entries(session.workspace).reverse())
 const originalTurns=structuredClone(session.turns)
 const {state,open,action,saved,$}=withWorkspace([session])
 assert.deepEqual(state.value,workspaceFor('B',false))
 await open()
 assert.equal($('#chatDetail')._version.index,1)
 action('',{turn:'0'})
 action('continueTurn')
 assert.equal(saved[0].id,session.id)
 assert.equal($('#sql').value,'select 1')
 assert.deepEqual(state.value,workspaceFor('A'))
 state.value.off.push('later')
 assert.deepEqual(session.turns,originalTurns)
 assert.deepEqual(saved[0].workspace,workspaceFor('A'))
})

test('仅修改工作区设置也保留独立草稿，打开草稿和从旧版继续不会相互覆盖',async()=>{
 const first=withWorkspace()
 first.state.value=workspaceFor('A')
 first.chat.completed('select 1','mock','按部门')
 first.state.value.requirements.filters.push('recent')
 const original=structuredClone(first.chat.snapshot('r')),before=structuredClone(original)
 const {state,open,action,saved,$}=withWorkspace([original])
 await open()
 assert.equal($('#chatDetail')._version.index,-1)
 state.value=workspaceFor('other')
 action('continueTurn')
 assert.deepEqual(state.value,before.workspace)
 await open()
 action('',{turn:'0'})
 action('continueTurn')
 assert.notEqual(saved[0].id,original.id)
 assert.deepEqual(state.value,workspaceFor('A'))
 assert.deepEqual(original,before)
})

test('复用提示词、失败请求或草稿时分别恢复自己的输入 SQL 和设置',async()=>{
 const first=withWorkspace()
 first.state.value=workspaceFor('A')
 first.chat.completed('select 1','mock','汇总')
 first.$('#sql').value='select 2'
 first.state.value=workspaceFor('B')
 first.chat.completed('select 3','mock','增加维度')
 first.$('#request').value='重新分组'
 const sent=workspaceFor('C')
 first.chat.attempt('重新分组','mock','生成失败',sent)
 sent.requirements.filters.length=0
 first.state.value=workspaceFor('D')
 const session=structuredClone(first.chat.snapshot('r'))
 assert.deepEqual(session.turns[1].workspace,workspaceFor('B'))
 for(const [id,key,sql] of [[2,'B','select 2'],[-2,'C','select 3'],[-1,'D','select 3']]){
  const {state,open,action,saved,$}=withWorkspace([session])
  await open()
  assert.equal($('#chatDetail')._version.index,-1)
  action('',{turn:String(id)})
  action('reusePrompt')
  assert.deepEqual(state.value,workspaceFor(key))
  assert.deepEqual(saved[0].workspace,workspaceFor(key))
  assert.notEqual(saved[0].id,session.id)
  assert.equal($('#sql').value,sql)
 }
})

test('切换到旧会话或新建时清空上一轮设置，不回写旧轮次',async()=>{
 const turn={request:'老版需求',sql:'select 1',dialect:'Vertica',time:1,parent:-1}
 const old={...turn,id:'old',turns:[{...turn}],request:'',parent:0}
 const {state,$,open,action}=withWorkspace([old])
 state.value=workspaceFor('A')
 await open()
 action('continueTurn')
 assert.equal(state.value,undefined)
 assert.deepEqual(old.turns,[turn])
 state.value=workspaceFor('B')
 await $('#newChat').onclick()
 assert.equal(state.value,undefined)
})
