import {markdownTables,htmlTable} from './mdtables.js'
import {format} from 'sql-formatter'
import * as prettier from 'prettier/standalone'
import md from 'prettier/plugins/markdown'
import html from 'prettier/plugins/html'
import babel from 'prettier/plugins/babel'
import estree from 'prettier/plugins/estree'

// Linear scanner. Strings (incl. dollar-quoted), quoted identifiers and
// comments are single tokens, so ';' or keywords inside them never split
// statements or masquerade as table references. scanTokens keeps source
// offsets so callers can slice original statement text (splitSQLGroups).
const WORD=/[\p{L}\p{N}_$]+/uy
export function scanTokens(s){
 s=String(s??'')
 const out=[],n=s.length
 let i=0
 const push=(start,end)=>out.push({text:s.slice(start,end),start,end})
 while(i<n){
  const c=s[i],start=i
  if(c===' '||c==='\t'||c==='\r'||c==='\n'||c==='\f'||c==='\v'){i++;continue}
  if(c==='-'&&s[i+1]==='-'){
   let j=s.indexOf('\n',i);if(j<0)j=n
   push(start,j);i=j;continue
  }
  if(c==='/'&&s[i+1]==='*'){
   let depth=1,j=i+2
   while(j<n&&depth){
    if(s[j]==='/'&&s[j+1]==='*'){depth++;j+=2}
    else if(s[j]==='*'&&s[j+1]==='/'){depth--;j+=2}
    else j++
   }
   push(start,j);i=j;continue
  }
  // MySQL-style "# comment": only when separated from the previous token
  // and followed by blank/end, so PostgreSQL operators (#, #>) survive.
  if(c==='#'&&(i===0||/\s/.test(s[i-1]))&&(i+1>=n||s[i+1]===' '||s[i+1]==='\t'||s[i+1]==='\r'||s[i+1]==='\n')){
   let j=s.indexOf('\n',i);if(j<0)j=n
   push(start,j);i=j;continue
  }
  if(c==='$'){
   const m=/^\$[A-Za-z_][\w]*\$|^\$\$/.exec(s.slice(i,i+64))
   if(m){
    const end=s.indexOf(m[0],i+m[0].length)
    if(end>=0){push(start,end+m[0].length);i=end+m[0].length;continue}
   }
  }
  if(c==="'"||c==='"'||c==='`'){
   let j=i+1
   while(j<n){
    if(s[j]==='\\'&&c==="'"&&j+1<n){j+=2;continue}
    if(s[j]===c){if(s[j+1]===c){j+=2;continue}j++;break}
    j++
   }
   push(start,j);i=j;continue
  }
  if(c==='['){
   let j=i+1,closed=false
   while(j<n&&s[j]!=='\n'){
    if(s[j]===']'){if(s[j+1]===']'){j+=2;continue}j++;closed=true;break}
    j++
   }
   if(closed&&j>i+2){push(start,j);i=j;continue}
   push(start,i+1);i++;continue
  }
  WORD.lastIndex=i
  const w=WORD.exec(s)
  if(w){push(start,i+w[0].length);i+=w[0].length;continue}
  const ch=String.fromCodePoint(s.codePointAt(i))
  push(start,i+ch.length);i+=ch.length
 }
 return out
}
export function tokens(s){return scanTokens(s).map(t=>t.text)}
export const isComment=t=>t.startsWith('--')||t.startsWith('/*')||t.startsWith('#')
// Split token stream into statements on top-level ';'. Semicolons inside
// strings/comments never reach here (single tokens). Empty statements drop.
export function splitStatements(toks){
 const statements=[[]]
 for(const tok of toks){
  if(tok===';')statements.push([])
  else if(!isComment(tok))statements.at(-1).push(tok)
 }
 return statements.filter(t=>t.length)
}
const cleanIdent=x=>x.replace(/^[`"\[]|[`"\]]$/g,'').replaceAll('""','"').replaceAll('``','`').replaceAll(']]',']')
const isWordTok=x=>!!x&&/^[\p{L}_$`"\[]/u.test(x)
const NOT_TABLE=new Set(['select','values','unnest','json_table','generate_series','lateral','only','table','exists','case','when','then','else','end','union','except','intersect','where','group','order','having','limit','offset','join','left','right','inner','full','cross','natural','outer','on','using','set','returning','window','qualify','fetch','for','outfile','dumpfile','stdin','stdout'])
// Parse a possibly schema-qualified name at t[j]; returns {name,next} or null.
function readName(t,j){
 if(!isWordTok(t[j]))return null
 let name=cleanIdent(t[j]);j++
 while(t[j]==='.'&&isWordTok(t[j+1])){name+='.'+cleanIdent(t[j+1]);j+=2}
 return {name,next:j}
}
// Collect CTE names defined anywhere in the statement (approximation:
// statement-wide scope, matching prior behaviour; shadowing real tables).
function cteNames(t,l){
 const ctes=new Set()
 for(let i=0;i<t.length;i++){
  if(l[i]!=='with')continue
  let j=i+1
  if(l[j]==='recursive')j++
  while(isWordTok(t[j])){
   const name=cleanIdent(t[j]).toLowerCase();j++
   if(t[j]==='('){let d=0;while(j<t.length){if(t[j]==='(')d++;else if(t[j]===')'){d--;if(!d){j++;break}}j++}}
   if(l[j]!=='as')break
   j++
   if(l[j]==='not'&&l[j+1]==='materialized')j+=2
   else if(l[j]==='materialized')j++
   if(t[j]!=='(')break
   ctes.add(name)
   let d=0
   while(j<t.length){if(t[j]==='(')d++;else if(t[j]===')'){d--;if(!d){j++;break}}j++}
   if(t[j]!==',')break
   j++
  }
 }
 return ctes
}
// Optional token ranges refer to the comment-free stream. Report each source
// occurrence before deduplication so editors can locate repeated reads.
export function parseTables(t,onRead){
 t=t.filter(x=>!isComment(x))
 const l=t.map(x=>x.toLowerCase()),out=[],seen=new Set(),ctes=cteNames(t,l)
 const add=(name,write)=>{
  if(!name)return
  const key=name.toLowerCase()+'|'+(write?'w':'r')
  if(seen.has(key))return
  seen.add(key);out.push({name,write})
 }
 // Read a table reference after a trigger keyword at position j.
 // Returns index just past the name (or j unchanged if none).
 const readRef=(j,write,allowParen=false)=>{
  while(['if','not','exists','only','lateral','table'].includes(l[j]))j++
  if(!isWordTok(t[j])||NOT_TABLE.has(l[j]))return j
  const r=readName(t,j)
  if(!r)return j
  // name(...) in a read position is a table function, not a dataset.
  if(!write&&!allowParen&&t[r.next]==='(')return r.next
  if(!write&&!r.name.includes('.')&&ctes.has(r.name.toLowerCase()))return r.next
  if(!write)onRead?.(r.name,j,r.next)
  add(r.name,write)
  return r.next
 }
 const frames=[{from:false,funcFrom:false}]
 const isCreate=l[0]==='create'
 for(let i=0;i<t.length;i++){
  const x=l[i],frame=frames.at(-1)
  if(x==='('){
   const prev=l[i-1]
   frames.push({from:false,funcFrom:['extract','substring','trim','position','overlay'].includes(prev)})
   continue
  }
  if(x===')'){if(frames.length>1)frames.pop();continue}
  if(['where','group','order','having','limit','offset','fetch','union','except','intersect','window','qualify','returning','select'].includes(x))frame.from=false
  if(x==='from'&&frame.funcFrom)continue
  // DELETE [alias,...] FROM target [USING ...]
  if(x==='delete'&&(i===0||l[i-1]===')'||l[i-1]==='with')){
   let j=i+1,depth=0
   while(j<t.length&&!(depth===0&&l[j]==='from')){
    if(t[j]==='(')depth++;else if(t[j]===')')depth--
    j++
   }
   if(l[j]==='from'){frame.from=true;i=readRef(j+1,true)-1;continue}
   continue
  }
  // COPY target [(cols)] FROM/TO ...  /  COPY (query) TO ...
  if(x==='copy'&&i===0){
   if(t[i+1]!=='(')i=readRef(i+1,true)-1
   continue
  }
  if(x==='merge'){
   let j=i+1;if(l[j]==='into')j++
   i=readRef(j,true)-1;continue
  }
  if(x==='update'&&l[i-1]!=='for'&&l[i-1]!=='then'&&(i===0||l[i-1]===')'||l[i-1]==='with')){
   i=readRef(i+1,true)-1;continue
  }
  if(x==='into'){
   if(['outfile','dumpfile'].includes(l[i+1]))continue
   i=readRef(i+1,true)-1;continue
  }
  if(x==='overwrite'){i=readRef(i+1,true)-1;continue}
  // DDL target: CREATE/DROP/TRUNCATE/ALTER/COMMENT ON ... TABLE|VIEW name
  if((x==='table'||x==='view')&&['create','replace','materialized','external','temp','temporary','drop','truncate','alter','on'].includes(l[i-1])){
   const multi=['drop','truncate'].includes(l[i-1])||(l[i-1]==='temporary'&&l[i-2]==='drop')
   let j=readRef(i+1,true)
   if(multi){
    while(t[j]===','){
     const before=j
     j=readRef(j+1,true)
     if(j===before+1)break
    }
   }
   i=j-1;continue
  }
  if(x==='references'){i=readRef(i+1,false,true)-1;continue}
  if(x==='like'&&isCreate&&frames.length===1){
   let j=i+1;if(t[j]==='(')j++
   i=readRef(j,false)-1;continue
  }
  if(x==='from'||x==='join'||x==='straight_join'){
   frame.from=true
   i=readRef(i+1,false)-1;continue
  }
  if(x==='using'&&t[i+1]!=='('){i=readRef(i+1,false)-1;continue}
  if(x===','&&frame.from){i=readRef(i+1,false)-1;continue}
 }
 return out
}
export function tables(s){
 const refs=[],seen=new Set()
 for(const t of splitStatements(tokens(s))){
  for(const r of parseTables(t)){
   const key=r.name.toLowerCase()+'|'+(r.write?'w':'r')
   if(!seen.has(key)){seen.add(key);refs.push(r)}
  }
 }
 return refs
}
export function detect(s){
 s=s.trim()
 if(/^[{[]/.test(s)){try{JSON.parse(s);return 'JSON'}catch{if(/^\{|^\[\s*[{"\d]/.test(s)&&!/^\[.*?\]\(/.test(s))return 'JSON'}}
 if(/^(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|[a-z][\w:-]*(?:\s|\/?>))/i.test(s))return 'HTML'
 if(/^(select|with|insert|create|alter|delete|update|merge|drop|truncate|explain|show|use|set|replace|describe|begin|comment|rename|grant|revoke|copy|call)\b/i.test(s.replace(/^(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/,'')))return 'SQL'
 return 'MD'
}
export const FORMAT_LIMIT=150000
export async function processText(raw,kind=detect(raw),converted=''){
 let input=raw
 let s=raw.trim(),body=raw,tips=[],refs=[],name='',key=''
 try{
  if(kind==='SQL'){
   refs=tables(s)
   name=s.match(/^--\s*([^\n]+)/)?.[1]||refs.find(a=>a.write)?.name||refs[0]?.name||'SQL 查询'
   if(/\bselect\s+(distinct\s+)?(\w+\.)?\*/i.test(s))tips.push('明确列出需要的字段，减少读取量和表结构变动的影响。')
   if(/\bfrom\b/i.test(s)&&! /\bwhere\b/i.test(s))tips.push('当前未发现 WHERE。大表查询可按日期或分区缩小扫描范围。')
   if(/\bunion\b(?!\s+all)/i.test(s))tips.push('若无需去重，可考虑使用 UNION ALL。')
   if(/\b(update|delete)\b/i.test(s)&&! /\bwhere\b/i.test(s))tips.unshift('写操作未发现 WHERE，请核对影响范围。')
   if(s.length>FORMAT_LIMIT){
    body=s
    tips.push('SQL 较长（'+s.length+' 字符），已跳过格式化并保留原文，避免卡顿。解析与血缘仍按原文计算。')
   }else{
    for(const language of ['sql','spark','postgresql','bigquery','mysql']){
     try{body=format(s,{language,keywordCase:'upper',tabWidth:2});break}catch(e){if(language==='mysql')throw e}
    }
   }
   key=body.trim().replace(/;$/,'')
  }else{
   if(kind==='JSON'){
    let obj=JSON.parse(s)
    name=Array.isArray(obj)?'列表 · '+obj.length+' 项':Object.keys(obj||{}).slice(0,3).join(' · ')
    if(Array.isArray(obj)&&obj.length>100)tips.push('大型列表可考虑分页处理，降低一次加载的内存消耗。')
   }
   if(kind==='MD'){
    input=converted||(/^\s*<table[\s>]/i.test(raw)&&htmlTable(raw))||markdownTables(raw)
    name=s.match(/^# +(.+)/m)?.[1]||s.split('\n')[0].replace(/^[#*> -]+/,'')
    if(input!==raw&&input.startsWith('| '))name=input.split('\n')[0].split('|').map(v=>v.trim()).filter(v=>v&&v!=='#').slice(0,4).join(' · ')||'数据表格'
    if(!/^# /m.test(s)&&input===raw)tips.push('添加一级标题，方便按主题检索和生成目录。')
    if(/\]\(\)/.test(s))tips.push('发现空链接，建议补齐目标地址。')
   }
   if(kind==='HTML'){
    name=s.match(/<(?:title|h1)[^>]*>([^<]+)/i)?.[1]||s.match(/<([\w-]+)/)?.[1]
    if(/<img\b(?![^>]*\balt\s*=)/i.test(s))tips.push('为图片添加 alt 文本，改善读屏体验。')
    if(/<html\b(?![^>]*\blang=)/i.test(s))tips.push('在 html 标签中声明页面语言。')
   }
   if(input.length>FORMAT_LIMIT){
    body=input
    tips.push('内容较长（'+input.length+' 字符），已跳过格式化并保留原文，避免卡顿。')
   }else{
    body=await prettier.format(input,{parser:{MD:'markdown',HTML:'html',JSON:'json'}[kind],plugins:[md,html,babel,estree],printWidth:kind==='JSON'?1:86,tabWidth:2,embeddedLanguageFormatting:'off'})
   }
   key=kind==='JSON'||kind==='MD'&&input!==raw?body:raw.replace(/\r\n/g,'\n').trimEnd()
  }
 }catch(e){body=raw;tips.unshift('格式化失败，已保留原文。'+e.message.slice(0,140))}
 return {kind,raw,body,key:key||raw,name:(name||kind+' 片段').trim().slice(0,60),tips,refs,time:Date.now(),star:false}
}
