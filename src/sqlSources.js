// User-supplied identifiers are evidence even when no dictionary is installed.
// Keep the original spelling for the prompt. Compare whole names, never stems.
import {scanTokens,isComment,parseTables} from './process.js'

const low=name=>name.toLowerCase()
const unique=names=>[...new Map(names.map(name=>[low(name),name])).values()]
const simple=/^[a-z_][\w$]*(?:\.[a-z_][\w$]*)*$/i

function readSources(text,comments=[],qualifiers){
 const reads=[],statement=[]
 function flush(){
  if(!statement.length)return
  parseTables(statement.map(t=>t.text),(name,first,next)=>{
   const start=statement[first].start,last=statement[next-1]
   if(!name||name.startsWith('$')||text[last.end]==='{'||statement[next]?.text==='$')return
   if(/^distinct$/i.test(statement[first-2]?.text))return // IS DISTINCT FROM
   reads.push({name,key:low(name),start,end:last.end,last})
  })
  statement.length=0
 }
 for(const token of scanTokens(text)){
  if(isComment(token.text))comments.push(token)
  else if(/^[;；。]$/.test(token.text))flush()
  else{
   if(qualifiers&&token.text==='.'&&statement.length){
    const part=statement.at(-1).text.replace(/^["`\[]|["`\]]$/g,'')
    qualifiers.add(low(part))
   }
   statement.push(token)
  }
 }
 flush()
 return reads
}

// An explicit request to replace/remove a source supersedes the draft.
// A change of grain, output fields, filters or aliases does not.
function replacesSource(text){
 const intent=text.replace(/(?:不要|禁止|无需|不允许)(?:替换|更换|切换|删除|移除|改用)/g,'')
 return /(?:替换|更换|切换|去掉|删除|移除|不用|不再使用|换掉)(?:该|原|这个|这张|来源|数据|物理|左|右)*表/.test(intent)||
  /(?:改用|换用|换成|替换为|替换成|改为|改成|不再使用|去掉|移除|不用)\s*(?:表\s*)?["`\[]?[a-z_]\w*["`\]]?\s*\./i.test(intent)||
  /\b(?:replace|remove|swap|switch)\s+(?:the\s+)?(?:table\b|\w+\.)/i.test(intent)
}
export function requestedSources(request,draft=[],named=new Set()){
 const text=request.replace(/^[ \t]*```\w*[ \t]*$/gm,'')
 if(replacesSource(text))return []
 const query=/\bselect\b/i.test(text)
 if(/\b(?:from|join)\b/i.test(text)){
  const reads=readSources(text).filter(r=>query||r.name.includes('.')||named.has(r.key)||/^["`\[]/.test(r.last.text))
  if(reads.length)return unique([...(query?[]:draft),...reads.map(r=>r.name)])
 }
 // In prose a qualified table can be named directly. Never interpret the
 // alias.column pairs of pasted SQL as tables.
 if(query)return draft
 const mentioned=[...text.matchAll(/\b[a-z_][\w$]*(?:\.[a-z_][\w$]*)+/gi)]
  .filter(m=>named.has(low(m[0]))||/(?:表|查询|统计|使用|来自|改用|基于|从|用)\s*$/u.test(text.slice(Math.max(0,m.index-15),m.index)))
  .map(m=>m[0])
 return unique([...draft,...mentioned])
}

// Older sessions have the full request but predate the explicit source list.
export function turnSources(turn){
 return !turn||turn.manual?[]:turn.sources??requestedSources(turn.request||'')
}

// A small edit in the last component of a long name is a review suggestion,
// never permission to rewrite SQL. Distinct schemas and ambiguous pairs stay separate.
function near(a,b){
 const dot=a.lastIndexOf('.')+1
 if(dot!==b.lastIndexOf('.')+1||a.slice(0,dot)!==b.slice(0,dot))return false
 const n=Math.min(a.length,b.length),max=Math.max(a.length,b.length)
 if(n-dot<6||max-n>3)return false
 let head=dot,tail=0
 while(head<n&&a[head]===b[head])head++
 while(tail<n-head&&a[a.length-1-tail]===b[b.length-1-tail])tail++
 return max-head-tail<=Math.min(3,Math.floor((n-dot)/4))
}

export function conflictingSource(names){
 const keys=new Set(names.map(low))
 return name=>{
  const key=low(name)
  if(keys.has(key))return false
  for(const source of keys)if(near(source,key))return true
  return false
 }
}

// Compare qualified identifiers in explanations separately. A comment never
// satisfies a missing FROM/JOIN and dynamic filter templates are left intact.
function commentSources(comments){
 const refs=new Map()
 for(const comment of comments){
  if(comment.text.includes('${'))continue
  for(const m of comment.text.matchAll(/["`\[]?\b[a-z_][\w$]*["`\]]?(?:\.["`\[]?[a-z_][\w$]*["`\]]?)+/gi)){
   const name=m[0].replace(/["`\[\]]/g,''),key=low(name)
   const start=comment.start+m.index,end=start+m[0].length
   const tail=name.split('.').at(-1),pos=start+m[0].lastIndexOf(tail)
   if(!refs.has(key))refs.set(key,[])
   refs.get(key).push({name,key,start,end,last:{start:pos,end:pos+tail.length,text:tail}})
  }
 }
 return refs
}

// Only replace the table token, preserving schema spelling, quote style,
// whitespace, aliases and any inline comments. No general SQL find/replace.
function restoreEdits(occurrences,expected){
 const name=expected.split('.').at(-1)
 const edits=[]
 for(const {last,key} of occurrences){
  if(!simple.test(key)||!simple.test(expected))return []
  const raw=last.text,quoted=/^["`\[]/.test(raw)
  const inner=quoted?raw.slice(1,-1):raw
  if(!simple.test(inner))return []
  const value=inner.slice(0,inner.lastIndexOf('.')+1)+name
  edits.push({start:last.start,end:last.end,text:quoted?raw[0]+value+raw.at(-1):value})
 }
 return edits
}

export function checkSources(sql,expected,allowed){
 if((!expected.length&&!allowed)||!sql.trim())return []
 const comments=[],qualifiers=new Set(),actual=new Map(),wanted=new Map(expected.map(name=>[low(name),name]))
 for(const read of readSources(sql,comments,qualifiers)){
  if(!actual.has(read.key))actual.set(read.key,[])
  actual.get(read.key).push(read)
 }
 const absent=[...wanted.keys()].filter(key=>!actual.has(key))
 const added=[...actual.keys()].filter(key=>!wanted.has(key))
 const notes=commentSources(comments)
 const issues=absent.slice(0,30).map(key=>{
  const original=wanted.get(key),candidates=added.filter(other=>near(key,other))
  const match=candidates.length===1&&absent.filter(x=>near(x,candidates[0])).length===1
  const other=match?candidates[0]:absent.length===1&&added.length===1?added[0]:null
  const issue={source:true,original,message:'未找到指定来源表 '+original}
  if(!other)return issue
  const group=actual.get(other),{start,end,name}=group[0]
  const line=sql.slice(0,start).split('\n').length
  // A bare table name may also qualify columns. Changing only the FROM in
  // that case could break expressions or confuse a same-named alias.
  const safe=match&&!qualifiers.has(other.split('.').at(-1))&&!qualifiers.has(other)
  const edits=safe?restoreEdits([...group,...(notes.get(other)||[])],original):[]
  return {...issue,start,end,line,edits,found:name,message:'指定表为 '+original+'，草稿使用了 '+name}
 })
 if(allowed){
  const permitted=new Set([...allowed,...expected].map(low))
  for(const key of added){
   if(issues.length>=30)break
   if(permitted.has(key)||issues.some(it=>it.found&&low(it.found)===key))continue
   const {start,end,name}=actual.get(key)[0]
   issues.push({source:true,unexpected:name,start,end,line:sql.slice(0,start).split('\n').length,
    message:'使用了所选范围以外的表 '+name+'，请移除该引用或调整来源。'})
  }
 }
 for(const [key,group] of notes){
  if(issues.length>=30)break
  if(actual.has(key)||wanted.has(key))continue
  const matches=[...wanted.keys()].filter(k=>actual.has(k)&&near(k,key))
  if(matches.length!==1)continue
  const original=wanted.get(matches[0]),{name,start,end}=group[0]
  issues.push({source:true,comment:true,original,found:name,start,end,line:sql.slice(0,start).split('\n').length,
   edits:restoreEdits(group,original),message:'说明中的 '+name+' 与来源表 '+original+' 不一致'})
 }
 return issues
}

export function restoreSource(sql,edits){
 let result='',cursor=0
 for(const {start,end,text} of [...edits].sort((a,b)=>a.start-b.start)){
  result+=sql.slice(cursor,start)+text
  cursor=end
 }
 return result+sql.slice(cursor)
}
