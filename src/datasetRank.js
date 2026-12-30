// Rank reusable queries separately from the physical dictionary. A dataset
// can be the best source even if none of its tables has a local definition.
const norm=text=>String(text||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
const common=/数据集|上游|下游|根据|通过|形成|一张|宽表|关联|查询|情况|统计|分析|汇总|明细|报表|清单|数据(?!源)|已有|给我|帮我|合并|作为|进行|分别|关联键|指定|输出|结果|需要|按月|按日|每个|各个/g
// Business actions carry more information than words shared by both sides
// of a join. Check the output and source query, not only the dataset title.
const subjects=[
 {need:/接入|数据源/,title:/接入|数据源/,sql:/source_(?:id|name|type)|\b(?:di_)?datasource\b|数据源名称/i},
 {need:/订阅/,title:/订阅/,sql:/subscri\w+|order_status|订阅(?:时间|状态|编号)/i},
 {need:/调用|访问日志/,title:/调用|访问日志/,sql:/response_(?:time|status)|request_param|调用时间/i}
]
// Operation matches break ties only after a report matches the topic.
const operations=[
 [/均值|平均|人均/,/\bavg\s*\(/i,'平均值'],
 [/合计|总额|总量|求和/,/\bsum\s*\(/i,'求和'],
 [/去重|人数|不重复/,/\bcount\s*\(\s*distinct\b/i,'去重计数'],
 [/次数|笔数|人次|条数/,/\bcount\s*\(\s*(?!\s*distinct\b)/i,'计数'],
 [/排名|排行|名次/,/\b(?:dense_rank|rank|row_number)\s*\(/i,'排名']
]
const quote=/[「『《“"\x60]([^」』》”"\x60\n]{2,100})[」』》”"\x60]/gu
const keyPattern=/(?:通过|根据|使用|按照|按|以(?!及)|基于|用(?!户))\s*[「『《“"\x60]?((?:(?!通过|按照|和|与)[\p{L}\p{N}_.$]){2,40}?)[」』》”"\x60]?\s*(?:字段|来|做|进行|为键|作为主键|作为关联键)?\s*(?:关联|连接|合并|拼接|匹配|join)/iu

function tokens(s){
 const words=new Set()
 for(const part of s.match(/[a-z][a-z0-9_.]*|[\p{Script=Han}]+/gu)||[]){
  if(/^[a-z]/.test(part)){if(part.length>2)words.add(part);continue}
  for(let i=1;i<part.length;i++)words.add(part.slice(i-1,i+1))
 }
 return [...words]
}
function sourcePhrases(request,terms){
 const key=request.match(keyPattern)?.[1]||''
 const rest=request.replace(keyPattern,' ')
 const quoted=[...rest.matchAll(quote)].map(m=>m[1])
 const pieces=rest.replace(quote,' ').split(/以及|[和与、，,；;\n+]/)
 const phrases=[...new Set([...quoted,...pieces])]
  .map(s=>norm(s).replace(/^(?:请|帮我|给我|将|把|参考|生成|使用|基于|已有|取|用(?!户))+/,''))
  .filter(s=>s.length>=2&&s.length<=120)
  .slice(0,12)
 const aliases=new Map()
 for(const {via,synonym} of terms){
  if(!via)continue
  if(!aliases.has(via))aliases.set(via,new Set([via]))
  aliases.get(via).add(synonym)
 }
 return {key,phrases:phrases.map(s=>({
  s,words:tokens(s.replace(common,' ')),subjects:subjects.filter(t=>t.need.test(s)),
  concepts:[...aliases].filter(([via])=>s.includes(via)).map(([,group])=>[...group])
 }))}
}
export function datasetProfile(row,evidence,map){
 // Only index dictionary descriptions of columns actually used by this
 // query. Giving every report every field of a wide table drowns out intent.
 const fields=new Set()
 for(const source of evidence.sources){
  const e=map.get(source.toLowerCase())
  if(!e||e.dropped)continue
  for(const f of e.fields){
   if(!evidence.names.has(norm(f.name)))continue
   const label=f.chineseName||f.comment
   if(label)fields.add(norm(label))
  }
 }
 return {title:norm(row.name),tags:(row.tags||[]).map(norm),
  labels:evidence.outputs.map(o=>norm(o.name)),fields:[...fields],evidence,
  operations:operations.filter(([,pattern])=>pattern.test(evidence.projection)),
  subjects:new Set(subjects.filter(t=>t.sql.test(evidence.sql)))}
}
// These are search hints for output names, never asserted join predicates.
// System names and application names often coexist in the same query.
function keyCandidates(key,outputs){
 if(!key)return []
 const word=norm(key)
 const occurrences=outputs.filter(o=>norm(o.name)===word)
 if(occurrences.length)return occurrences
 const system=/^(?:应用|业务)?系统(?:名|名称)?$/.test(word)
 const match=system?/^(?:(?:申请|所属|业务|应用)?系统(?:名|名称)?|(?:.*_)?(?:sys|system)_name|xtmc)$/i:null
 return outputs.filter(o=>match?match.test(o.name):norm(o.name).includes(word)).slice(0,3)
}

function relevance(profile,{s,words,subjects,concepts}){
 const {title,tags,labels,fields,evidence}=profile
 if(title===s)return 200
 if(!words.length)return 0
 let subjectScore=0
 for(const subject of subjects){
  const named=subject.title.test(title),observed=profile.subjects.has(subject)
  if(named||observed)subjectScore+=named&&observed?24:8
 }
 if(subjects.length&&!subjectScore)return 0
 // Preserve the suffix (e.g. 订阅情况 vs 订阅明细) as a tie-breaker.
 const core=s.replace(/^(?:上游|下游)/,'').replace(/数据(?!源)/g,'')
 let hits=0,titleHits=0,outputHits=0,value=0
 for(const word of words){
  const named=title.includes(word),output=labels.some(c=>c.includes(word)),tag=tags.some(t=>t.includes(word))
  const used=fields.some(c=>c.includes(word))
  if(!named&&!output&&!tag&&!used)continue
  if(named)titleHits++
  if(output||used)outputHits++
  hits++
  value+=(named?6:0)+(output?5:0)+(tag?3:0)+(used?3:0)
 }
 const prominent=group=>group.some(t=>title.includes(t)||labels.some(l=>l.includes(t)))
 const related=concepts.filter(group=>prominent(group)||group.some(t=>
  evidence.names.has(t)||fields.some(f=>f.includes(t)))).length
 const phrase=(core.length>=3||core.length===2&&words.includes(core))&&title.includes(core)
 const direct=title.length>=3&&s.includes(title)
 const byField=labels.some(c=>c.length>=3&&s.includes(c))
 const byTag=tags.some(t=>t.length>=2&&s.includes(t))
 // A department and an employee alone don't make a payroll report.
 // Synonyms without literal hits must cover all requested concepts.
 const semantic=related>=2&&related===concepts.length&&concepts.some(prominent)
 const lexical=hits>=2&&(titleHits||outputHits>=2)
 if(!direct&&!phrase&&!byField&&!byTag&&subjectScore<16&&!semantic&&!lexical)return 0
 return subjectScore+related*6+(direct?60:0)+(phrase?30:0)+(byField?9:0)+(byTag?6:0)+value+10*hits/words.length
}

export function prioritizeDatasets(candidates,request,pinned,terms){
 const {key,phrases}=sourcePhrases(request,terms)
 const selected=new Map(),matches=new Map()
 for(const h of candidates){
  const {profile,ref}=h.doc
  const keys=keyCandidates(key,profile.evidence.outputs)
  h.operation=profile.operations.find(([pattern])=>pattern.test(request))?.[2]
  h.keys=keys
  if(pinned?.has(ref.id||ref.name)){h.pinned=true;selected.set(h,'手动指定')}
  for(const phrase of phrases){
   const value=relevance(profile,phrase)
   if(!value)continue
   const score=value+Math.min(h.score,30)/10+(keys.length?4:0)+(h.operation?12:0)
   const best=matches.get(phrase)
   if(!best||score>best.score)matches.set(phrase,{h,score})
   h.similarity=Math.max(h.similarity||0,value)
  }
 }
 for(const phrase of phrases){
  const h=matches.get(phrase)?.h
  if(h&&!selected.has(h))selected.set(h,'匹配 '+phrase.s)
 }
 for(const [h,reason] of selected){
  h.reason=reason
  h.key=key
 }
 return [...selected.keys()]
}
