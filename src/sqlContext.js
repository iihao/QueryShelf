// Build the exact references shown in the studio. No rows, ranking metadata or
// feedback are serialized into the model request.
import {analyze} from './catalog.js'
import {resolveTable} from './joinEvidence.js'
import {tokens,isComment} from './process.js'
import {estimateTokens,referenceTokens,tableReference} from './retrieve.js'
import {fieldsOf} from './standards.js'
import {conflictingSource} from './sqlSources.js'

const low=s=>String(s||'').toLowerCase()
const table=it=>it.type==='表结构'
const history=it=>it.type==='历史 SQL'
const dataset=it=>history(it)&&(it.datasetMatch||it.focus)
const byName=it=>low(it.name)
const identifiers=s=>new Set(low(s).match(/[a-z_][\w$]*(?:\.[a-z_][\w$]*)*/g)||[])

// A masked copy of pasted SQL can contradict literal filters in the user's
// original. Compare token boundaries rather than raw whitespace or comments.
function querySignature(text){
 return '\n'+tokens(text).filter(t=>!isComment(t)).map(t=>
  t.startsWith("'")&&t!=="''"?"'?'":/^\d{6,}$/.test(t)?'?':low(t)).join('\n')+'\n'
}

export function draftHints(sql,map){
 const tables=new Set(),columns=new Set(),sources=[]
 if(sql.trim()){
  for(const {name,write} of analyze(sql).refs){
   if(write)continue
   sources.push(name)
   const key=low(name),e=resolveTable(map,key)
   if(e)tables.add(low(e.name))
   else if(map.has(key)&&!map.get(key).dropped&&!map.get(key).fields.length)tables.add(key)
  }
  for(const t of tokens(sql)){
   if(/^[\p{L}_][\p{L}\p{N}_$]*$/u.test(t))columns.add(low(t))
   else if(/^["`\[]/.test(t))columns.add(low(t.slice(1,-1)))
  }
 }
 return {tables,columns,sources}
}
export function namedTables(request,map){
 return new Set([...identifiers(request)].filter(key=>map.has(key)&&!map.get(key).dropped))
}

function enumText(values){
 return values.map(v=>JSON.stringify(v.value)+'='+v.label).join(' ')
}
function tableParts(it,e,{topic,words,draft,ruleFields,joinFields,complete,selected}){
 const ev=it.evidence||{},ranked=new Map((ev.ranked||[]).map((i,k)=>[i,k]))
 const exact=new Set(ev.exact),hits=new Map(ev.enumMatches),key=byName(it)
 const synonyms=new Set(ev.synonyms)
 const title=[...new Set([e.name,e.chineseName,e.comment].filter(Boolean))].join(' ')
 const core=[],extra=[],labels=[]
 const specific=it.focus||draft.tables.has(key)||words.has(key)||ev.title
 const candidates=[],enumerate=/枚举|码值|编码|状态分布/.test(topic)
 e.fields.forEach((f,i)=>{
  const name=low(f.name),label=f.chineseName||f.comment||''
  const match=[...(hits.get(i)||[])]
  // Exact hits in the ranker are score-capped. Recover late matches from
  // the source schema, including manually pinned tables outside its top N.
  if(!match.length)for(const v of f.enums||[]){
   if(v.label&&(topic.includes(low(v.label))||synonyms.has(v.label)))match.push(v)
  }
  const required=ruleFields.has(name)||joinFields?.has(name)||f.pk||f.partition||
   words.has(name)||(draft.tables.has(key)&&draft.columns.has(name))||match.length
  const direct=exact.has(i)||(label.length>=2&&topic.includes(low(label)))
  const rank=ranked.get(i)??Infinity
  const likelyKey=/(?:^|_)(?:id|key|code|dt|date|time|year|month|term)$/i.test(name)||
   /学号|工号|编号|日期|时间|学期|学年/.test(label)
  const priority=selected?.has(name)?-1:required?0:direct||rank<2?1:rank<8?2:likelyKey?3:4
  candidates.push({f,match,priority,rank})
 })
 candidates.sort((a,b)=>a.priority-b.priority||a.rank-b.rank)
 let secondary=0
 for(const {f,match,priority} of candidates){
  if(!complete&&priority>1&&secondary++>=(specific?12:7))break
  if(!complete&&priority===4&&e.fields.length>14&&(candidates[0].priority<4||extra.length>=4))break
  const values=match.length?match:(f.enums?.length<=8||enumerate?f.enums?.slice(0,12):[])||[]
  const code=f.codeTable
  const text=[f.name,f.type,f.pk?'PK':f.unique?'UNIQUE':'',f.partition?'分区':'',
   f.chineseName,f.comment!==f.chineseName&&f.comment,code&&('码表 '+code.table+'('+code.code+','+code.label+')'),
   values.length&&enumText(values)].filter(Boolean).join(' ')
  if(match.length)labels.push(f.name+' '+enumText(match))
  if(priority<=0)core.push(text)
  else extra.push(text)
 }
 // Even weak matches need at least one real column to be useful.
 const target=Math.min(3,candidates.filter(x=>x.priority<=1).length)
 while(extra.length&&core.length<Math.max(1,target))core.push(extra.shift())
 return {title,core,extra,total:e.fields.length,labels}
}

const joinText=j=>j.pairs.map(([a,b])=>j.left+'.'+a+'='+j.right+'.'+b).join(' AND ')
function collectJoins(histories,names){
 const seen=new Set(),fields=new Map(),sources=new Map()
 for(const it of histories){
  for(const j of it.joins||[]){
   const a=low(j.left),b=low(j.right)
   if(!names.has(a)||!names.has(b))continue
   const text=joinText(j)
   if(seen.has(text))continue
   seen.add(text)
   if(!sources.has(it))sources.set(it,[])
   sources.get(it).push(j)
   for(const [key,i] of [[a,0],[b,1]]){
    if(!fields.has(key))fields.set(key,new Set())
    for(const pair of j.pairs)fields.get(key).add(low(pair[i]))
   }
  }
 }
 return {sources,fields}
}

// A lineage edge indicates data flow, never an equality. Excluding a table
// also removes derived references to it from history and lineage.
function related(items,excluded,map,specified){
 if(!excluded.size&&!specified.length)return items
 // 未写 schema 的历史 SQL 无法排除同名表的可能，但不误伤明确指定其他 schema 的 SQL。
 const short=new Set()
 for(const key of excluded)if(map.has(key)&&key.includes('.'))short.add(key.slice(key.lastIndexOf('.')+1))
 const blocked=name=>excluded.has(low(name))||short.has(low(name))
 const conflict=conflictingSource(specified)
 const result=[]
 for(const it of items){
  if(table(it)&&(excluded.has(byName(it))||!it.focus&&conflict(it.name)))continue
  if(history(it)&&!it.focus&&(it.tables?.some(conflict)||it.physicalTables?.some(conflict)))continue
  if(history(it)&&(excluded.has('历史 SQL:'+(it.sourceId||it.name))||it.tables?.some(blocked)||it.physicalTables?.some(blocked)||
   it.joins?.some(j=>blocked(j.left)||blocked(j.right))))continue
  if(it.type==='表血缘'){
   const lines=it.text.split('\n').filter(line=>!line.split(' → ').some(name=>blocked(name)||conflict(name)))
   if(!lines.length)continue
   result.push({...it,text:lines.join('\n'),source:it})
  }else result.push(it)
 }
 return result
}

export function planReferences(active,{map,topic='',request=topic,draft=draftHints('',map),compact=true,budget=0,excluded=new Set(),specified=[],selectedFields=new Map()}){
 const available=related(active,excluded,map,specified),original=referenceTokens(available),sent=new Map(),limited=new Set()
 const explicit=new Set(specified.map(low))
 for(const name of specified){
  if(name.includes('.'))continue
  const resolved=resolveTable(map,low(name))
  if(resolved)explicit.add(low(resolved.name))
 }
 for(const it of available)if(table(it)&&it.focus)explicit.add(byName(it))
 const priority=it=>it.focus||table(it)&&explicit.has(byName(it))
 // With a supplied query, generic column hits such as 部门 or 状态 are
 // insufficient reason to introduce an unrelated dataset or table.
 const inline=compact&&specified.length>0
 const normalized=low(request).replace(/\s+/g,'')
 const mentioned=name=>name?.length>=2&&normalized.includes(low(name).replace(/\s+/g,''))
 const matchesSource=name=>explicit.has(low(name))||draft.tables.has(low(name))
 let pasted
 const input=inline?available.filter(it=>{
  if(it.focus||mentioned(it.name))return true
  if(history(it)){
   if(!(it.reads||it.physicalTables||it.tables)?.some(matchesSource))return false
   if(!it.summarized&&/\bselect\b/i.test(request)){
    pasted??=querySignature(request)
    if(pasted.includes(querySignature(it.text)))return false
   }
   return true
  }
  if(it.type==='表血缘')return /血缘|来源表|加工链/.test(request)
  if(it.doc&&it.type!=='技能')return !!it.excerpt
  return true
 }):available
 const datasets=input.filter(dataset)
 let remaining=budget>0?budget:Infinity
 const put=(it,text=it.text,properties={})=>{
  const source=it.source||it,old=sent.get(source)
  const cost=budget>0?estimateTokens(text)-(old?estimateTokens(old.text):0):0
  if(cost>remaining){limited.add(source);return false}
  remaining-=cost
  sent.set(source,{...it,...properties,text})
  return true
 }
 // Reserve the smallest usable representation of *each* requested query
 // before expanding any one of them. Never send an arbitrary SQL substring.
 function packDatasets(){
  if(!budget){for(const it of datasets)put(it);return}
  const partial=[]
  for(const it of datasets){
   const options=[it.text,it.summary,it.outline].filter(Boolean)
   const smallest=options.reduce((a,b)=>estimateTokens(a)<=estimateTokens(b)?a:b)
   if(smallest===it.text)put(it)
   else if(put(it,smallest,{summarized:true}))partial.push(it)
  }
  for(const it of partial){
   if(!put(it)&&it.summary&&it.summary!==sent.get(it).text)put(it,it.summary,{summarized:true})
  }
 }
 const finish=()=>{
  const refs=[...sent.values()],tokens=referenceTokens(refs)
  return {refs,sent,limited,tokens,original,omitted:active.length-refs.length,
   joins:refs.flatMap(r=>r.usedJoins||[]),tables:refs.filter(table)}
 }
 if(!compact){
  for(const it of input)if(priority(it)&&!dataset(it)){
   const e=table(it)&&map.get(byName(it))
   if(!e?.fields.length){put(it);continue}
   put(it,tableReference(e,true).text,{fieldCount:e.fields.length,preview:'完整字段 · '+e.fields.length+' 列'})
  }
  packDatasets()
  for(const it of input)if(!priority(it)&&!dataset(it))put(it)
  return finish()
 }
 const rules=input.filter(it=>it.rule),ruleFields=new Set(rules.flatMap(it=>fieldsOf(it.rule.sql)))
 const words=identifiers(request)
 for(const name of explicit)words.add(name)
 for(const word of [...words])if(word.includes('.'))words.add(word.split('.').at(-1))
 const tables=input.filter(table),top=Math.max(0,...tables.map(it=>it.score||0))
 const concepts=new Set(),columns=new Set(),histories=input.filter(history)
 const namedExamples=new Set((datasets.length?datasets:histories.filter(it=>it.titleHit))
  .flatMap(it=>[...(it.tables||[]),...(it.physicalTables||[])].map(low)))
 const anchor=it=>it.focus||draft.tables.has(byName(it))||words.has(byName(it))
 const linked=new Set(histories.flatMap(it=>(it.joins||[]).flatMap(j=>[low(j.left),low(j.right)])))
 const keep=tables.filter(it=>{
  const ev=it.evidence
  if(!ev)return true
  // An exact enum hit can dwarf the score of the dimension needed for
  // grouping. Keep the best source of each distinct field concept.
  const fields=map.get(byName(it))?.fields||[]
  const adds=ev.concepts?.some(term=>!concepts.has(term))
  const direct=ev.exact.map(i=>fields[i]).filter(Boolean).map(f=>low(f.name)+'|'+(f.chineseName||f.comment||''))
  const unique=direct.some(c=>!columns.has(c))
  const e=map.get(byName(it))
  const title=inline?mentioned(e?.chineseName)||mentioned(e?.comment):ev.title
  const relevant=anchor(it)||namedExamples.has(byName(it))||title||ev.rule
  if(inline&&!relevant)return false
  const strong=relevant||ev.enumMatches.length||unique
  if(datasets.length&&!strong)return false
  if(!strong){
   // A weak substring of an identifier (e.g. 学生 in 学生编号) is not
   // enough to add an unrelated fact table and an unnecessary join.
   const f=ev.ranked.length===1&&fields[ev.ranked[0]]
   if(!direct.length&&f&&it.score<top*.2&&/(编号|学号|工号)$/.test(f.chineseName||f.comment||''))return false
   if(!adds&&(ev.lineageOnly||it.score<top*.68)&&!(direct.length&&linked.has(byName(it))))return false
  }
  for(const term of ev.concepts||[])concepts.add(term)
  for(const col of direct)columns.add(col)
  return true
 }).sort((a,b)=>Number(anchor(b))-Number(anchor(a)))
 const names=new Set(keep.map(byName))
 const {sources,fields}=collectJoins(histories,names)
 const parts=new Map(),lowerTopic=low(topic)
 for(const it of keep){
  const e=map.get(byName(it))
  if(e)parts.set(it,tableParts(it,e,{topic:lowerTopic,words,draft,ruleFields,joinFields:fields.get(byName(it)),
   complete:priority(it),selected:selectedFields.get(byName(it))}))
 }
 // Preserve standards and explicitly pinned tables. A saved query is useful
 // in its own right, including when there is no DDL for its source tables.
 function putCore(it){
  const p=parts.get(it)
  if(!p)return put(it)
  // Reserve room for the other sources before growing a wide dictionary.
  const core=budget&&priority(it)?p.core.slice(0,3):p.core
  if(core.length<p.core.length)p.extra.unshift(...p.core.slice(core.length))
  const text=[p.title,...core].join('\n')
  put(it,text,{fieldCount:core.length})
 }
 for(const it of keep)if(priority(it))putCore(it)
 for(const it of rules)put(it)
 packDatasets()
 for(const it of keep)if(!priority(it))putCore(it)
 const included=new Set([...sent.keys()].filter(table).map(byName))
 for(const [it,joins] of sources){
  const valid=joins.filter(j=>included.has(low(j.left))&&included.has(low(j.right)))
  if(!valid.length)continue
  const predicates=valid.map(joinText).join('\n')
  if(dataset(it)){
   const r=sent.get(it)
   if(!r)continue
   if(!r.summarized)r.usedJoins=valid
   put(it,r.text+'\n历史关联条件 '+predicates,{summarized:r.summarized,usedJoins:valid})
   continue
  }
  put(it,predicates,{type:'历史关联条件',usedJoins:valid})
 }
 for(const it of input){
  if(!it.doc||it.type==='说明文档')continue
  if((datasets.length||inline)&&it.type==='规范文档'&&it.background)continue
  put(it)
 }
 for(const [it,p] of parts){
  if(!budget&&sent.has(it)){
   const r=sent.get(it)
   r.text=[r.text,...p.extra].join('\n')
   r.fieldCount+=p.extra.length
  }
 }
 for(let k=0,more=budget>0;more;k++){
  more=false
  for(const [it,p] of parts){
   const prev=sent.get(it)
   if(!prev||!p.extra[k])continue
   more=true
   put(it,prev.text+'\n'+p.extra[k],{fieldCount:prev.fieldCount+1})
  }
 }
 for(const [it,p] of parts){
  const r=sent.get(it)
  if(r){
   if(budget&&r.fieldCount<p.total&&priority(it))limited.add(it)
   const hint=map.get(byName(it)).chineseName||map.get(byName(it)).comment
   r.preview=[it.draft?'当前 SQL':'',hint,r.fieldCount?r.fieldCount+'/'+p.total+' 字段':'无字段',...p.labels.slice(0,2),it.preview].filter(Boolean).join(' · ')
  }
 }
 const examples=new Set()
 for(const it of histories){
  if(datasets.length||(!included.size&&!it.titleHit))continue
  const matches=(it.tables||[]).map(low).filter(t=>included.has(t))
  if(included.size&&!matches.length)continue
  const signature=matches.sort().join('|')
  if(it.truncated&&it.joins?.length)continue
  if(!it.titleHit&&(examples.has(signature)||sources.has(it)||it.joins?.length||it.truncated))continue
  if(!it.titleHit&&included.size&&(it.tables||[]).length!==matches.length)continue
  if(put(it,it.text,{usedJoins:sent.get(it)?.usedJoins||[]}))examples.add(signature)
 }
 for(const it of input){
  if(it.type==='说明文档'&&(!(datasets.length||inline)||!it.background)){
   if(it.excerpt)put(it,it.excerpt,{preview:'相关章节 · '+it.preview})
   else put(it)
  }
  if(it.type==='表血缘'&&(datasets.length?/血缘|来源表|加工链/:/血缘|上下游|上游|下游|来源表|加工链/).test(request))put(it)
 }
 return finish()
}

export function modelPrompt(context,request,dialect,refs,sources=[],design){
 return JSON.stringify({...context,需求:request,方言:dialect,...(design?{取数要求:design}:{}),...(sources.length?{指定来源表:sources}:{}),参考资料:refs.map(x=>({
  类别:history(x)?'已有数据集':x.type,...(history(x)?{名称:x.name}:{}),
  内容:x.text,...(x.focus||x.datasetMatch?{重点关注:true}:{})
 }))})
}
