import {tokens,splitStatements} from './process.js'

const clauses=new Set(['where','group','order','having','limit','offset','qualify','window','fetch','distribute','sort','cluster'])
const reserved=new Set([...clauses,'from','join','inner','left','right','full','outer','cross','natural','on','using','and','or','as','lateral','semi','anti'])
function identifier(x){
 if(!x||reserved.has(x))return ''
 if(/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(x))return x
 if(x.length>2&&['""','``','[]'].includes(x[0]+x.at(-1)))
  return x.slice(1,-1).replaceAll('""','"').replaceAll('``','`').replaceAll(']]',']')
 return ''
}

// 目录重建时 map 会更换；多个历史片段共用短名索引，避免每次扫描全部表。
const shortNames=new WeakMap()
const usable=e=>e?.fields?.length&&!e.dropped
export function resolveTable(map,name){
 if(name.includes('.')){
  const e=map.get(name)
  return usable(e)?e:null
 }
 let index=shortNames.get(map)
 if(!index||index.size!==map.size){
  index={size:map.size,keys:new Map()}
  for(const key of map.keys()){
   const tail=key.slice(key.lastIndexOf('.')+1)
   if(!index.keys.has(tail))index.keys.set(tail,[])
   index.keys.get(tail).push(key)
  }
  shortNames.set(map,index)
 }
 // 未指定 schema 时，有字段定义的在用表必须能唯一定位。
 const hits=(index.keys.get(name)||[]).map(key=>map.get(key)).filter(usable)
 return hits.length===1?hits[0]:null
}

// 只接受单一 SELECT 作用域。整段 ON 必须是同一对表间限定列的等值合取，
// 不能把复合键的一部分或带额外限制的关联当成通用连接条件。
function statement(t,map){
 const select=t.indexOf('select')
 if(select<0||t.indexOf('select',select+1)>=0||t.includes('with'))return []
 if(select!==0&&!['insert','create'].includes(t[0]))return []
 if(clauses.has(t.at(-1))||['and','or','by','on','join',',','.','=','>','<'].includes(t.at(-1)))return []
 let depth=0,from=-1
 for(let j=0;j<t.length;j++){
  if(t[j]==='(')depth++
  if(t[j]===')'&&--depth<0)return []
  if(!depth&&j>select&&t[j]==='from'&&from<0)from=j
 }
 if(depth||from<=select+1)return []
 const aliases=new Map(),tables=new Set(),result=[]
 let i=from+1
 function path(){
  const parts=[identifier(t[i++])]
  while(t[i]==='.'){i++;parts.push(identifier(t[i++]))}
  return parts.every(Boolean)?parts:[]
 }
 function table(){
  const name=path().join('.'),e=name&&resolveTable(map,name)
  if(!e||tables.has(e))return null
  tables.add(e)
  const as=t[i]==='as'
  if(as)i++
  const alias=identifier(t[i])
  if(as&&!alias)return null
  if(alias)i++
  const key=alias||name
  if(aliases.has(key))return null
  aliases.set(key,e)
  if(!alias&&name.includes('.')){
   const short=name.split('.').at(-1)
   aliases.set(short,aliases.has(short)?null:e)
  }
  return e
 }
 function column(){
  const parts=path(),name=parts.pop(),e=aliases.get(parts.join('.'))
  if(!e)return null
  const found=e.fields.filter(f=>f.name.toLowerCase()===name)
  return found.length===1?{table:e,name:found[0].name}:null
 }
 if(!table())return []
 while(i<t.length&&!clauses.has(t[i])){
  if(['left','right','full'].includes(t[i])){
   i++
   if(t[i]==='outer')i++
  }else if(t[i]==='inner')i++
  if(t[i++]!=='join')return []
  const right=table()
  if(!right||t[i++]!=='on')return []
  let left=null
  const pairs=[]
  for(;;){
   while(t[i]==='('){depth++;i++}
   let a=column()
   if(!a||t[i++]!=='=')return []
   let b=column()
   if(!b)return []
   if(a.table===right)[a,b]=[b,a]
   if(b.table!==right||a.table===right||(left&&a.table!==left))return []
   left=a.table
   pairs.push([a.name,b.name])
   while(t[i]===')'){if(--depth<0)return [];i++}
   if(t[i]!=='and')break
   i++
  }
  if(depth)return []
  result.push({left:left.name,right:right.name,pairs})
 }
 return result
}

export function joinEvidence(text,map){
 if(!map?.size||!text||!/\bjoin\b/i.test(text)||/…|\.\.\./.test(text))return []
 const all=tokens(text),last=all.at(-1)
 if(last?.startsWith('/*')&&!last.endsWith('*/'))return []
 const result=[]
 for(const stmt of splitStatements(all)){
  const t=stmt.map(x=>x.toLowerCase())
  if(t.includes('join'))result.push(...statement(t,map))
 }
 return result
}

// History is a hint, not a constraint. Warn only for a strict subset of a
// single, consistent key set sent with this generation. Direction and aliases
// can change. An alternative historical key set makes the comparison unsafe.
export function checkCompositeJoins(sql,map,expected){
 if(!expected?.some(j=>j.pairs.length>1))return []
 const keys=j=>new Set(j.pairs.map(([a,b])=>[j.left+'.'+a,j.right+'.'+b].sort().join('=')))
 const covers=(set,other)=>[...other].every(x=>set.has(x))
 const messages=new Set()
 for(const actual of joinEvidence(sql,map)){
  const matches=expected.filter(j=>(j.left===actual.left&&j.right===actual.right)||
   (j.left===actual.right&&j.right===actual.left))
  if(!matches.length)continue
  const full=keys(matches[0]),used=keys(actual)
  if(full.size<=used.size||!covers(full,used))continue
  if(matches.some(j=>keys(j).size!==full.size||!covers(full,keys(j))))continue
  const missing=[...full].filter(x=>!used.has(x))
  messages.add('本轮历史样例的 ON 条件还包含 '+missing.join(' AND ')+'，请核对关联粒度，避免重复计数')
 }
 return [...messages].map(message=>({code:'partial-join',severity:'warning',message}))
}
