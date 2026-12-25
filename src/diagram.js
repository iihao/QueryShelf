import {lineageGraph} from './lineageModel.js'
import {NODE,COLUMN,ROW,PORT_GAP} from './lineageGeometry.js'

const HALF=NODE.w/2
const byColumn=(nodes,level)=>nodes.map((n,i)=>({...n,level,x:level*COLUMN,y:(i-(nodes.length-1)/2)*ROW}))

// Draw one statement at a time. A SELECT reads tables but does not create
// write targets. A statement that reads and writes one table has two ports.
export function sqlSteps(row){
 const steps=row.analysis?.datasets||[]
 const meaningful=steps.filter(d=>d.reads.length||d.writes.length&&!d.defs?.length)
 return meaningful.length?meaningful:steps.filter(d=>d.writes.length)
}
function layer(entries,level,expanded){
 const groups=new Map()
 for(const e of entries){
  const schema=e.name.split('.').slice(0,-1).join('.')||'未指定库'
  const key=schema.toLowerCase()
  if(!groups.has(key))groups.set(key,{schema,members:[]})
  groups.get(key).members.push(e)
 }
 const nodes=[]
 for(const [key,g] of groups){
  const id=level+':group:'+key
  if(entries.length>=7&&g.members.length>1&&!expanded.has(id))nodes.push({id,group:g.schema,members:g.members})
  else for(const entry of g.members)nodes.push({id:level+':'+entry.name,entry})
 }
 return byColumn(nodes,level)
}
export function queryDiagram(row,step,map,expanded){
 const entries=names=>[...new Set(names.map(n=>map.get(n.toLowerCase())).filter(Boolean))]
 const inputs=entries(step?.reads||[]),outputs=entries(step?.writes||[])
 const middle={id:'sql:'+row.id,level:0,x:0,y:0,row,definition:!!step?.defs?.length&&!step?.reads?.length}
 const left=layer(inputs.slice(0,160),-1,expanded),right=layer(outputs.slice(0,160),1,expanded)
 const edges=[...left.map(from=>({from,to:middle})),...right.map(to=>({from:middle,to}))]
 for(const edge of edges){edge.rows=new Set([row]);edge.usage=!outputs.length}
 return {nodes:[middle,...left,...right],edges,tableCount:new Set([...inputs,...outputs]).size,
  edgeCount:inputs.length+outputs.length,truncated:inputs.length>160||outputs.length>160,reference:!outputs.length}
}
export function tableDiagram(entry,options){
 const result=lineageGraph(entry,options)
 const {nodes,edges}=result,focus=nodes.find(n=>n.entry===entry)
 if(!focus)return result
 if(!entry.up.size&&!entry.down.size){
  // Dashed edges represent usage, never table-to-table lineage.
  const docs=[...entry.sql].reverse().slice(0,6)
  docs.forEach((row,i)=>{
   const node={id:'ref:'+row.id,row,level:1,x:COLUMN,y:(i-(docs.length-1)/2)*(ROW-4)}
   nodes.push(node)
   edges.push({from:focus,to:node,rows:new Set([row]),usage:true})
  })
  result.reference=true
  result.moreQueries=Math.max(0,entry.sql.size-docs.length)
 }
 // A single shared transformation can be shown explicitly between a fan of
 // sources and its result (or the reverse) without mixing different queries.
 if(edges.length&&!result.reference&&new Set(nodes.map(n=>n.level)).size===2){
  const row=[...edges[0].rows][0]
  const into=edges.every(e=>e.to===focus),out=edges.every(e=>e.from===focus)
  if((into||out)&&row&&edges.every(e=>e.rows.size===1&&e.rows.has(row))){
   const mid={id:'sql:'+row.id,row,level:into?-0.5:0.5,x:into?-COLUMN:COLUMN,y:0}
   for(const n of nodes)if(n!==focus)n.x=into?-2*COLUMN:2*COLUMN
   for(const e of edges){
    e.source=e.from;e.target=e.to
    if(into)e.to=mid;else e.from=mid
   }
   edges.push({from:into?mid:focus,to:into?focus:mid,rows:new Set([row])})
   nodes.push(mid)
  }
 }
 return result
}

// Curves connect the visible node boundaries. Same-level and return paths
// are routed away from the node rectangles so cycles stay inspectable.
export function connectionPath(from,to,top){
 const x=from.x,y=from.y,u=to.x,v=to.y
 if(x===u){
  const side=x<0?-1:1,port=x+side*HALF,bend=port+side*44
  return 'M '+port+' '+y+' C '+bend+' '+y+' '+bend+' '+v+' '+(port+side*4)+' '+v
 }
 if(x>u||u-x>COLUMN+76){
  const a=x+HALF,b=u-HALF-PORT_GAP,h=top-22
  return 'M '+a+' '+y+' Q '+(a+24)+' '+y+' '+(a+24)+' '+(y-24)+' V '+(h+14)+' Q '+(a+24)+' '+h+' '+(a+10)+' '+h+' H '+(b-10)+' Q '+(b-24)+' '+h+' '+(b-24)+' '+(h+14)+' V '+(v-24)+' Q '+(b-24)+' '+v+' '+b+' '+v
 }
 const a=x+HALF,b=u-HALF-PORT_GAP,m=(a+b)/2
 return 'M '+a+' '+y+' C '+m+' '+y+' '+m+' '+v+' '+b+' '+v
}

// Highlight all directed paths through a node without following unrelated
// sibling branches through a shared ancestor.
export function tracePaths(edges,node){
 const lit=new Set()
 for(const forward of [true,false]){
  const out=new Map()
  for(const edge of edges){
   const key=forward?edge.from:edge.to
   if(!out.has(key))out.set(key,[])
   out.get(key).push(edge)
  }
  const seen=new Set([node])
  for(const n of seen)for(const e of out.get(n)||[]){
   lit.add(e)
   seen.add(forward?e.to:e.from)
  }
 }
 return lit
}
