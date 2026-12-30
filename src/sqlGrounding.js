import {scanTokens,isComment} from './process.js'

// Bind only physical FROM/JOIN sources. Derived columns, correlated aliases,
// functions and incomplete definitions are deliberately left to the database.
const clause=/^(?:where|group|order|having|limit|offset|fetch|union|except|intersect|minus|window|qualify|returning|for|connect|start|distribute|sort|cluster)$/
const reserved=/^(?:as|join|straight_join|left|right|full|inner|natural|cross|outer|on|using|with|lateral|partition|tablesample|pivot|unpivot|final|select)$/
// Only plain, top-level projection items and direct WHERE operands are
// safe to verify without an explicit alias. Skip functions and dialect values.
const literal=/^(?:null|true|false|unknown|current(?:_.*)?|sysdate|systimestamp|localtime|localtimestamp|session_user|system_user|user|today|now|default|end|date|time|timestamp|level|prior)$/i
const systemField=/^(?:ctid|xmin|xmax|cmin|cmax|tableoid|rowid|rownum|_partitiontime|_partitiondate|_table_suffix|_rowid_)$/
const ident=s=>/^[\p{L}_$]/u.test(s)?s:/^(?:"[\s\S]+"|`[\s\S]+`|\[[\s\S]+\])$/.test(s)?
 s.slice(1,-1).replaceAll('""','"').replaceAll('``','`').replaceAll(']]',']'):''
const lower=s=>s.toLowerCase()
const quoted=value=>"'"+value.replaceAll("'","''")+"'"
const maxIssues=30

// Resolve short names only if unambiguous. Build the short-name index lazily
// and index fields only for tables this SQL actually touches.
function resolver(map){
 const tables=new Map()
 let shortNames
 return name=>{
  const key=lower(name)
  let entry=map.get(key)
  // A reference in an old query can create an empty short-name entry.
  if(!key.includes('.')&&(!entry||(entry.docs?.size===0&&!entry.fields?.length))){
   if(!shortNames){
    shortNames=new Map()
    for(const [full,e] of map){
     if(!full.includes('.'))continue
     const short=full.slice(full.lastIndexOf('.')+1)
     shortNames.set(short,shortNames.has(short)?null:e)
    }
   }
   entry=shortNames.get(key)
  }
  if(!entry)return
  if(!tables.has(entry)){
   // catalog sets dropped=false on CREATE/RENAME. ALTER alone may have
   // populated some fields without supplying the original table definition.
   const fields=entry.fields||entry.columns||[]
   const known=fields.length&&!(entry.docs?.size&&entry.dropped===undefined)
   tables.set(entry,{name:entry.name||name,dropped:entry.dropped,
    fields:known?new Map(fields.map(f=>[lower(f.name),f])):null})
  }
  return tables.get(entry)
 }
}

// Each SELECT (including a UNION arm) owns just its own expressions. Ordinary
// parentheses keep the current scope, but their FROM keywords are not sources.
function scopes(tokens){
 const stack=[],queries=[],ctes=new Set()
 let query
 for(let i=0;i<tokens.length;i++){
  const t=tokens[i]
  if(t.word===')'){
   const open=stack.pop()
   if(!open)return []
   t.match=open.i;tokens[open.i].match=i;query=open.query
  }
  if(t.word==='select'){
   query={depth:stack.length,indices:[],ctes}
   queries.push(query)
  }
  t.depth=stack.length
  query?.indices.push(i)
  if(t.word==='('){
   let j=i-1
   if(tokens[j]?.word==='materialized'){j--;if(tokens[j]?.word==='not')j--}
   if(tokens[j]?.word==='as'){
    j--
    if(tokens[j]?.word===')')j=tokens[j].match-1
    if(tokens[j]?.id)ctes.add(lower(tokens[j].id))
   }
   stack.push({i,query})
  }
 }
 return stack.length?[]:queries
}

function suggestion(sources,source,key){
 const others=sources.filter(s=>s!==source&&s.table?.fields?.has(key))
 if(others.length===1){
  const other=others[0]
  return '，同名字段位于 '+other.alias+'.'+other.table.fields.get(key).name+'，请核对表别名'
 }
 const plain=key.replaceAll('_','')
 const matches=[...source.table.fields.values()].filter(f=>
  lower(f.name).replaceAll('_','')===plain||f.chineseName===key||f.comment===key)
 return matches.length===1?'，请核对是否应使用 '+source.alias+'.'+matches[0].name:''
}

function enumIndex(items){
 const codes=new Set(),labels=new Map(),digits=new Map()
 const unique=(map,key,value)=>map.set(key,map.has(key)?null:value)
 for(const item of items){
  const code=String(item.value)
  codes.add(code)
  if(item.label)unique(labels,item.label,code)
  if(/^\d+$/.test(code))unique(digits,code.replace(/^0+(?=\d)/,''),code)
 }
 return {codes,labels,digits}
}

// Check standalone literals only. Avoid inferring the result of expressions,
// casts, subqueries, placeholders or dialect-dependent string escapes.
function checkEnum(tokens,i,field,ref,indexes,report){
 const word=j=>tokens[j]?.word
 const op=word(i)
 if(op==='='&&word(i+1)!=='=')i++
 else if((op==='!'&&word(i+1)==='=')||(op==='<'&&word(i+1)==='>'))i+=2
 else if(op==='not')i++
 else if(op!=='in')return
 const list=word(i)==='in'
 if(list){
  if(word(i+1)!=='(')return
  i+=2
 }else if(op==='not')return
 const values=[]
 while(tokens[i]){
  const token=tokens[i++],raw=token.text
  if(!/^(?:\d+|'(?:[^'\\{}]|'')*')$/.test(raw))return
  values.push(token)
  if(!list){
   if(word(i)&&!/^(?:\)|,|and|or|then|when|else|end|as|join|left|right|inner|full|cross)$/.test(word(i))&&!clause.test(word(i)))return
   break
  }
  if(word(i)===')')break
  if(word(i++)!==',')return
 }
 if(!indexes.has(field))indexes.set(field,enumIndex(field.enums))
 const {codes,labels,digits}=indexes.get(field)
 for(const t of values){
  const value=t.text.startsWith("'")?t.text.slice(1,-1).replaceAll("''","'"):t.text
  if(codes.has(value)||!value||/^(?:[?@:$]|%[sd]$)/.test(value))continue
  const code=labels.get(value)??digits.get(value.replace(/^0+(?=\d)/,''))
  const message=code!=null?'请核对是否应使用编码 '+quoted(code):'请核对该值或更新码表'
  report(t,'enum-value',ref+' 的码表未收录编码 '+t.text+'，'+message)
 }
}

function checkQuery(tokens,query,resolve,indexes,issues){
 const {indices,depth,ctes}=query
 const aliases=new Map(),sources=[],declarations=new Set(),seen=new Set(),using=[]
 const word=i=>tokens[i]?.word
 const id=i=>tokens[i]?.id
 const report=({start,end},code,message)=>{
  if(seen.has(message)||issues.length>=maxIssues)return
  seen.add(message)
  issues.push({start,end,code,message,severity:'warning'})
 }
 let from=false,firstFrom=Infinity
 for(const i of indices){
  if(issues.length>=maxIssues)return
  if(tokens[i].depth!==depth)continue
  const w=word(i)
  if(clause.test(w))from=false
  if(w==='using'&&word(i+1)==='('&&sources.length===2)using.push(i+1)
  if(w==='from'&&word(i-1)!=='distinct'){from=true;firstFrom=Math.min(i,firstFrom)}
  else if(!from||!['join','straight_join',','].includes(w))continue
  let j=i+1
  while(['only','lateral'].includes(word(j)))j++
  const first=j
  let name=id(j)||'',alias=name
  if(name)j++
  while(name&&word(j)==='.'&&id(j+1)){alias=id(j+1);name+='.'+alias;j+=2}
  const functionOrDerived=word(j)==='('
  if(functionOrDerived)j=tokens[j].match+1
  if(word(j)==='as')j++
  const explicit=id(j)&&!clause.test(word(j))&&!reserved.test(word(j))
  if(explicit)alias=id(j++)
  for(let k=first;k<j&&word(k)!=='(';k++)declarations.add(k)
  const source={alias}
  sources.push(source)
  if(!alias)continue
  const key=lower(alias)
  aliases.set(key,aliases.has(key)?null:source)
  if(!explicit&&name.includes('.'))aliases.set(lower(name),aliases.has(lower(name))?null:source)
  if(!name||functionOrDerived||word(j)==='('||ctes.has(lower(name)))continue
  const table=resolve(name)
  if(table?.dropped)report(tokens[first],'dropped-table','数据字典显示 '+table.name+' 已删除或更名，请核对表名')
  else source.table=table
 }
 function fieldAt(source,t){
  const fields=source?.table?.fields,key=lower(t.id)
  if(!fields)return
  const field=fields.get(key)
  if(!field&&!systemField.test(key)){
   if(source.missing?.has(key))return
   source.missing??=new Set()
   source.missing.add(key)
   const ref=source.alias+'.'+t.id
   report(t,'unknown-column','数据字典中 '+source.table.name+' 未收录字段 '+ref+suggestion(sources,source,key))
  }
  return field
 }
 if(!sources.length)return
 for(const i of indices){
  if(issues.length>=maxIssues)return
  if(!id(i)||declarations.has(i)||['.',':','as','collate'].includes(word(i-1)))continue
  let j=i,qualifier=''
  while(word(j+1)==='.'&&id(j+2)){
   qualifier+=(j===i?'':'.')+id(j)
   j+=2
  }
  if(!id(j)||['.','('].includes(word(j+1)))continue
  const source=qualifier?aliases.get(lower(qualifier)):sources.length===1?sources[0]:null
  if(!source?.table?.fields)continue
  const plain=!qualifier&&!word(i).startsWith('$')&&depth===0&&tokens[i].depth===depth&&!literal.test(word(i))
  const projection=plain&&i<firstFrom&&['select','distinct',','].includes(word(i-1))&&
   [',','from','as'].includes(word(i+1))
  const filter=plain&&word(i-1)==='where'&&['=','<','>','in','is','like','between'].includes(word(i+1))
  const field=qualifier||projection||filter?fieldAt(source,tokens[j]):source.table.fields.get(lower(id(j)))
  if(field?.enums?.length&&/^(?:where|and|or|on|when|having|not|\()$/.test(word(i-1))){
   checkEnum(tokens,j+1,field,source.alias+'.'+field.name,indexes,report)
  }
 }
 for(const open of using){
  for(let j=open+1;j<tokens[open].match;j+=2){
   if(issues.length>=maxIssues)return
   if(!id(j)||![',',')'].includes(word(j+1)))break
   for(const source of sources.slice(0,2))fieldAt(source,tokens[j])
  }
 }
}

// Offsets follow checkSQL (UTF-16, exclusive end, 1-based line/column).
export function checkGrounding(sql,map){
 if(!map?.size||!sql)return []
 const text=String(sql),resolve=resolver(map),indexes=new Map(),issues=[]
 let statement=[]
 function flush(){
  for(const query of scopes(statement)){
   if(issues.length>=maxIssues)break
   checkQuery(statement,query,resolve,indexes,issues)
  }
  statement=[]
 }
 for(const t of scanTokens(text)){
  if(isComment(t.text))continue
  if(t.text===';')flush()
  else statement.push({...t,word:lower(t.text),id:ident(t.text)})
  if(issues.length>=maxIssues)break
 }
 flush()
 issues.sort((a,b)=>a.start-b.start)
 let line=1,start=0,pos=0
 for(const issue of issues){
  while(pos<issue.start)if(text[pos++]==='\n'){line++;start=pos}
  issue.line=line
  issue.column=issue.col=issue.start-start+1
 }
 return issues
}
