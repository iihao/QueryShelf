import {COLUMN,ROW} from './lineageGeometry.js'

const MAX_TABLES=320, MAX_EDGES=1200
const compare=new Intl.Collator('zh',{numeric:true,sensitivity:'base'}).compare

function* neighbours(frontier,side,seen){
 for(const parent of frontier){
  for(const [entry,rows] of parent[side]){
   if(seen.has(entry))continue
   seen.add(entry)
   yield {entry,parent,rows}
  }
 }
}

// Search each direction independently. A table on a cycle may be closer on
// one side, but its other path can still lead to previously unseen tables.
function collect(focus,depth,direction){
 const levels=new Map([[focus,0]])
 const sides=['up','down'].filter(side=>direction==='both'||side===direction)
  .map(side=>({side,frontier:[focus],seen:new Set([focus])}))
 const links=[],targets=new Map()
 let truncated=false
 function add(from,to,rows){
  if(!targets.has(from))targets.set(from,new Set())
  const seen=targets.get(from)
  if(seen.has(to))return
  if(links.length===MAX_EDGES){truncated=true;return}
  seen.add(to)
  links.push({from,to,rows})
 }
 // Alternate sides within each layer so a large fan-in cannot crowd out
 // all downstream results. Keep these paths first under the edge budget.
 search:for(let distance=1;distance<=depth&&sides.some(s=>s.frontier.length);distance++){
  for(const s of sides){
   s.iterator=neighbours(s.frontier,s.side,s.seen)
   s.frontier=[]
  }
  let more=true
  while(more){
   more=false
   for(const s of sides){
    const next=s.iterator.next()
    if(next.done)continue
    more=true
    const {entry,parent,rows}=next.value
    s.frontier.push(entry)
    if(levels.has(entry))continue
    if(levels.size===MAX_TABLES){truncated=true;break search}
    const upstream=s.side==='up'
    levels.set(entry,upstream?-distance:distance)
    if(upstream)add(entry,parent,rows)
    else add(parent,entry,rows)
   }
  }
 }
 // Include the induced graph, not just discovery paths. Bound the scan to
 // the selected tables even when a boundary table has many other consumers.
 for(const from of levels.keys()){
  const peers=from.down.size<levels.size?from.down.keys():levels.keys()
  for(const to of peers){
   if(levels.has(to)&&from.down.has(to))add(from,to,from.down.get(to))
  }
 }
 return {levels,links,truncated}
}

function groupLeaves(levels,links,expanded){
 const sizes=new Map(),incident=new Map(),groups=new Map()
 for(const [entry,level] of levels){
  sizes.set(level,(sizes.get(level)||0)+1)
  incident.set(entry,[])
 }
 for(const {from,to} of links){
  incident.get(from).push(to)
  incident.get(to).push(from)
 }
 for(const [entry,level] of levels){
  const peers=incident.get(entry)
  if(!level||sizes.get(level)<7||peers.length!==1)continue
  const parent=peers[0]
  const schema=entry.name.slice(0,Math.max(0,entry.name.lastIndexOf('.')))
  const key=schema.toLowerCase()
  const id='group:'+level+':'+key.length+':'+key+':'+parent.name.toLowerCase()
  if(expanded.has(id))continue
  if(!groups.has(id))groups.set(id,{id,level,group:schema||'未指定库',members:[]})
  groups.get(id).members.push(entry)
 }
 const membership=new Map()
 for(const group of groups.values()){
  if(group.members.length<2)continue
  group.members.sort((a,b)=>compare(a.name,b.name))
  for(const entry of group.members)membership.set(entry,group)
 }
 return membership
}

// Order branches by the centre of their neighbours. Pool adjacent rows
// whose preferred positions overlap, and centre each pool as a unit.
function pack(column,parents){
 const targets=new Map()
 for(const node of column){
  const peers=parents(node)
  targets.set(node,peers.length?peers.reduce((y,n)=>y+n.y,0)/peers.length:node.y)
 }
 column.sort((a,b)=>targets.get(a)-targets.get(b)||a.y-b.y||compare(a.group||a.entry.name,b.group||b.entry.name))
 const pools=[]
 for(let i=0;i<column.length;i++){
  let sum=targets.get(column[i])-i*ROW,count=1
  while(pools.length&&pools.at(-1).mean>sum/count){
   const prev=pools.pop()
   sum+=prev.sum
   count+=prev.count
  }
  pools.push({sum,count,mean:sum/count})
 }
 let i=0
 for(const pool of pools){
  for(let j=0;j<pool.count;j++,i++)column[i].y=Math.round(pool.mean)+i*ROW
 }
}
function layout(nodes,edges){
 const columns=new Map(),peers=new Map()
 for(const node of nodes){
  node.x=COLUMN*node.level
  node.y=0
  peers.set(node,new Set())
  if(!node.level)continue
  if(!columns.has(node.level))columns.set(node.level,[])
  columns.get(node.level).push(node)
 }
 for(const {from,to} of edges){
  peers.get(from).add(to)
  peers.get(to).add(from)
 }
 const layers=[...columns.keys()].sort((a,b)=>Math.abs(a)-Math.abs(b))
 function sweep(order,outward){
  for(const level of order){
   pack(columns.get(level),node=>[...peers.get(node)].filter(n=>outward?
    Math.abs(n.level)<Math.abs(level):Math.abs(n.level)>Math.abs(level)))
  }
 }
 sweep(layers,true)
 sweep([...layers].reverse(),false)
 sweep(layers,true)
}

export function lineageGraph(focus,{depth=3,direction='both',expanded=new Set()}={}){
 if(!focus)return {nodes:[],edges:[],tableCount:0,edgeCount:0,truncated:false}
 const {levels,links,truncated}=collect(focus,depth,direction)
 // A clipped edge list can make non-leaves look like leaves.
 const membership=links.length===MAX_EDGES&&truncated?new Map():groupLeaves(levels,links,expanded)
 const visible=new Map(),byEntry=new Map()
 for(const [entry,level] of levels){
  const node=membership.get(entry)||{entry,level,id:'table:'+entry.name.toLowerCase()}
  visible.set(node.id,node)
  byEntry.set(entry,node)
 }
 const nodes=[...visible.values()],edges=[],outgoing=new Map()
 for(const link of links){
  const from=byEntry.get(link.from),to=byEntry.get(link.to)
  if(!outgoing.has(from))outgoing.set(from,new Map())
  const targets=outgoing.get(from)
  if(!targets.has(to)){
   const edge={from,to,rows:new Set(),links:[]}
   edges.push(edge)
   targets.set(to,edge)
  }
  const edge=targets.get(to)
  edge.links.push(link)
  for(const row of link.rows)edge.rows.add(row)
 }
 layout(nodes,edges)
 return {nodes,edges,tableCount:levels.size,edgeCount:links.length,truncated}
}
