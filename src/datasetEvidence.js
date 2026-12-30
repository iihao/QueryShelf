// Preserve the query behind an archived dataset. All derived evidence comes
// from the same redacted tokens as the SQL sent to the model.
import {scanTokens,isComment,parseTables} from './process.js'

const write=/^(?:insert|update|delete|merge|into|overwrite|copy|create|alter|drop|truncate|grant|revoke|returning|call|execute)$/
const boundary=/^(?:from|where|group|having|qualify|order|window|limit|offset|fetch|union|except|intersect|minus|for|connect|start|distribute|sort|cluster)$/
const literal=/^(?:true|false|null|unknown|current_(?:date|time|timestamp|user)|localtime|localtimestamp|sysdate|end|default)$/
const operand=/^(?:and|or|is|not|like|ilike|in|between|when|then|else|as|collate|over|at|zone|interval|escape|distinct)$/
const dollar=/^\$(?:[a-z_]\w*)?\$/i

// Report templates can contain a second language, including quoted SQL,
// braces and semicolons. Mask the whole expression before SQL tokenization.
// Padding preserves source offsets used to retain adjacent SQL operators.
function maskParameters(raw,params){
 let start=raw.indexOf('${'),last=0,text=''
 while(start>=0){
  let i=start+2,depth=1,quote=''
  while(i<raw.length&&depth){
   const ch=raw[i++]
   if(quote){
    if(ch==='\\')i++
    else if(ch===quote)quote=''
   }else if(ch==='"'||ch==="'"||ch==='`')quote=ch
   else if(ch==='{')depth++
   else if(ch==='}')depth--
  }
  if(depth)return ''
  params.set(start,{end:i,text:/^\s*if\s*\(/i.test(raw.slice(start+2,i))?'/*参数省略*/':'?'})
  text+=raw.slice(last,start)+'?'.padEnd(i-start)
  last=i;start=raw.indexOf('${',last)
 }
 return text+raw.slice(last)
}

function identifier(t){
 if(!t||literal.test(t.word))return ''
 const s=t.text
 if(/^[\p{L}_][\p{L}\p{N}_$]*$/u.test(s))return s
 if(s.length>2&&['""','``','[]'].includes(s[0]+s.at(-1))){
  const end=s.at(-1)
  return s.slice(1,-1).replaceAll(end+end,end)
 }
 return ''
}

function render(t,start,end){
 let text=''
 for(let i=start;i<end;i++){
  if(i>start&&t[i].start>t[i-1].end)text+=' '
  text+=t[i].text
 }
 return text
}

// Accept only named projections. An unnamed expression or wildcard provides
// no reliable output name. In particular do not mistake a cast for an alias.
function output(t,start,end){
 if(end<=start)return
 const last=t[end-1],name=identifier(last)
 if(!name)return
 let stop=end
 if(end-start>2&&t[end-2].word==='as')stop-=2
 else if(end-start>1){
  const prev=t[end-2]
  if(prev.text==='.'){
   for(let i=start;i<end-1;i+=2)if(!identifier(t[i])||t[i+1].text!=='.')return
  }else{
   if(prev.end===last.start||operand.test(prev.word))return
   if(!identifier(prev)&&!literal.test(prev.word)&&!/^['?\d)]/.test(prev.text))return
   stop--
  }
 }
 return {name,expression:render(t,start,stop)}
}

function projections(t,select,end){
 const depth=t[select].depth,outputs=[]
 let start=select+1
 if(t[start]?.word==='distinct'||t[start]?.word==='all')start++
 if(t[start]?.word==='on'&&t[start+1]?.text==='(')start=t[start+1].close+1
 let inList=true,clause=-1,projection=''
 const sections={}
 for(let i=start;i<=end;i++){
  if(i<end&&t[i].depth!==depth)continue
  const w=i===end?'':t[i].word
  const stop=i===end||boundary.test(w)
  if(inList&&(stop||w===',')){
   const col=output(t,start,i)
   if(col)outputs.push(col)
   start=i+1
   if(stop){inList=false;projection=render(t,select,i)}
  }
  if(/^(?:union|except|intersect|minus)$/.test(w))return {outputs,projection,grouping:''}
  if(!stop)continue
  if(clause>=0)sections[t[clause].word]=render(t,clause,i)
  clause=/^(?:from|where|group|having)$/.test(w)?i:-1
 }
 return {outputs,projection,grouping:sections.group||'',sections}
}

// Only unwrap simple INSERT … SELECT and CREATE TABLE/VIEW … AS SELECT
// shells. Reject modifying CTEs, SELECT INTO and unbalanced statements.
function query(t){
 const opens=[]
 for(let i=0;i<t.length;i++){
  const tok=t[i]
  if(tok.text===')'){
   const open=opens.pop()
   if(!open)return
   open.close=i
  }
  tok.depth=opens.length
  if(tok.text==='(')opens.push(tok)
 }
 if(!t.length||opens.length)return
 let start=0,end=t.length
 if(t[0].word==='insert'){
  start=t.findIndex(x=>!x.depth&&['select','with','values'].includes(x.word))
 }else if(t[0].word==='create'){
  if(!t.some(x=>!x.depth&&(x.word==='table'||x.word==='view')))return
  const as=t.findIndex(x=>!x.depth&&x.word==='as')
  if(as<0)return
  start=as+1
 }
 while(t[start]?.text==='('&&t[start].close===end-1){start++;end--}
 if(!['select','with'].includes(t[start]?.word))return
 let select=-1
 for(let i=start;i<end;i++){
  if(write.test(t[i].word))return
  if(t[i].depth!==t[start].depth)continue
  if(t[i].word==='on'&&t[i+1]?.word==='conflict')return
  if(select<0&&t[i].word==='select')select=i
 }
 if(select<0||select+1>=end)return
 const body=t.slice(start,end)
 return {sql:render(t,start,end),rawLength:t[end-1].end-t[start].start,
  sources:parseTables(body.map(x=>x.text)).filter(r=>!r.write).map(r=>r.name),
  names:body.map(identifier).filter(Boolean),...projections(t,select,end)}
}

export function datasetEvidence(text){
 const raw=String(text??''),queries=[],params=new Map(),sources=new Set(),names=new Set()
 let statement=[],last,rawLength=0
 function finish(){
  const current=query(statement)
  statement=[]
  if(!current)return
  queries.push(current.sql)
  for(const source of current.sources)sources.add(source)
  for(const name of current.names)names.add(name.toLowerCase())
  rawLength+=current.rawLength
  last=current
 }
 for(const tok of scanTokens(maskParameters(raw,params))){
  const s=tok.text
  if(s===';'){finish();continue}
  if(isComment(s)&&s!=='#')continue
  const tag=s.match(dollar)?.[0]
  if(tag&&(s.length<2*tag.length||!s.endsWith(tag))){statement=[];break}
  // An empty string is structural in NULL/blank checks and contains no value to mask.
  if(s.startsWith("'")&&s!=="''"||tag)tok.text="'?'"
  else if(/^\d{6,}$/.test(s))tok.text='?'
  else if(s==='?'&&params.has(tok.start))Object.assign(tok,params.get(tok.start))
  else if(s.includes('?')&&raw.slice(tok.start,tok.end).includes('${'))tok.text='?'
  tok.word=tok.text.toLowerCase()
  statement.push(tok)
 }
 finish()
 if(!last)return {sql:'',rawLength:0,outputs:[],grouping:''}
 return {sql:queries.join(';\n'),rawLength,outputs:last.outputs,grouping:last.grouping,
  projection:last.projection,sections:last.sections||{},sources:[...sources],names}
}

// Share parsed, redacted query structure across search, retrieval and the picker.
// A catalog can be rebuilt for unrelated changes (e.g. one field annotation).
const datasetCache=new WeakMap()
export function datasetForRow(row){
 if(row.kind!=='SQL')return
 const raw=row.raw||row.body||''
 const cached=datasetCache.get(row)
 if(cached?.raw===raw)return cached.value
 const value=/\bselect\b/i.test(raw)?datasetEvidence(raw):null
 datasetCache.set(row,{raw,value})
 return value
}
