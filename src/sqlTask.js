// Business requirements belong to the task, not the retrieval score. Only
// infer explicit statements. No field equality follows from similar labels.
import {observedFields} from './observedFields.js'
import {joinEvidence,resolveTable} from './joinEvidence.js'
import {tokens,isComment} from './process.js'

const low=name=>String(name||'').toLowerCase()
export const coverageOptions={both:'两侧都保留',left:'保留左侧',matched:'仅保留匹配项'}
export const nullOptions={null:'保留 NULL',zero:'指标补 0'}
export function intentFrom(request){
 const prose=request.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'/g,' ').replace(/[「」“”]/g,'')
 const grain=prose.match(/(?:每(?:个|名|位|条|一)?)([\p{L}\d_、+]{1,20}?)\s*(?:一行|一条记录|一条数据)/u)?.[1]||
  prose.match(/(?:按(?:照)?|转为|转换为|汇总到|聚合到|粒度为|粒度[：:]|以)\s*([\p{L}\d_、+]{1,20}?)\s*(?:维度|粒度|分组|汇总|聚合|统计|为单位)/u)?.[1]||''
 const both=/(?:任意?一|只要一|任意|一|单)[方侧边].{0,15}(?:有|存在).{0,15}(?:显示|保留|展示|输出)|两[侧边].{0,6}(?:都|全部|均)保留|全外[联连]接/.test(prose)
 const coverage=both?'both':/(?:只|仅)保留.{0,5}(?:匹配|都有|都存在)/.test(prose)?'matched':/保留左(?:表|侧)全部|以左表为准/.test(prose)?'left':''
 const nulls=/(?:未匹配|没有|缺失|缺省|不存在|无数据|无值).{0,15}(?:留空|为空|保留\s*null|为\s*null)/i.test(prose)?'null':
  /(?:未匹配|没有|缺失|空值|无数据|无值).{0,12}(?:补|填|置为|显示为)\s*0/.test(prose)?'zero':''
 return {grain,coverage,nulls}
}

export function fieldList(e,map){
 return e.fields.length?e.fields:observedFields(map).get(e)||[]
}

export function taskSources(plan,map){
 const sources=[]
 for(const ref of plan.refs){
  if(ref.type==='历史 SQL'){
   sources.push({id:'历史 SQL:'+ref.sourceId,name:ref.name,dataset:true,fields:ref.outputs||[],ref})
  }else if(ref.type==='表结构'){
   const id=low(ref.name),e=map.get(id)
   if(e)sources.push({id,name:e.name,label:e.chineseName||e.comment,fields:fieldList(e,map),observed:!e.fields.length,ref})
  }
 }
 return sources
}

export function selectedColumns(fields,links){
 const selected=new Map()
 function add(table,name){
  if(!selected.has(table))selected.set(table,new Set())
  selected.get(table).add(low(name))
 }
 for(const {table,name} of fields)add(low(table),name)
 for(const link of links)for(const {id,name} of link)add(id,name)
 return selected
}

// Resolve saved column choices against the actual selected sources each time.
// Never resurrect an excluded dataset or a field from a replaced dictionary.
export function describeTask({request,criteria={},sources,fields=[],links=[],specified=[],map}){
 const inferred=intentFrom(request),intent={...inferred}
 for(const key of ['grain','coverage','nulls'])if(criteria[key])intent[key]=criteria[key]
 const {grain,coverage,nulls}=intent
 const design={},warnings=[],byID=new Map(sources.map(source=>[source.id,source]))
 if(grain)design.结果粒度='每个「'+grain+'」一行'
 if(coverageOptions[coverage])design.保留范围=coverageOptions[coverage]
 if(nullOptions[nulls])design.缺失指标=nullOptions[nulls]
 const choices=[]
 for(const {table,name} of fields){
  const source=byID.get(low(table)),field=source?.fields.find(f=>low(f.name)===low(name))
  if(!field){warnings.push(table+'.'+name+' 未纳入，检查字典和参考上限。');continue}
  choices.push({表:source.name,字段:field.name,...(source.observed?{依据:'历史 SQL 引用'}:{})})
 }
 if(choices.length)design.指定字段=choices
 const pairs=[]
 function describe({id,name}){
  const source=byID.get(id)
  if(!source||source.fields.filter(f=>f.name===name).length!==1)return
  return source.dataset?{数据集:source.name,输出列:name}:{表:source.name,字段:name}
 }
 for(const pair of links){
  const [left,right]=pair.map(describe)
  if(!left||!right)warnings.push('已指定的关联字段未能匹配，请检查来源或参考上限。')
  else pairs.push([left,right])
 }
 if(pairs.length)design.指定等值关联=pairs
 for(const name of specified){
  const e=resolveTable(map,low(name))||map.get(low(name))
  if(e?.dropped)warnings.push(name+' 已标记删除。')
  else if(!e?.fields.length)warnings.push(name+' 缺少字典，只使用有依据的字段。')
  else if(!byID.has(low(e.name)))warnings.push(name+' 的字段未纳入，请检查排除项和参考上限。')
 }
 if(sources.some(s=>s.dataset&&s.ref.masked))warnings.push('数据集的常量或参数已脱敏。依赖这些筛选值时，请在需求中补充。')
 return {design:Object.keys(design).length?design:undefined,intent,inferred,warnings,sources}
}

// Present the same model input without JSON escapes. Never copy settings,
// authentication data, local IDs or material left out of the actual request.
export function readableInput(payload){
 const input=JSON.parse(payload)
 const parts=['方言 · '+input.方言,'本轮需求\n'+input.需求]
 if(input.取数要求)parts.push('取数要求\n'+JSON.stringify(input.取数要求,null,2))
 if(input.指定来源表)parts.push('指定来源表\n'+input.指定来源表.join('\n'))
 if(input.当前SQL)parts.push('当前 SQL\n'+input.当前SQL)
 if(input.前序需求?.length)parts.push('前序需求\n'+input.前序需求.map((q,i)=>i+1+'. '+q).join('\n'))
 for(const r of input.参考资料){
  const title=[r.重点关注?'重点':'',r.类别,r.名称].filter(Boolean).join(' · ')
  parts.push(title+'\n'+r.内容)
 }
 return parts.join('\n\n')
}

// Check only direct column mentions and simple, bound equalities. A wildcard
// can carry a field through multiple scopes without naming it again.
export function checkTask(sql,map,{fields=[],links=[]}={}){
 const issues=[]
 if(fields.length){
  const words=tokens(sql).filter(s=>!isComment(s))
  if(!words.some((s,i)=>s==='*'&&!/^count$/i.test(words[i-2]))){
   const names=new Set(words.map(w=>low(w.replace(/^["`\[]|["`\]]$/g,''))))
   const missing=fields.filter(f=>!names.has(low(f.name)))
   if(missing.length)issues.push({code:'missing-fields',message:'未直接引用已选字段 '+missing.slice(0,6).map(f=>f.table+'.'+f.name).join('、')+'，请核对输出或计算口径。'})
  }
 }
 if(links.length){
  const actual=joinEvidence(sql,map)
  for(const [a,b] of links){
   const match=actual.find(j=>low(j.left)===a.id&&low(j.right)===b.id||low(j.left)===b.id&&low(j.right)===a.id)
   if(!match)continue
   const [l,r]=low(match.left)===a.id?[a,b]:[b,a]
   if(!match.pairs.some(([x,y])=>low(x)===low(l.name)&&low(y)===low(r.name))){
    issues.push({code:'required-join',message:'请核对指定的关联条件 '+match.left+'.'+l.name+' = '+match.right+'.'+r.name})
   }
  }
 }
 return issues
}
