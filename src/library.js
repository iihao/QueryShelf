// Derived only from the archive and the current catalog. Nothing here moves files.
export const kinds=['SQL','MD','HTML','JSON']
export const groupLabels={date:'按日期',tag:'按首个标签',schema:'按主表库',type:'按类型',split:'按拆分组',none:'不分组'}
export const sortLabels={auto:'默认排序',modified:'最近修改',name:'名称顺序',old:'最早归档',new:'最新归档'}
const typeNames={SQL:'SQL',MD:'Markdown 文档',HTML:'HTML 文档',JSON:'JSON 数据'}
const byName=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'}).compare
const lower=s=>String(s||'').toLowerCase()
export const isDDL=r=>r.kind==='SQL'&&!!(r.ddl||r.analysis?.defs?.length)
export const schemaOf=name=>name.split('.').slice(0,-1).join('.').toLowerCase()
export const modified=r=>Math.max(r.time,r.modified||0)
export function criteria(raw={}){
 const out={}
 for(const key of ['kind','tag','ref','schema','q']){
  if(typeof raw[key]==='string'&&raw[key].trim())out[key]=raw[key].trim()
 }
 if(out.ref&&['sql','docs'].includes(raw.role))out.role=raw.role
 // Keep old saved DDL searches scoped to definitions.
 const legacy=out.kind==='DDL'
 if(legacy)out.kind='SQL'
 if(!kinds.includes(out.kind))delete out.kind
 if(raw.star)out.star=true
 if(raw.untagged&&!out.tag)out.untagged=true
 if(out.role!=='docs'&&(!out.kind||out.kind==='SQL')){
  if(legacy||raw.ddl==='only')out.ddl='only'
  else if(raw.ddl==='include'&&!out.tag&&!out.untagged)out.ddl='include'
 }
 if([1,7,30,90].includes(Number(raw.days)))out.days=Number(raw.days)
 return out
}
export function viewKey(f){
 return f.tag?'#'+f.tag:f.untagged?'未打标签':f.star?'我的收藏':'全部片段'
}
export function catalogIndex(rows,map){
 const schemas=new Map(),tables=new Map(),counts=new Map()
 const docs=rows.map(row=>{
  const kind=row.kind,ddl=isDDL(row),refs=[],seen=new Set()
  counts.set(kind,(counts.get(kind)||0)+1)
  for(const ref of row.refs||[]){
   const key=lower(ref.name)
   if(seen.has(key))continue
   seen.add(key)
   const entry=map.get(key)
   const name=entry?.name||ref.name,schema=schemaOf(name)
   if(!tables.has(key))tables.set(key,{name,key,schema,comment:entry?.chineseName||entry?.comment||'',entry})
   const t=tables.get(key)
   refs.push(t)
  }
  const dbs=new Set(refs.map(t=>t.schema))
  for(const db of dbs){
   if(!schemas.has(db))schemas.set(db,{regular:0,ddl:0})
   schemas.get(db)[ddl?'ddl':'regular']++
  }
  const target=row.refs?.find(r=>r.definition||r.write)
  const primary=target?tables.get(lower(target.name)):refs[0]
  const tags=ddl?[]:row.tags||[]
  return {row,kind,ddl,refs,primary,dbs,title:lower(row.name),tags:tags.map(t=>'#'+lower(t)).join('\n'),
   links:refs.map(t=>t.key+'\n'+lower(t.comment)).join('\n'),file:lower(row.file)+'\n'+lower(row.groupName)}
 })
 return {docs,counts,schemas:[...schemas].sort(([a],[b])=>byName(a,b)),tables:[...tables.values()].sort((a,b)=>byName(a.name,b.name))}
}
const midnight=(now,offset)=>new Date(now.getFullYear(),now.getMonth(),now.getDate()-offset).getTime()
function matchText(doc,words){
 let score=0,snippet=''
 for(const word of words){
  if(doc.title.includes(word))score+=doc.title===word?15:9
  else if(doc.tags.includes(word))score+=8
  else if(doc.links.includes(word))score+=6
  else if(doc.file.includes(word))score+=3
  else {
   doc.body??=lower(doc.row.body)
   let source=doc.row.body,at=doc.body.indexOf(word)
   if(at<0){
    doc.raw??=doc.row.raw===doc.row.body?doc.body:lower(doc.row.raw)
    at=doc.raw.indexOf(word);source=doc.row.raw
   }
   if(at<0)return null
   if(!snippet)snippet=(at>12?'…':'')+source.slice(Math.max(0,at-12),at+66).replace(/\s+/g,' ')
   score++
  }
 }
 return {score,snippet}
}
export function findDocuments(index,f,sort='auto',now=new Date()){
 const words=[...new Set(lower(f.q).split(/\s+/).filter(Boolean))]
 const since=f.days?midnight(now,f.days-1):0
 const onlyDDL=f.role==='docs'||f.ddl==='only'
 const showDDL=(onlyDDL||f.ddl==='include')&&!f.tag&&!f.untagged
 const hits=[]
 for(const doc of index.docs){
  const {row,kind,ddl,refs,dbs}=doc
  if(ddl?!showDDL:onlyDDL)continue
  if(f.kind&&kind!==f.kind||f.star&&!row.star||f.tag&&!row.tags?.includes(f.tag)||f.untagged&&row.tags?.length||
     f.schema&&!dbs.has(f.schema.slice(1))||f.ref&&!refs.some(t=>t.key===f.ref&&(!f.role||t.entry?.[f.role].has(row)))||since&&row.time<since)continue
  const match=matchText(doc,words)
  if(match)hits.push({doc,...match})
 }
 hits.sort((x,y)=>{
  const a=x.doc.row,b=y.doc.row
  const diff=sort==='name'?byName(a.name,b.name):sort==='modified'?modified(b)-modified(a):sort==='old'?a.time-b.time:sort==='auto'?y.score-x.score:0
  return diff||b.time-a.time||byName(a.id,b.id)
 })
 return {hits,words}
}
function dateGroup(time,now){
 if(time>=midnight(now,0))return '今天'
 if(time>=midnight(now,1))return '昨天'
 if(time>=midnight(now,6))return '过去一周'
 const d=new Date(time)
 return d.getFullYear()+' 年 '+(d.getMonth()+1)+' 月'
}
// Each document occurs once, including multi-tag and cross-schema queries.
// Prefixes distinguish empty values from real labels like “未打标签”.
export function groupDocuments(hits,mode,sort='auto',now=new Date()){
 const groups=new Map()
 for(const hit of hits){
  const {row,kind,primary}=hit.doc
  let key='',name=''
  if(mode==='type'){key=kind;name=typeNames[kind]}
  if(mode==='tag'){key=hit.doc.ddl?'无需标签':row.tags?.length?'#'+row.tags[0]:'';name=key||'未打标签'}
  if(mode==='schema'){key=primary?'@'+primary.schema:'';name=primary?primary.schema||'未指定库':'无关联表'}
  if(mode==='split'){key=row.group||'';name=key?row.groupName||'拆分组':'独立片段'}
  if(mode==='date')key=name=dateGroup(sort==='modified'?modified(row):row.time,now)
  if(!groups.has(key))groups.set(key,{name,key,items:[]})
  groups.get(key).items.push(hit)
 }
 const list=[...groups.values()]
 if(mode==='split')for(const g of list)if(g.key)g.items.sort((a,b)=>a.doc.row.groupIndex-b.doc.row.groupIndex)
 return list
}

// Use only tags already assigned to other SQL touching an exact table name.
// A sibling matching several tables counts once per tag.
export function tagSuggestions(row,map){
 if(row.kind!=='SQL'||isDDL(row)||row.tags?.length)return []
 const seen=new Set([row]),scores=new Map()
 for(const ref of row.refs||[]){
  const table=map.get(lower(ref.name))
  if(!table)continue
  for(const other of [...table.sql,...table.docs]){
   if(seen.has(other)||isDDL(other))continue
   seen.add(other)
   for(const tag of other.tags||[]){
    if(!scores.has(tag))scores.set(tag,{tag,name:table.name,count:0})
    scores.get(tag).count++
   }
  }
 }
 return [...scores.values()].sort((a,b)=>b.count-a.count||byName(a.tag,b.tag)).slice(0,2)
}
