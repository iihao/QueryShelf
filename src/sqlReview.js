// Only reason about a pair of directly bound sources. Each parenthesized
// expression owns its tokens so predicates cannot escape a nested SELECT.
import {scanTokens,isComment} from './process.js'

const endClause=/^(?:where|group|having|qualify|order|limit|offset|fetch|window|for|distribute|sort|cluster)$/
const unsupported=/^(?:union|except|intersect|minus|lateral|pivot|unpivot|natural|apply|semi|anti|cross|straight_join|asof)$/
const lower=s=>s.toLowerCase()
function identifier(s){
 if(/^[\p{L}_][\p{L}\p{N}_$]*$/u.test(s))return s
 if(s.length>2&&['""','``','[]'].includes(s[0]+s.at(-1)))return s.slice(1,-1).replaceAll(s.at(-1).repeat(2),s.at(-1))
 return ''
}

function statements(sql){
 const result=[],stack=[]
 let current=[]
 for(const t of scanTokens(sql)){
  if(isComment(t.text))continue
  if(t.text===')'){
   if(!stack.length)return []
   current=stack.pop()
   current.at(-1).end=t.end
  }else if(t.text===';'){
   if(stack.length)return []
   if(current.length)result.push(current)
   current=[]
  }else{
   t.word=lower(t.text)
   t.name=identifier(t.text)
   t.id=lower(t.name)
   current.push(t)
   if(t.text==='('){
    stack.push(current)
    current=t.children=[]
   }
  }
 }
 if(!stack.length&&current.length)result.push(current)
 return result
}

function split(tokens,separator){
 const items=[[]]
 for(const t of tokens){
  if(t.word===separator)items.push([])
  else items.at(-1).push(t)
 }
 return items
}

function unwrap(tokens){
 while(tokens.length===1&&tokens[0].children)tokens=tokens[0].children
 return tokens
}

function column(t){
 if(t.length===3&&t[0].id&&t[1].word==='.'&&t[2].id)return {alias:t[0].id,field:t[2]}
}

function source(t){
 if(!t[0]?.id)return
 let i=1,last=t[0],name=last.id
 while(t[i]?.word==='.'&&t[i+1]?.id){
  last=t[i+1];name+='.'+last.id;i+=2
 }
 if(t[i]?.word==='as'){
  i++
  if(!t[i]?.id)return
 }
 if(i<t.length&&(i+1!==t.length||!t[i].id))return
 const alias=t[i]||last
 return {name,alias:alias.id,label:alias.name,keys:new Set()}
}

function projectedColumn(expression){
 const end=expression.at(-2)?.word==='as'?expression.length-2:expression.length
 const col=end===1?{alias:'',field:expression[0]}:column(expression.slice(0,end))
 const output=expression.at(-1)
 if(col?.field.id&&output.id)return {...col,output}
}

// Track GROUP BY fields only if they are exposed by name. Expressions,
// ordinal positions and filter-restricted dimensions give no safe evidence.
function grouping(tokens){
 if(tokens[0]?.word!=='select'||tokens.some(t=>unsupported.test(t.word)||/^(?:having|qualify|limit|fetch)$/.test(t.word)))return
 const from=tokens.findIndex(t=>t.word==='from'),group=tokens.findIndex(t=>t.word==='group')
 if(from<2||group<=from||tokens[group+1]?.word!=='by')return
 const outputs=new Map()
 for(const expression of split(tokens.slice(1,from),',')){
  const col=projectedColumn(expression)
  if(col)outputs.set(col.field.id,outputs.has(col.field.id)?null:col)
 }
 const keys=new Map()
 for(const part of split(tokens.slice(group+2),',')){
  const key=projectedColumn(part)
  if(!key)return
  const col=outputs.get(key.field.id)
  if(!col||key.alias!==col.alias||keys.has(col.output.id))return
  keys.set(col.output.id,col.output.name)
 }
 const where=tokens.findIndex(t=>t.word==='where')
 if(where>=0&&tokens.slice(where+1,group).some(t=>t.children||keys.has(t.id)||keys.has(outputs.get(t.id)?.output.id)))return
 return keys
}

// Return keys only for a conjunction of direct cross-source equalities.
function bindKeys(condition,left,right){
 if(condition[0]?.word==='using'&&condition.length===2&&condition[1].children){
  for(const part of split(condition[1].children,',')){
   if(part.length!==1||!part[0].id)return false
   left.keys.add(part[0].id);right.keys.add(part[0].id)
  }
  return true
 }
 if(condition[0]?.word!=='on')return false
 for(const item of split(unwrap(condition.slice(1)),'and')){
  const pair=split(unwrap(item),'=')
  if(pair.length!==2)return false
  let [a,b]=pair.map(column)
  if(a?.alias===right.alias)[a,b]=[b,a]
  if(a?.alias!==left.alias||b?.alias!==right.alias)return false
  left.keys.add(a.field.id);right.keys.add(b.field.id)
 }
 return true
}

function filteredColumns(where){
 const terms=unwrap(where),columns=new Map()
 if(terms.some(t=>/^(?:or|case|between|xor)$/.test(t.word)))return columns
 for(const part of split(terms,'and')){
  const term=unwrap(part)
  if(term.some(t=>/^(?:or|case|xor)$/.test(t.word)))continue
  const col=column(term.slice(0,3))
  if(!col||columns.has(col.alias)||term.length<5||term.slice(4).some(t=>t.word==='is'))continue
  const op=term[3].word
  if(op==='<'&&term[4].word==='='&&term[5]?.word==='>')continue
  if(/^(?:=|<|>|like|ilike|in)$/.test(op)||op==='!'&&term[4].word==='='||
    op==='is'&&term[4].word==='not'&&term[5]?.word==='null')columns.set(col.alias,col.field)
 }
 return columns
}

// A full join preserves the rows, but a one-sided projection of the shared
// business key still loses the dimension value for the unmatched side.
function checkDimension(items,left,right,grain,report){
 if(!grain||left.keys.size!==1||right.keys.size!==1)return
 const columns=items.map(projectedColumn)
 for(const [side,other] of [[left,right],[right,left]]){
  const col=columns.find(c=>c?.alias===side.alias&&side.keys.has(c.field.id)&&c.output.id===lower(grain))
  if(!col||columns.some(c=>c?.alias===other.alias&&other.keys.has(c.field.id)))continue
  if(items.some(item=>item.some(t=>/^(?:\*|coalesce|isnull|ifnull|nvl|case)$/.test(t.word))))continue
  report(col.field,'join-dimension','「'+grain+'」只取了 '+side.label+' 侧的关联键。仅 '+other.label+' 侧有数据时该值为空，请用 COALESCE 合并两侧的键。')
 }
}

function reviewSelect(t,ctes,options,report){
 if(t[0]?.word!=='select'||t.some(x=>unsupported.test(x.word)))return
 const from=t.findIndex(x=>x.word==='from'),join=t.findIndex(x=>x.word==='join')
 if(from<2||join<=from||t.slice(join+1).some(x=>x.word==='join'))return
 let start=join
 if(t[start-1]?.word==='outer')start--
 if(/^(?:left|right|full|inner)$/.test(t[start-1]?.word))start--
 const type=t[start].word,left=source(t.slice(from+1,start))
 const on=t.findIndex((x,i)=>i>join&&/^(?:on|using)$/.test(x.word))
 if(on<=join+1||!t[on+1]||endClause.test(t[on+1].word))return
 const right=source(t.slice(join+1,on))
 if(!left||!right||left.alias===right.alias)return
 const joinRange={start:t[start].start,end:t[join].end}
 const nullable=[left,right].filter(s=>type==='full'||(s===left?type==='right':type==='left'))
 const where=t.findIndex(x=>x.word==='where')
 if(where>=0&&!options.matched){
  const tail=t.slice(where+1),end=tail.findIndex(x=>endClause.test(x.word))
  const columns=filteredColumns(end<0?tail:tail.slice(0,end))
  for(const side of nullable){
   const field=columns.get(side.alias)
   if(field)report(field,'outer-filter','WHERE 对 '+side.label+'.'+field.name+' 的过滤会排除 '+side.label+' 侧缺失的行。若需保留另一侧，请先在 '+side.label+' 侧过滤。')
  }
 }
 if(!options.final)return
 if(options.both&&type!=='full')report(joinRange,'join-coverage','要求保留任一侧有数据的记录，当前连接会丢失'+
  (type==='left'?'仅右侧':type==='right'?'仅左侧':'仅一侧')+'存在的行。请核对是否需要 FULL OUTER JOIN。')
 const items=split(t.slice(1,from),',')
 if(options.keepNull&&nullable.length){
  for(const item of items){
   if(!/^(?:coalesce|isnull|ifnull|nvl)$/.test(item[0]?.word)||!item[1]?.children)continue
   if(item.length>2&&!(item.length===3&&item[2].id||item.length===4&&item[2].word==='as'&&item[3].id))continue
   const args=split(item[1].children,',')
   if(args.length!==2||args[1].length!==1||!['0',"'0'"].includes(args[1][0].word))continue
   const col=column(args[0]),side=nullable.find(s=>s.alias===col?.alias)
   if(side)report(item[0],'missing-zero',side.label+'.'+col.field.name+' 在未匹配时会被补为 0。按缺失留空的要求，请保留 NULL。')
  }
 }
 const end=t.findIndex((x,i)=>i>on&&endClause.test(x.word))
 if(where>=0||!bindKeys(t.slice(on,end<0?t.length:end),left,right))return
 if(options.both&&type==='full')checkDimension(items,left,right,options.grain,report)
 for(const side of [left,right]){
  const keys=ctes.get(side.name)
  if(!keys||![...side.keys].every(key=>keys.has(key)))return
 }
 for(const side of [left,right]){
  const missing=[...ctes.get(side.name)].filter(([key])=>!side.keys.has(key)).map(([,name])=>name)
  if(!missing.length)continue
  const grain=options.grain?'按「'+options.grain+'」':'按目标粒度'
  report(joinRange,'join-grain',side.label+' 还按 '+missing.join('、')+' 分组，关联键未覆盖这些维度，另一侧指标可能重复。请先'+grain+'汇总或补齐关联键。')
 }
}

export function reviewQuery(sql,{request='',grain='',coverage='',nulls=''}={}){
 if(!sql||!/\bjoin\b/i.test(sql))return []
 const queries=statements(sql),issues=[]
 const both=coverage?coverage==='both':/(?:任一|任意一|一|单)[方侧边][^不无\n]{0,10}(?:有|存在)[^不无\n]{0,10}(?:显示|保留|展示|输出)|两[侧边]全部保留/.test(request)
 const keepNull=nulls?nulls==='null':/(?:未匹配|没有|缺失|不存在)[^不无\n]{0,12}(?:留空|为空|保留\s*null)/i.test(request)
 const matched=!both&&/(?:只|仅)(?:保留|显示|统计|要).{0,6}(?:匹配成功|匹配的|都存在|都有)/.test(request)
 function report({start,end},code,message){
  if(issues.length<12)issues.push({start,end,code,message,severity:'warning'})
 }
 for(const tokens of queries){
  const ctes=new Map()
  let i=0
  if(tokens[0].word==='with'){
   i++
   while(tokens[i]?.id&&tokens[i+1]?.word==='as'&&tokens[i+2]?.children){
    const body=tokens[i+2].children
    ctes.set(tokens[i].id,grouping(body))
    reviewSelect(body,ctes,{matched},report)
    i+=3
    if(tokens[i]?.word!==',')break
    i++
   }
  }
  reviewSelect(tokens.slice(i),ctes,{final:queries.length===1,both,keepNull,matched,grain},report)
 }
 let line=1,pos=0
 for(const issue of issues.sort((a,b)=>a.start-b.start)){
  while(pos<issue.start)if(sql[pos++]==='\n')line++
  issue.line=line
 }
 return issues
}
