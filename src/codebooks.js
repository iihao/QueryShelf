import {tokens} from './process.js'
import {analyze} from './catalog.js'
export const enumKey=(table,field)=>JSON.stringify([table.toLowerCase(),field.toLowerCase()])
export function migrate(old){
 if(old.version===2)return old
 const books=[],bindings={}
 for(const [key,items] of Object.entries(old)){
  const [table,field]=JSON.parse(key),id='legacy-'+books.length
  books.push({id,name:field+' · '+table,items,source:''})
  bindings[key]=id
 }
 return {version:2,books,bindings}
}
export function resolved(db){
 const byId=new Map(db.books.map(b=>[b.id,b]))
 return Object.fromEntries(Object.entries(db.bindings).map(([key,id])=>[key,byId.get(id)?.items||[]]))
}
export function mergeItems(items){
 const m=new Map()
 for(const {value,label} of items){
  if(!value&&!label)continue
  if(!value||!label)throw Error('编码和中文含义都需要填写。')
  if(m.has(value)&&m.get(value)!==label)throw Error('编码 '+value+' 对应多个含义，请先处理冲突。')
  m.set(value,label)
 }
 return Array.from(m,([value,label])=>({value,label}))
}
export function excel(text){
 text=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
 const matrix=[];let row=[],cell='',quoted=false
 for(let i=0;i<=text.length;i++){
  const c=text[i]??'\n'
  if(quoted){
   if(c==='"'){if(text[i+1]==='"'){cell+='"';i++}else quoted=false}
   else cell+=c
  }else if(c==='"'&&!cell)quoted=true
  else if(c==='\t'||c==='\n'){
   row.push(cell.trim());cell=''
   if(c==='\n'){if(row.some(Boolean))matrix.push(row);row=[]}
  }else cell+=c
 }
 if(quoted)throw Error('粘贴内容中的引号未闭合。')
 if(matrix.length&&/^(编码|码值|代码|枚举值|值|code|value|dm)$/i.test(matrix[0][0])&&/^(中文含义|含义|中文名|中文名称|描述|名称|备注|说明|码值名称|name|label|mc)$/i.test(matrix[0][1]))matrix.shift()
 if(!matrix.length)throw Error('没有可导入的数据。')
 return mergeItems(matrix.map((r,i)=>{
  if(r.length!==2||!r[0]||!r[1])throw Error('第 '+(i+1)+' 条数据需要两列，第一列编码，第二列中文含义。')
  return {value:r[0],label:r[1]}
 }))
}
const unquote=x=>x.replace(/^[`"\[]|[`"\]]$/g,'')
function tuple(t,i){
 const parts=[[]];let depth=0
 for(i++;i<t.length;i++){
  if(t[i]===')'&&!depth)return [parts,i+1]
  if(t[i]==='(')depth++
  if(t[i]===')')depth--
  if(!depth&&t[i]===',')parts.push([])
  else parts.at(-1).push(t[i])
 }
 throw Error('VALUES 括号不完整。')
}
function literal(p){
 const s=p.join('')
 if(/^[+-]?\d+(?:\.\d+)?$/.test(s))return s
 if(/^[nN]?'(?:[^']|'')*'$/.test(s))return s.replace(/^[nN]?'|'$/g,'').replaceAll("''","'")
 throw Error('码值仅支持字符串和数字常量，请改用 Excel 两列粘贴。')
}
export function codeTables(text){
 const defs=analyze(text).defs
 return defs.filter(d=>d.kind==='table'&&d.action==='create'&&d.fields.length>=2).map(d=>{
  const cols=d.fields.map(f=>({...f}))
  let name=d.comment||''
  for(const a of defs.filter(x=>x.name.toLowerCase()===d.name.toLowerCase())){
   if(a.comment)name=a.comment
   for(const c of a.changes){const f=cols.find(x=>x.name.toLowerCase()===c.name.toLowerCase());if(f&&c.op==='comment')f.comment=c.comment}
  }
  const rank=(f,label)=>{
   const n=f.name.toLowerCase(),c=f.comment||''
   if(label)return (/(名称|含义|中文名|描述|说明)/.test(c)?5:0)+(/(name|label|meaning|description|mc|zwmc|dmmc)$/.test(n)?4:0)
   return (/(名称|含义|描述)/.test(c)?-6:0)+(/(代码|编码|码值|编号|码$)/.test(c)?5:0)+(/(code|value|dm|bh|bm|_id|_cd)$/.test(n)?4:0)+(f.pk?1:0)
  }
  const best=(label,skip)=>cols.filter(f=>f!==skip).sort((a,b)=>rank(b,label)-rank(a,label))[0]
  let code=best(false),label=best(true,code)
  if(!rank(code,false)&&rank(code,true)>rank(label,true))[code,label]=[label,code]
  return {table:d.name,name:name||d.name,cols,code:code.name,label:label.name,likely:!!(rank(code,false)>0&&rank(label,true)>0||/码表|代码表|字典表/.test(name))}
 })
}
export function values(text,def,code=def.code,label=def.label){
 if(code===label)throw Error('编码列和含义列不能相同。')
 const t=tokens(text).filter(x=>!/^--|^\/\*|^#/.test(x)),l=t.map(x=>x.toLowerCase()),items=[]
 for(let i=0;i<t.length;i++){
  if(l[i]!=='insert'||l[i+1]!=='into')continue
  let j=i+2
  if(l[j]==='table')j++
  let name=unquote(l[j++]||'')
  while(l[j]==='.'&&l[j+1]){name+='.'+unquote(l[j+1]);j+=2}
  if(name!==def.table.toLowerCase())continue
  let cols=def.cols.map(f=>f.name.toLowerCase())
  if(t[j]==='('){const [parts,k]=tuple(t,j);cols=parts.map(p=>unquote(p[0]).toLowerCase());j=k}
  if(l[j++]!=='values')throw Error('仅支持 INSERT INTO … VALUES 常量列表。')
  const a=cols.indexOf(code.toLowerCase()),b=cols.indexOf(label.toLowerCase())
  if(a<0||b<0)throw Error('INSERT 中缺少选定的编码或含义列。')
  if(t[j]!=='(')throw Error('VALUES 后缺少括号。')
  while(t[j]==='('){
   const [parts,k]=tuple(t,j)
   if(parts.length!==cols.length)throw Error('INSERT 列数与值的数量不一致。')
   items.push({value:literal(parts[a]),label:literal(parts[b])})
   j=k;if(t[j]!==',')break;j++
  }
  i=j-1
 }
 return mergeItems(items)
}
