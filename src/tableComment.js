import {scanTokens,isComment} from './process.js'
import {analyze} from './catalog.js'

const objectKinds=new Set(['table','view'])
const modifiers=new Set(['or','replace','global','local','temp','temporary','external','materialized','recursive'])
const same=(a,b)=>a.toLowerCase()===b.toLowerCase()
const unsafe=()=>{throw Error('无法安全定位该表的注释，请在 DDL 原文中修改。')}

// catalog() applies comments chronologically. A later inline comment may
// supersede an earlier COMMENT ON statement, and vice versa.
export function findRenameSource(e){
 const rows=[...e.docs].reverse().filter(r=>r.kind==='SQL').sort((a,b)=>b.time-a.time)
 let create,other
 for(const r of rows){
  const defs=r.analysis?.defs||analyze(r.body||r.raw).defs
  for(const d of defs){
   if(!same(d.name,e.name))continue
   if(objectKinds.has(d.kind)){
    if(d.comment!==undefined)return r
    if(d.action==='create')create??=r
    if(d.action==='alter')other??=r
   }else if(d.kind==='column')other??=r
  }
 }
 return create||other
}

function identifierPart(text){
 if(!text)return
 if(/^[\p{L}\p{N}_$]+$/u.test(text))return text
 const end={'"':'"','`':'`','[':']'}[text[0]]
 if(end&&text.length>=2&&text.endsWith(end))return text.slice(1,-1).replaceAll(end+end,end)
}

// Only replace a single literal. Keep a possible N/E prefix, whitespace,
// original identifier quotes, comments, and all other SQL exactly as written.
function literal(tokens,i,standalone){
 if(tokens[i]?.text==='=')i++
 if(/^[ne]$/i.test(tokens[i]?.text))i++
 const token=tokens[i]
 if(!token||!(/^(?:null|'(?:[^'\\]|\\[\s\S]|'')*')$/i.test(token.text)))unsafe()
 if(standalone&&tokens[i+1])unsafe()
 if(tokens[i+1]&&!/^[\p{L}_]/u.test(tokens[i+1].text))unsafe()
 return token
}

function locate(tokens,table){
 const word=i=>tokens[i]?.text.toLowerCase()
 const action=word(0)
 let i=1
 if(action==='comment'){
  if(word(i++)!=='on')return
 }else if(action==='create'||action==='alter'){
  while(modifiers.has(word(i)))i++
 }else return
 const kind=word(i++)
 if(!objectKinds.has(kind)&&!(action==='comment'&&kind==='column'))return
 while(['if','not','exists','only'].includes(word(i)))i++
 const parts=[],quoted=[]
 while(true){
  const part=identifierPart(tokens[i]?.text)
  if(!part)return
  parts.push(part);quoted.push(tokens[i++].text)
  if(word(i)!=='.')break
  i++
 }
 if(kind==='column'){parts.pop();quoted.pop()}
 if(!same(parts.join('.'),table))return
 const target={kind:kind==='view'?'VIEW':'TABLE',identifier:quoted.join('.')}
 if(kind==='column')return target
 if(action==='comment'){
  if(word(i++)!=='is')unsafe()
  target.value=literal(tokens,i,true)
  return target
 }
 if(!word(i)||!/^[(\p{L}_]/u.test(word(i)))unsafe()
 if(action==='alter')return target
 // Only top-level comments before AS can annotate the table itself.
 let depth=0
 for(;i<tokens.length;i++){
  const key=word(i)
  if(key==='(')depth++
  else if(key===')'){if(--depth<0)unsafe()}
  else if(!depth&&key==='as')break
  // A missing statement terminator must not make a later CREATE's comment
  // appear to belong to the first table.
  else if(!depth&&['create','alter','rename','truncate'].includes(key))unsafe()
  else if(!depth&&key==='comment')target.value=literal(tokens,i+1,false)
 }
 if(depth)unsafe()
 return target
}

export function setTableComment(text,table,name){
 if(!name.trim()||/[\\\x00]/.test(name))throw Error('中文名不能为空或包含反斜线、空字符。')
 let source,statement=[],last
 function visit(){
  const target=locate(statement,table)
  if(target&&(!source||target.value))source=target
  statement=[]
 }
 for(const token of scanTokens(text)){
  if(isComment(token.text))continue
  last=token
  if(token.text===';')visit()
  else statement.push(token)
 }
 visit()
 if(!source)unsafe()
 const value="'"+name.replaceAll("'","''")+"'"
 let next
 if(source.value){
  const {start,end}=source.value
  next=text.slice(0,start)+value+text.slice(end)
 }else{
  const base=last.text===';'?text:text.slice(0,last.end)+';'+text.slice(last.end)
  next=base+'\n\nCOMMENT ON '+source.kind+' '+source.identifier+' IS '+value+';\n'
 }
 const effective=analyze(next).defs.filter(d=>same(d.name,table)&&objectKinds.has(d.kind)&&d.comment!==undefined).at(-1)
 if(effective?.comment!==name)unsafe()
 return next
}
