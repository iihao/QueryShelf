// Search hints only. The catalog, enum bindings and generated prompts must
// never mistake columns seen in a query for authoritative DDL definitions.
import {datasetForRow} from './datasetEvidence.js'
import {tokens,splitStatements,parseTables} from './process.js'

const cache=new WeakMap()
const clause=/^(?:where|group|order|having|limit|offset|fetch|union|except|intersect|minus|window|qualify|returning|for|connect|start|distribute|sort|cluster)$/
const join=/^(?:join|straight_join|left|right|full|inner|natural|cross|outer|on|using|with|lateral|partition|tablesample|pivot|unpivot|final)$/
const reserved=/^(?:select|distinct|all|as|from|into|by|and|or|not|between|in|like|ilike|is|case|when|then|else|end|over|asc|desc|nulls|first|last|true|false|null|unknown|default|current(?:_.*)?|sysdate|systimestamp|localtime|localtimestamp|session_user|system_user|user|today|now|date|time|timestamp|interval|level|prior|rowid|rownum|ctid)$/i
const lower=s=>s.toLowerCase()
function identifier(text){
 if(/^[\p{L}_][\p{L}\p{N}_$]*$/u.test(text))return text
 if(text.length<3||!['""','\x60\x60','[]'].includes(text[0]+text.at(-1)))return ''
 const end=text.at(-1)
 return text.slice(1,-1).replaceAll(end+end,end)
}
const plain=t=>t?.id&&!reserved.test(t.word)&&!clause.test(t.word)&&!join.test(t.word)

// Each SELECT has independent bindings, even when a subquery shadows an
// outer alias. Keep parentheses but omit the nested SELECT from its parent.
function scopes(statement){
 const result=[],stack=[]
 let current
 for(const text of statement){
  const word=lower(text)
  if(text===')'){
   const open=stack.pop()
   if(!open)return []
   current=open.scope
   if(current)current[open.index].close=current.length
  }
  if(word==='select'){
   const correlated=current&&stack.at(-1)?.scope===current&&
    !['from','join',','].includes(current.at(-2)?.word)
   current=[]
   current.correlated=!!correlated
   result.push(current)
  }
  if(text==='(')stack.push({scope:current,index:current?.length})
  if(current)current.push({word,id:identifier(text),depth:stack.length-(text==='('?1:0)})
 }
 return stack.length?[]:result
}

function path(t,i){
 const parts=[t[i].id]
 while(t[i+1]?.word==='.'&&t[i+2]?.id){parts.push(t[i+2].id);i+=2}
 return {parts,next:i+1}
}

function inspect(t,physical,record){
 const depth=t[0].depth,aliases=new Map(),sources=[],declared=new Set(),outputs=new Set()
 const word=i=>t[i]?.word
 const bind=(name,entry)=>aliases.set(lower(name),aliases.has(lower(name))?null:entry)
 let from=false,firstFrom=Infinity
 for(let i=1;i<t.length;i++){
  if(t[i].depth!==depth)continue
  const w=word(i)
  // Record output names of expressions too, so ORDER/GROUP BY an alias
  // doesn't create a physical column named after an aggregate.
  if(i<firstFrom&&[',','from'].includes(w)&&plain(t[i-1])&&word(i-2)!=='.'){
   outputs.add(lower(t[i-1].id))
  }
  if(clause.test(w))from=false
  // A two-source USING list explicitly names a column on each side. For
  // longer join chains the left side may be a composite, so don't infer it.
  if(from&&w==='using'&&word(i+1)==='('&&sources.length===2){
   for(let j=i+2;j<t[i+1].close;j+=2){
    if(!plain(t[j])||![',',')'].includes(word(j+1)))break
    for(const entry of sources)if(entry)record(entry,t[j].id,'')
   }
  }
  if(w==='from'&&word(i-1)!=='distinct'){from=true;firstFrom=Math.min(i,firstFrom)}
  else if(!from||!['join','straight_join',','].includes(w))continue
  let j=i+1
  while(['only','lateral'].includes(word(j)))j++
  const start=j
  let name='',alias=''
  if(t[j]?.id){
   const {parts,next}=path(t,j)
   name=parts.join('.');alias=parts.at(-1);j=next
  }
  const derived=word(j)==='('
  if(derived)j=t[j].close+1
  if(word(j)==='as')j++
  const explicit=t[j]?.id&&!join.test(word(j))&&!clause.test(word(j))
  if(explicit)alias=t[j++].id
  for(let k=start;k<j;k++)declared.add(k)
  const entry=derived||word(j)==='('?null:physical.get(lower(name))
  sources.push(entry)
  if(alias)bind(alias,entry)
  if(!explicit&&name.includes('.'))bind(name,entry)
 }
 if(!sources.some(Boolean))return
 const single=!t.correlated&&sources.length===1?sources[0]:null
 let section='select'
 for(let i=1;i<t.length;i++){
  const w=word(i),prev=word(i-1),top=t[i].depth===depth
  if(top&&(clause.test(w)||w==='from'))section=w
  if(!t[i].id||declared.has(i)||['.',':','as','collate','@'].includes(prev))continue
  const {parts,next}=path(t,i),after=word(next)
  if(after==='.'||after==='(')continue
  const name=parts.pop()
  const source=parts.length?aliases.get(lower(parts.join('.'))):single
  if(!source)continue
  const projection=i<firstFrom&&top&&['select','distinct','all',','].includes(prev)
  const k=after==='as'?next+1:next
  const alias=projection&&plain(t[k])&&[',','from'].includes(word(k+1))?t[k].id:''
  if(!parts.length){
   if(!plain(t[i]))continue
   const direct=projection&&(alias||after===','||after==='from')
   const arg=prev==='distinct'?i-2:i-1
   const aggregate=i<firstFrom&&word(arg)==='('&&after===')'&&
    ['avg','sum','count','min','max'].includes(word(arg-1))
   const predicate=section==='where'&&['where','and','or','(','not'].includes(prev)&&
    ['=','<','>','!','in','is','like','ilike','between'].includes(after)
   const group=top&&['group','order'].includes(section)&&['by',','].includes(prev)&&!outputs.has(w)&&
    (!after||clause.test(after)||[',','asc','desc','nulls'].includes(after))
   if(!direct&&!aggregate&&!predicate&&!group)continue
  }
  record(source,name,alias&&/\p{Script=Han}/u.test(alias)?alias:'')
 }
}

export function observedFields(map){
 if(cache.has(map))return cache.get(map)
 const entries=new Map(),rows=new Set(),found=new Map()
 for(const e of map.values()){
  if(e.fields.length||e.dropped)continue
  entries.set(lower(e.name),e)
  for(const row of e.sql||[])rows.add(row)
 }
 for(const row of rows){
  const query=datasetForRow(row)?.sql
  if(!query)continue
  for(const statement of splitStatements(tokens(query))){
   // parseTables excludes CTEs, writes and table-valued functions.
   const physical=new Map()
   for(const ref of parseTables(statement)){
    const key=lower(ref.name),e=entries.get(key)
    if(!ref.write&&e?.sql.has(row))physical.set(key,e)
   }
   if(!physical.size)continue
   for(const scope of scopes(statement))inspect(scope,physical,(entry,name,label)=>{
    if(!found.has(entry))found.set(entry,new Map())
    const fields=found.get(entry),key=lower(name)
    if(!fields.has(key))fields.set(key,{name,sources:[],labels:new Set()})
    const field=fields.get(key)
    if(field.sources.at(-1)!==row)field.sources.push(row)
    if(label)field.labels.add(label)
   })
  }
 }
 const result=new Map()
 for(const [entry,fields] of found){
  result.set(entry,[...fields.values()].map(({name,sources,labels})=>{
   const comment=[...labels].join('、')
   return comment?{name,sources,chineseName:comment,comment}:{name,sources}
  }))
 }
 cache.set(map,result)
 return result
}
