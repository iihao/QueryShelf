// Pure helpers for QueryShelf's local-first team knowledge library.
// The public shell owns these rules; the private Git repository owns the data.
export const TEAM_MANIFEST='queryshelf.team.json'
export const TEAM_FORMAT='queryshelf-team'
export const TEAM_SCHEMA=1

const kinds=new Set(['SQL','MD','HTML','JSON'])
const list=x=>Array.isArray(x)?x:[]
const isText=x=>typeof x==='string'&&x.trim().length>0
const safeId=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(x)
const pairList=x=>[...new Set(list(x).map(v=>String(v||'').trim()).filter(Boolean))]

export function normalizeTeamPayload(raw){
 const data=raw&&typeof raw==='object'?raw:{}
 if(!data.configured)return {configured:false,path:data.path||'',manifest:{},state:{},rows:[],standards:[],books:[],bindings:{},lineage:{},problems:list(data.problems)}
 if(data.state?.cloud&&data.cloudFiles){
  const groups={rows:[],standards:[],books:[],bindings:{},lineage:{}}
  for(const [path,row] of Object.entries(data.cloudFiles)){
   const type=path.split('/')[0]
   if(type==='bindings')groups.bindings[row.key]=row.bookId
   if(type==='lineage')groups.lineage[row.rowId]=row
   if(type==='codebooks')groups.books.push(row)
   if(type==='rows'||type==='standards')groups[type].push(row)
  }
  return normalizeTeamPayload({...data,...groups,cloudFiles:null})
 }
 const rows=[],standards=[],books=[],lineage={},problems=list(data.problems).filter(Boolean)
 for(const source of list(data.rows)){
  if(!source||typeof source!=='object'||!safeId(source.id)||!isText(source.name)||!kinds.has(source.kind))continue
  const body=typeof source.body==='string'?source.body:typeof source.raw==='string'?source.raw:''
  if(!body.trim())continue
  const raw=typeof source.raw==='string'?source.raw:body
  const time=Number(source.time)
  rows.push({...source,team:true,raw,body,time:Number.isFinite(time)?time:0,ddl:source.ddl===true,refs:[],tips:list(source.tips)})
 }
 for(const source of list(data.standards)){
  if(!source||!safeId(source.id)||!isText(source.name)||!isText(source.sql))continue
  standards.push({...source,team:true,aliases:list(source.aliases).filter(Boolean),note:source.note||'',enabled:source.enabled!==false})
 }
 const bookIds=new Set()
 for(const source of list(data.books)){
  if(!source||!safeId(source.id)||!isText(source.name)||!Array.isArray(source.items))continue
  const items=source.items.filter(x=>x&&typeof x.value==='string'&&typeof x.label==='string')
  books.push({...source,team:true,name:source.name,items,source:typeof source.source==='string'?source.source:''})
  bookIds.add(source.id)
 }
 const bindings={}
 if(data.bindings&&typeof data.bindings==='object')for(const [key,id] of Object.entries(data.bindings)){
  if(typeof id==='string'&&bookIds.has(id))bindings[key]=id
 }
 if(data.lineage&&typeof data.lineage==='object')for(const [id,spec] of Object.entries(data.lineage)){
  if(!safeId(id)||!spec||typeof spec!=='object')continue
  lineage[id]={upstream:pairList(spec.upstream),downstream:pairList(spec.downstream)}
 }
 const state=data.state&&typeof data.state==='object'?data.state:{}
 return {configured:true,path:data.path||'',repo:data.repo||'',manifest:data.manifest||{},rows,standards,books,bindings,lineage,state,problems}
}

// Team rows win over an older private copy of the same stable ID. Other
// personal rows remain available to local catalog, search and AI retrieval.
export function combineRows(personal,team){
 const byId=new Map()
 for(const row of list(personal))if(row?.id)byId.set(row.id,row)
 for(const row of list(team))if(row?.id)byId.set(row.id,row)
 return [...byId.values()].sort((a,b)=>(Number(b.time)||0)-(Number(a.time)||0))
}
export function combineRules(personal,team){
 const shared=new Set(list(team).map(r=>r?.id))
 return [...list(team),...list(personal).filter(r=>!shared.has(r?.id))]
}
export function combineLineage(personal,team){
 return {...(personal||{}),...(team||{})}
}
export function combineBooks(personalDb,teamBooks,teamBindings){
 const personal=list(personalDb?.books)
 const team=list(teamBooks)
 const shared=new Set(team.map(b=>b?.id))
 const books=[...team,...personal.filter(b=>!shared.has(b?.id))].filter(b=>b&&b.id)
 const bindings={...(personalDb?.bindings||{}),...(teamBindings||{})}
 return {version:2,books,bindings}
}
export function bindingId(bookId){return String(bookId)}

// Display GitHub logins with @; local/shared-drive signatures are shown as-is.
export function creatorLabel(name){
 const value=String(name||'').trim()
 if(!value)return ''
 return /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(value)?'@'+value:value
}
