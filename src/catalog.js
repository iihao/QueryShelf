import {tokens,scanTokens,isComment,parseTables,splitStatements} from './process.js'
const clean=s=>(s||'').replace(/^[`"'\[]|[`"'\]]$/g,'').replaceAll("''","'").replaceAll('""','"').replaceAll('``','`').replaceAll(']]',']')
const low=s=>String(s).toLowerCase()
const chinese=(comment,name)=>[comment,name].find(v=>v&&/[\p{Script=Han}]/u.test(v))||''
function commentValue(p,i){
 if(p[i]==='=')i++
 if(/^[ne]$/i.test(p[i]||'')&&p[i+1]?.startsWith("'"))i++
 return low(p[i]||'')==='null'?'':clean(p[i])
}
function identifier(t,i){
 if(!t[i])return {name:'',i}
 let name=clean(t[i++])
 while(t[i]==='.'&&t[i+1])name+='.'+clean(t[++i]),i++
 return {name,i}
}
// Split a parenthesised list (start is just past '(') on top-level commas.
// Angle brackets count only for generic types (ARRAY<..>, MAP<k,v>) and are
// reset when a paren group closes, so CHECK (a < b) cannot swallow fields.
function group(t,start){
 const parts=[[]]
 let paren=0,angle=0
 for(let i=start;i<t.length;i++){
  const x=t[i],prev=t[i-1]
  if(x==='(')paren++
  else if(x===')'){
   if(paren===0)return {parts,end:i+1}
   paren--;if(paren===0)angle=0
  }
  else if(x==='<'&&paren===0&&prev&&/^[\p{L}_]/u.test(prev)&&t[i+1]&&/^[\p{L}_]/u.test(t[i+1]))angle++
  else if(x==='>'&&angle>0)angle--
  if(paren===0&&angle===0&&x===',')parts.push([])
  else parts.at(-1).push(x)
 }
 return {parts,end:t.length}
}
function fields(parts,partition=false){
 const result=[],keys=[]
 for(let p of parts){
  let l=p.map(low)
  if(!p.length)continue
  if(['primary','constraint','foreign','unique','key','check','index','like','fulltext','exclude','period'].includes(l[0])){
   const i=l.indexOf('primary')
   if(i>=0){
    const close=p.indexOf(')',i)
    keys.push(...p.slice(i+3,close<0?p.length:close).filter(x=>x!==',').map(clean))
   }
   continue
  }
  const at=l.indexOf('comment',1),stop=l.findIndex((x,i)=>i>0&&['not','null','default','comment','primary','unique','references','constraint','generated','auto_increment','check','collate','encode'].includes(x))
  const type=p.slice(1,stop<0?undefined:stop).join(' ').replace(/\s+([(),<>])/g,'$1').replace(/([(<>]) /g,'$1').replace(/< /g,'<').replace(/ >/g,'>').replace(/\s+:/g,':').toUpperCase()
  const start=l.indexOf('default',1)
  const rest=start<0?[]:p.slice(start+1)
  const end=rest.findIndex((v,i)=>i>0&&['not','comment','primary','unique','references','constraint','check','collate','encode'].includes(low(v)))
  const defaultValue=rest.slice(0,end<0?undefined:end).join(' ').replace(/\s+([(),])/g,'$1').replace(/\( /g,'(')
  result.push({name:clean(p[0]),type,comment:at<0?'':commentValue(p,at+1),pk:l.includes('primary'),required:l.join(' ').includes('not null'),partition,defaultValue,unique:l.includes('unique'),autoIncrement:l.includes('auto_increment')})
 }
 const keySet=new Set(keys.map(low))
 for(const f of result)if(keySet.has(low(f.name)))f.pk=true
 return result
}
const KINDS=['table','view','column','schema','database','index','function','procedure','sequence','type','trigger','projection','materialized']
// Parse one statement into zero or more definitions. A statement may define
// several datasets (DROP TABLE a,b / RENAME TABLE a TO b, c TO d / ...).
function definitions(t){
 const l=t.map(low),action=l[0]
 if(!['create','drop','alter','truncate','comment','rename','grant','revoke'].includes(action))return []
 const defs=[]
 const push=d=>{if(d&&d.name)defs.push(d);return d}
 const base=(name,kind)=>({name,action,kind,fields:[],changes:[],table:['table','view','column'].includes(kind)})
 // GRANT/REVOKE ... ON [TABLE|SEQUENCE|...] name TO/FROM ...
 if(action==='grant'||action==='revoke'){
  const on=l.indexOf('on')
  if(on<0)return []
  let i=on+1,kind='table'
  if(KINDS.includes(l[i])){kind=l[i]==='materialized'?'view':l[i];i++}
  if(l[i]==='all')return [] // GRANT ... ON ALL TABLES IN SCHEMA x: no single dataset
  const {name}=identifier(t,i)
  return name?[base(name,kind)]:[]
 }
 // COMMENT ON <kind> name IS '...'
 if(action==='comment'){
  let i=1;if(l[i]==='on')i++
  let kind='table'
  if(KINDS.includes(l[i])){kind=l[i]==='materialized'?'view':l[i];i++}
  let {name,i:j}=identifier(t,i)
  if(!name)return []
  const d=base(name,kind)
  const comment=commentValue(t,j+1)
  if(kind==='column'){
   const a=name.split('.');d.changes.push({op:'comment',name:a.pop(),comment});d.name=a.join('.')
   if(!d.name)return []
  }else d.comment=comment
  return [d]
 }
 // RENAME TABLE a TO b [, c TO d]
 if(action==='rename'){
  let i=1;if(l[i]==='table'||l[i]==='view')i++
  while(i<t.length){
   const from=identifier(t,i);i=from.i
   if(l[i]!=='to')break
   const to=identifier(t,i+1);i=to.i
   if(from.name&&to.name){const d=base(from.name,'table');d.renameTo=to.name;defs.push(d)}
   if(t[i]!==',')break
   i++
  }
  return defs
 }
 // Locate the object kind, skipping modifiers:
 // CREATE OR REPLACE GLOBAL TEMPORARY TABLE, CREATE UNIQUE INDEX,
 // CREATE MATERIALIZED VIEW, DROP TEMPORARY TABLE, TRUNCATE TABLE ONLY...
 let i=1
 const modifiers=new Set(['or','replace','global','local','temp','temporary','external','unique','materialized','recursive'])
 while(modifiers.has(l[i]))i++
 let kind=l[i]
 if(kind==='materialized'){kind='view';i++}
 if(!KINDS.includes(kind)){
  // CREATE PROJECTION / CREATE <unknown> name: kind is the word itself.
  if(action==='create'&&kind){i++}
  else if(action==='truncate'){kind='table'}
  else if(action==='alter'){kind='table'}
  else return []
 }else i++
 if(kind==='materialized')kind='view'
 const skipNoise=()=>{
  while(['if','not','exists','only','concurrently'].includes(l[i]))i++
 }
 // DROP / TRUNCATE: comma-separated name list.
 if(action==='drop'||action==='truncate'){
  skipNoise()
  while(i<t.length){
   const {name,i:j}=identifier(t,i);i=j
   if(!name)break
   const d=base(name,kind)
   if(kind==='index'&&l[i]==='on'){const on=identifier(t,i+1);d.on=on.name;i=on.i}
   defs.push(d)
   while(['cascade','restrict'].includes(l[i]))i++
   if(t[i]!==',')break
   i++;skipNoise()
  }
  return defs
 }
 skipNoise()
 // CREATE INDEX [name] ON table (cols) / CREATE TRIGGER name ... ON table
 if(kind==='index'&&action==='create'){
  let name=''
  if(l[i]!=='on'){const r=identifier(t,i);name=r.name;i=r.i}
  const d=base(name||'(未命名索引)','index')
  if(l[i]==='on'){const on=identifier(t,i+1);d.on=on.name}
  return [d]
 }
 let {name,i:j}=identifier(t,i)
 if(!name)return []
 const d=base(name,kind)
 if(kind==='trigger'){
  const on=l.indexOf('on',j)
  if(on>=0)d.on=identifier(t,on+1).name
  return [d]
 }
 if(action==='create'&&['table','view'].includes(kind)){
  if(t[j]==='('){
   const g=group(t,j+1);d.fields=fields(g.parts);j=g.end
   // CREATE TABLE n (LIKE o) form
   const likeAt=g.parts.findIndex(p=>low(p[0]||'')==='like')
   if(likeAt>=0)d.like=identifier(g.parts[likeAt],1).name
  }
  if(l[j]==='like'){
   let k=j+1;if(t[k]==='(')k++
   d.like=identifier(t,k).name
  }
  const end=l.indexOf('as',j),limit=end<0?t.length:end
  for(let k=j;k<limit;k++){
   if(l[k]==='comment')d.comment=commentValue(t,k+1)
   if(l[k]==='partitioned'&&t[k+2]==='('){
    const g=group(t,k+3);d.fields.push(...fields(g.parts,true));k=g.end-1
   }
  }
 }
 if(action==='alter'){
  for(let a of group(t,j).parts){
   if(!a.length)continue
   let op=low(a.shift()||'')
   if(['column','columns'].includes(low(a[0]||'')))a.shift()
   if(low(a[0]||'')==='if')a.splice(0,low(a[1]||'')==='not'?3:2)
   if(op==='rename'&&low(a[0]||'')==='to'){d.renameTo=identifier(a,1).name;continue}
   if(op==='add'||op==='modify'||op==='alter'&&low(a[1]||'')!=='type'){
    const list=fields(a[0]==='('?group(a,1).parts:[a])
    for(const field of list)if(field.name)d.changes.push({op:op==='add'?'add':'modify',field,name:field.name})
   }else if(op==='drop'&&a.length===1)d.changes.push({op,name:clean(a[0])})
   else if(op==='rename'&&low(a[1]||'')==='to')d.changes.push({op,name:clean(a[0]),to:clean(a[2])})
   else if(op==='alter'&&low(a[1]||'')==='type')d.changes.push({op:'type',name:clean(a[0]),type:a.slice(2).join('').toUpperCase()})
  }
 }
 return [d]
}
// References contributed by one definition statement.
function defRefs(t,defs){
 const refs=[],seen=new Set()
 const add=(name,write,definition)=>{
  if(!name)return
  const key=low(name)+'|'+(write?'w':'r')
  if(seen.has(key))return
  seen.add(key);refs.push(definition?{name,write,definition:true}:{name,write})
 }
 for(const d of defs){
  if(d.action==='grant'||d.action==='revoke'){add(d.name,false);continue}
  if(d.kind==='index'||d.kind==='trigger'){add(d.on,false);continue}
  if(!['table','view','column'].includes(d.kind)){
   // projection and friends: sources come from the SELECT body.
   if(d.kind==='projection')for(const r of parseTables(t))if(!r.write)add(r.name,false)
   continue
  }
  add(d.name,true,true)
  if(d.renameTo)add(d.renameTo,true,true)
  if(d.like)add(d.like,false)
 }
 // Reads inside the statement (CTAS / CREATE VIEW / FK REFERENCES / LIKE).
 // Only for create-table/view so COMMENT/ALTER/DROP bodies stay clean.
 if(defs.some(d=>d.action==='create'&&['table','view'].includes(d.kind))){
  for(const r of parseTables(t))if(!r.write)add(r.name,false)
 }
 return refs
}
export function analyze(raw){
 const refs=[],defs=[],edges=[],queries=[],datasets=[]
 const refByKey=new Map(),edgeSeen=new Set(),querySeen=new Set()
 const statements=splitStatements(tokens(raw))
 statements.forEach((t,index)=>{
  const stmtDefs=definitions(t)
  defs.push(...stmtDefs)
  const list=stmtDefs.length?defRefs(t,stmtDefs):parseTables(t)
  const writes=[],reads=[],wSeen=new Set(),rSeen=new Set()
  for(const a of list){
   const bucket=a.write?writes:reads,bSeen=a.write?wSeen:rSeen
   if(!bSeen.has(low(a.name))){bSeen.add(low(a.name));bucket.push(a.name)}
   const key=low(a.name)+'|'+(a.write?'w':'r')
   if(!refByKey.has(key)){refByKey.set(key,a);refs.push(a)}
   else if(a.definition)refByKey.get(key).definition=true
  }
  // Lineage is per-statement: reads of one dataset never edge into another.
  for(const read of reads)for(const write of writes){
   if(low(read)===low(write))continue
   const key=low(read)+'->'+low(write)
   if(!edgeSeen.has(key)){edgeSeen.add(key);edges.push([read,write])}
  }
  if(!stmtDefs.length||reads.length){
   for(const a of list)if(!querySeen.has(low(a.name))){querySeen.add(low(a.name));queries.push(a.name)}
  }
  datasets.push({
   index,
   action:stmtDefs[0]?.action||low(t[0]||''),
   writes,reads,
   defs:stmtDefs.map(d=>({action:d.action,kind:d.kind,name:d.name}))
  })
 })
 return {defs,edges,queries,refs,datasets,statements:datasets}
}
// First definition that actually has a dictionary entry. Non-table DDL
// (projection/index/sequence/grant/...) returns null so callers fall back
// to the plain detail view instead of crashing on a missing entry.
export function dictionaryEntry(map,analysis){
 for(const d of analysis?.defs||[]){
  if(!['table','view','column'].includes(d.kind)||['grant','revoke'].includes(d.action))continue
  const e=d.name&&map.get(low(d.name))
  if(e)return e
 }
 return null
}
// ETL 血缘手工/注释指定：`-- @upstream: a, b` / `-- @downstream: c`，
// 也支持 `-- 上游表：a、b`、`-- 下游/输出/目标/结果表：c`。未指定的一侧继续用 SQL 自动解析。
export function lineageDirective(raw){
 const up=[],down=[]
 for(const line of String(raw||'').split(/\r?\n/)){
  const m=/^\s*--+\s*(?:@(upstream|downstream)|(上游表?|下游表?|输入表?|输出表?|目标表?|结果表?))\s*[:：]\s*(.+?)\s*$/i.exec(line)
  if(!m)continue
  const isDown=/downstream|下游|输出|目标|结果/i.test(m[1]||m[2]||'')
  const names=m[3].split(/[,，;；、\s]+/).map(s=>s.trim().replace(/^[`"'\[]|[`"'\]]$/g,'')).filter(Boolean)
  if(!names.length)continue
  ;(isDown?down:up).push(...names)
 }
 if(!up.length&&!down.length)return null
 const spec={}
 if(up.length)spec.upstream=[...new Set(up)]
 if(down.length)spec.downstream=[...new Set(down)]
 return spec
}
export function applyLineage(base,spec){
 const clean=list=>[...new Set((Array.isArray(list)?list:[]).map(s=>String(s??'').trim()).filter(Boolean))]
 const autoReads=[...new Set((base?.datasets||[]).flatMap(d=>d.reads||[]))]
 const autoWrites=[...new Set((base?.datasets||[]).flatMap(d=>d.writes||[]))]
 const reads=Array.isArray(spec?.upstream)?clean(spec.upstream):autoReads
 const writes=Array.isArray(spec?.downstream)?clean(spec.downstream):autoWrites
 const refs=[],seen=new Set()
 const push=(name,write,definition)=>{
  if(!name)return
  const k=low(name)+'|'+(write?'w':'r')
  if(seen.has(k))return
  seen.add(k);refs.push(definition?{name,write,definition:true}:{name,write})
 }
 for(const r of base?.refs||[])if(r.definition)push(r.name,!!r.write,true)
 for(const n of reads)push(n,false,false)
 for(const n of writes)push(n,true,false)
 const edges=[]
 for(const rd of reads)for(const wr of writes)if(low(rd)!==low(wr))edges.push([rd,wr])
 const queries=[...new Set([...reads,...writes])]
 return {...base,refs,queries,edges,
  datasets:[{index:0,action:base?.datasets?.[0]?.action||'select',writes,reads,defs:base?.datasets?.[0]?.defs||[]}]}
}
const parsedRows=new WeakMap()
export function catalog(rows,lineage){
 const map=new Map(),likes=[],renames=[]
 function entry(name){
  const key=low(name)
  if(!map.has(key))map.set(key,{name,up:new Map(),down:new Map(),docs:new Set(),sql:new Set(),fields:[],comment:''})
  return map.get(key)
 }
 // Rows arrive newest-first; apply definitions chronologically.
 rows.map((r,rowIndex)=>[r,rowIndex]).reverse().forEach(([r,rowIndex])=>{
  if(r.kind!=='SQL')return
  // Never serialize cached analysis or reuse an override as the parsed SQL.
  const cached=parsedRows.get(r)
  const base=cached&&cached.raw===r.raw?cached.analysis:analyze(r.raw)
  if(base!==cached?.analysis)parsedRows.set(r,{raw:r.raw,analysis:base})
  delete r.__baseAnalysis
  const spec=(lineage&&r.id&&lineage[r.id])||lineageDirective(r.raw)
  const a=spec?applyLineage(base,spec):base
  r.analysis=a
  r.refs=a.refs
  for(const n of a.queries)entry(n).sql.add(r)
  for(const [x,y] of a.edges){
   const src=entry(x),dst=entry(y)
   for(const [m,n] of [[src.down,dst],[dst.up,src]]){
    if(!m.has(n))m.set(n,new Set())
    m.get(n).add(r)
   }
  }
  a.defs.forEach((d,defIndex)=>{
   if(!d.name||!['table','view','column'].includes(d.kind)||['grant','revoke'].includes(d.action))return
   const e=entry(d.name)
   e.docs.add(r)
   if(d.like)likes.push({target:d.name,like:d.like})
   if(d.renameTo)renames.push({from:d.name,to:d.renameTo,rowIndex,defIndex,doc:r})
   // A storage projection may share the table's qualified name.
   if(d.action==='create'&&['table','view'].includes(d.kind)){
    if(d.fields.length)e.fields=d.fields.map(f=>({...f}))
    e.dropped=false
   }
   if(d.action==='drop'&&['table','view'].includes(d.kind))e.dropped=true
   if(d.comment!==undefined)e.comment=d.comment
   for(const c of d.changes){
    const i=e.fields.findIndex(f=>low(f.name)===low(c.name))
    if(c.field){
     if(i<0)e.fields.push({...c.field})
     else e.fields[i]={...e.fields[i],...c.field,comment:c.field.comment||e.fields[i].comment,pk:e.fields[i].pk||c.field.pk}
    }
    else if(i>=0){
     const f=e.fields[i]
     if(c.op==='drop')e.fields.splice(i,1)
     if(c.op==='rename')f.name=c.to
     if(c.op==='type')f.type=c.type
     if(c.op==='comment')f.comment=c.comment
    }
   }
  })
 })
 // Renames in chronological order (rows arrive newest-first).
 renames.sort((a,b)=>b.rowIndex-a.rowIndex||a.defIndex-b.defIndex)
 for(const {from,to,doc} of renames){
  const src=entry(from),dst=entry(to)
  dst.docs.add(doc)
  if(!dst.fields.length&&src.fields.length)dst.fields=src.fields.map(f=>({...f}))
  if(!dst.comment&&src.comment)dst.comment=src.comment
  dst.dropped=false
  if(low(from)!==low(to))src.dropped=true
 }
 for(const {target,like} of likes){
  const e=entry(target),src=map.get(low(like))
  if(src&&!e.fields.length&&src.fields.length)e.fields=src.fields.map(f=>({...f}))
 }
 for(const e of map.values()){
  e.chineseName=chinese(e.comment,e.name)
  for(const f of e.fields){
   f.chineseName=chinese(f.comment,f.name)
   f.nullable=!(f.required||f.pk)
  }
  e.columns=e.fields
 }
 return map
}
export function context(e){
 const schema=x=>({table:x.name,chineseName:x.chineseName,description:x.comment,dropped:!!x.dropped,columns:x.fields})
 return {version:1,focus:schema(e),upstream:[...e.up.keys()].map(schema),downstream:[...e.down.keys()].map(schema)}
}

// --- 4.4 混乱大 SQL 拆分 ---
// Slice original text into statement chunks on top-level ';'. Leading
// comments stay with the statement that follows them; comment-only tails
// attach to the previous chunk. Semicolons inside strings / quoted
// identifiers / dollar-quoted bodies / comments are single tokens and
// never split.
function statementChunks(raw){
 const text=String(raw??''),chunks=[]
 let start=0,hasCode=false
 for(const tok of scanTokens(text)){
  if(tok.text===';'){
   if(hasCode)chunks.push(text.slice(start,tok.end).trim())
   start=tok.end;hasCode=false
  }else if(!isComment(tok.text))hasCode=true
 }
 const tail=text.slice(start).trim()
 if(hasCode)chunks.push(tail)
 else if(tail&&chunks.length)chunks[chunks.length-1]+='\n'+tail
 return chunks.filter(Boolean)
}
// Main target table of one statement: definition target first (COMMENT ON
// COLUMN already resolves to its table), then the written table, then the
// first read table. SET/USE and friends have no target.
function statementTarget(chunk){
 const a=analyze(chunk),ds=a.datasets[0]
 const def=a.defs.find(d=>['table','view','column'].includes(d.kind)&&d.name)
 const target=def?.name||ds?.writes[0]||ds?.reads[0]||''
 return {target,action:(ds?.action||'sql').toUpperCase()}
}
function groupName(action,target,statements){
 const head=target?action+' · '+target:'杂项语句'
 return statements>1?head+'（'+statements+' 条）':head
}
function finishGroup(g){
 return {key:g.key,target:g.target,name:groupName(g.firstAction,g.target,g.texts.length),
  text:g.texts.join('\n'),statements:g.texts.length,actions:g.actions}
}
// 顶层语句是否为可拆分的查询：SELECT / WITH … SELECT（完整 CTE 查询算一条），
// 括号包裹的 SELECT 也算；嵌套子查询属于外层查询，不单独拆开。
function queryAction(chunk){
 const toks=scanTokens(chunk).filter(t=>!isComment(t.text)).map(t=>t.text.toLowerCase())
 let i=0
 while(toks[i]==='(')i++
 if(toks[i]==='select')return 'SELECT'
 if(toks[i]!=='with')return ''
 let j=i+1
 if(toks[j]==='recursive')j++
 while(j<toks.length){
  while(j<toks.length&&toks[j]!=='as'&&toks[j]!=='('&&toks[j]!==',')j++
  if(toks[j]==='('){let d=0;while(j<toks.length){if(toks[j]==='(')d++;else if(toks[j]===')'){d--;if(!d){j++;break}}j++}}
  if(toks[j]!=='as')return ''
  j++
  if(toks[j]==='not'&&toks[j+1]==='materialized')j+=2
  else if(toks[j]==='materialized')j++
  if(toks[j]!=='(')return ''
  let d=0
  while(j<toks.length){if(toks[j]==='(')d++;else if(toks[j]===')'){d--;if(!d){j++;break}}j++}
  if(toks[j]===','){j++;continue}
  break
 }
 return toks[j]==='select'?'WITH':''
}
// 只拆 SELECT / CTE 查询：每个顶层查询为一条完整片段（含其前导注释）；
// 非查询语句（DDL、COMMENT、INSERT/UPDATE 等）不单独拆，前导的并入下一条查询，
// 末尾的并入最后一条查询。整篇没有查询时不拆。
export function splitSQLQueries(raw){
 const chunks=statementChunks(raw)
 if(!chunks.length)return []
 const entries=chunks.map(chunk=>({chunk,act:queryAction(chunk)}))
 if(!entries.some(e=>e.act))return []
 const parts=[]
 let pending=[],attached=0
 const pushPart=(text,queryChunk,act)=>{
  const {target}=statementTarget(queryChunk)
  parts.push({target,action:act,name:'',text,statements:1+attached,actions:[act]})
  attached=0
 }
 for(const e of entries){
  if(!e.act){pending.push(e.chunk);attached++;continue}
  pushPart([...pending,e.chunk].join('\n'),e.chunk,e.act)
  pending=[]
 }
 if(pending.length){parts.at(-1).text+='\n'+pending.join('\n');parts.at(-1).statements+=pending.length}
 const bases=parts.map(p=>groupName(p.action,p.target,1))
 parts.forEach((p,i)=>{
  const same=bases.filter(b=>b===bases[i]).length
  p.key=low(p.target)+'#'+(i+1)
  p.name=bases[i]+(same>1?'（'+(bases.slice(0,i).filter(b=>b===bases[i]).length+1)+'/'+same+'）':'')
 })
 return parts
}
export function splitSQLGroups(raw){return splitSQLQueries(raw)}
export function splitSQLStatements(raw){return splitSQLQueries(raw)}
export function sqlStatementCount(raw){return statementChunks(raw).length}
export function shouldSplitSQL(parts,totalStatements){return (parts||[]).length>=2}
// 归档/手动拆分计划：至少两条 SELECT/CTE 查询才拆，否则 null（整段保留为一个片段）。
export function planSQLSplit(raw){
 const parts=splitSQLQueries(raw)
 return parts.length>=2?parts:null
}
