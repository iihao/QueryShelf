import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {lineageGraph} from '../src/lineageModel.js'

const sql=(...scripts)=>catalog(scripts.map((raw,i)=>({id:String(i),kind:'SQL',raw})))
const names=graph=>graph.nodes.map(n=>n.entry.name).sort()
const pairs=graph=>graph.edges.flatMap(edge=>edge.links.map(link=>link.from.name+'→'+link.to.name)).sort()
function verify(graph,focus){
 const origin=graph.nodes.find(n=>n.entry===focus)
 assert.deepEqual([origin.level,origin.x,origin.y],[0,0,0])
 assert.equal(new Set(graph.nodes.map(n=>n.id)).size,graph.nodes.length)
 assert.equal(graph.tableCount,graph.nodes.reduce((n,node)=>n+(node.members?.length||1),0))
 assert.equal(graph.edgeCount,pairs(graph).length)
 assert.equal(graph.edgeCount,new Set(pairs(graph)).size)
 const items=node=>node.members||[node.entry]
 for(const a of graph.nodes){
  for(const b of graph.nodes){
   if(a===b)continue
   if(a.level===b.level)assert.ok(Math.abs(a.y-b.y)>=98)
   else assert.ok(Math.abs(a.x-b.x)>=268)
  }
 }
 for(const {from,to,links,rows} of graph.edges){
  assert.ok(graph.nodes.includes(from)&&graph.nodes.includes(to))
  const all=new Set()
  for(const link of links){
   assert.ok(items(from).includes(link.from)&&items(to).includes(link.to))
   assert.deepEqual(link.rows,link.from.down.get(link.to))
   for(const row of link.rows)all.add(row)
  }
  assert.deepEqual(rows,all)
 }
}

test('depth and direction follow directed paths, excluding cousin tables',()=>{
 const map=sql('insert into a select * from raw; insert into b select * from a; insert into c select * from b; insert into d select * from c; insert into e select * from d; insert into x select * from a; insert into d select * from y')
 const focus=map.get('c')
 assert.deepEqual(lineageGraph(null).nodes,[])
 assert.deepEqual(names(lineageGraph(focus,{depth:0})),['c'])
 assert.deepEqual(names(lineageGraph(focus,{depth:1})),['b','c','d'])
 assert.deepEqual(names(lineageGraph(focus,{direction:'up'})),['a','b','c','raw'])
 assert.deepEqual(names(lineageGraph(focus,{direction:'down'})),['c','d','e'])
 const all=lineageGraph(focus,{depth:Infinity})
 assert.deepEqual(names(all),['a','b','c','d','e','raw'])
 assert.equal(all.truncated,false)
 verify(all,focus)
})

test('cycles, same-layer edges, alternate paths and repeated statements preserve evidence',()=>{
 const map=sql('insert into b select * from a; insert into c select * from b; insert into a select * from c; insert into c select * from a; insert into d select * from c',
  'insert into b select * from a; insert into B select * from A')
 const focus=map.get('a')
 const all=lineageGraph(focus,{depth:Infinity})
 assert.deepEqual(pairs(all),['a→b','a→c','b→c','c→a','c→d'])
 assert.equal(all.nodes.find(n=>n.entry.name==='d').level,2)
 assert.equal(all.edges.find(e=>e.to.entry.name==='b').rows.size,2)
 verify(all,focus)
 const up=lineageGraph(focus,{depth:Infinity,direction:'up'})
 assert.deepEqual(names(up),['a','b','c'])
 assert.equal(up.edgeCount,4)
 verify(up,focus)
})

test('wide layers collapse leaf siblings by schema and parent, and allow selective expansion',()=>{
 const rows=['insert into root select * from p1; insert into root select * from p2; insert into dw.s0 select * from base']
 for(let i=0;i<29;i++)rows.push('insert into '+(i<18?'p1':'p2')+' select * from '+(i<10||i>=18?'dw':'ods')+'.s'+i)
 const focus=sql(...rows).get('root')
 const folded=lineageGraph(focus)
 const groups=folded.nodes.filter(n=>n.group)
 assert.equal(folded.tableCount,33)
 assert.equal(folded.edgeCount,32)
 assert.equal(groups.length,3)
 assert.equal(groups.filter(g=>g.group==='dw').length,2)
 assert.ok(folded.nodes.some(n=>n.entry?.name==='dw.s0'))
 const group=groups.find(n=>n.group==='ods')
 assert.equal(group.members.length,8)
 assert.equal(folded.edges.find(e=>e.from===group).rows.size,8)
 verify(folded,focus)
 const expanded=lineageGraph(focus,{expanded:new Set([group.id])})
 assert.equal(expanded.nodes.filter(n=>n.group).length,2)
 assert.deepEqual(pairs(expanded),pairs(folded))
 assert.ok(group.members.every(member=>expanded.nodes.some(n=>n.entry===member)))
 verify(expanded,focus)
})

test('fold from seven visible peers, including unqualified tables and downstream fan-out',()=>{
 const scripts=['insert into a select * from hub; insert into b select * from hub',
  'insert into dm.one select * from hub','insert into DM.two select * from hub',
  'insert into dbo.a select * from hub','insert into mart.a select * from hub']
 const six=lineageGraph(sql(...scripts).get('hub'))
 assert.equal(six.nodes.length,7)
 const map=sql(...scripts,'insert into final.a select * from hub')
 const focus=map.get('hub'),seven=lineageGraph(focus)
 assert.equal(seven.nodes.length,6)
 assert.ok(seven.nodes.some(n=>n.group==='未指定库'&&n.members.length===2))
 assert.equal(seven.edges.filter(e=>e.to.group).length,2)
 assert.equal(seven.edges.find(e=>e.to.group==='未指定库').rows.size,1)
 verify(seven,focus)
})

test('table and edge budgets truncate without disconnecting the visible graph',()=>{
 const make=i=>({name:'tbl'+i,up:new Map(),down:new Map()})
 const link=(src,dst)=>{
  const rows=new Set([{id:src.name+dst.name}])
  src.down.set(dst,rows)
  dst.up.set(src,rows)
 }
 const focus=make('focus')
 for(let i=0;i<2000;i++)link(make(i),focus)
 link(focus,make('output'))
 const wide=lineageGraph(focus,{depth:Infinity})
 assert.equal(wide.truncated,true)
 assert.ok(wide.tableCount<=320)
 assert.ok(wide.nodes.some(n=>n.entry?.name==='tbloutput'))
 verify(wide,focus)
 const dense=Array.from({length:50},(_,i)=>make(i))
 for(const a of dense)for(const b of dense)if(a!==b)link(a,b)
 const clipped=lineageGraph(dense[0],{depth:Infinity})
 assert.equal(clipped.truncated,true)
 assert.ok(clipped.edgeCount<=1200)
 assert.equal(new Set(clipped.edges.flatMap(e=>[e.from,e.to])).size,clipped.nodes.length)
 verify(clipped,dense[0])
})
