// 本地混合检索：BM25 倒排索引 + 同义词扩展 + 精确命中强加权 + 本地向量余弦召回
// + 血缘一跳 + 字段裁剪 + token 预算打包 + 用户反馈加权。全部在本机完成，不发送资料。
// 向量为本地字符 n-gram / 词项 TF-IDF 特征哈希（256 维、余弦相似度），无需模型文件与网络；
// Apple NLContextualEmbedding 实测（Recall@5 0.123 vs 词法 0.737）不适合此场景，未采用。
import {buildVectorIndex,vectorScores} from './vector.js'
import {joinEvidence} from './joinEvidence.js'
import {tables as sqlTables} from './process.js'
import {datasetForRow} from './datasetEvidence.js'
import {datasetProfile,prioritizeDatasets} from './datasetRank.js'

const synonymGroups=[
 ['订单','order','orders'],['用户','user','users','客户','customer','customers'],
 ['销售','sales','revenue','营收','收入','金额','amount','实付'],
 ['日期','date','dt','day','每日','每天','按天'],['城市','city','地区','region','区域'],
 ['支付','paid','payment','payments','付款'],['商品','product','sku','item'],
 ['渠道','channel'],['数量','count','次数'],['访问','visit','pageview','浏览'],
 ['时间','time','timestamp'],['门店','shop','store'],['状态','status'],
 ['退款','refund'],['注册','signup','register'],['活跃','active','dau'],
 ['库存','stock','inventory'],
 ['应用系统','业务系统','系统名称','system_name','sys_name'],
 ['数据源','datasource','data_source'],['订阅','subscribe','subscription'],
 // 教育领域。注意不等价词不合并：本科生≠研究生、学生≠本科生，故不收本科生/研究生。
 ['院系','学院','学部','系部','单位','部门','组织机构','college','department','org','dept'],
 ['老师','教师','教职工','教员','师资','teacher'],
 ['在岗','在职'],
 ['薪资','薪酬','工资','待遇','salary','payroll'],
 ['职称','专业技术职务'],
 ['专业','学科','major','discipline'],
 ['课程','科目','course'],
 ['成绩','分数','平均分','score','grade'],
 ['就业','就业去向','毕业去向','employment'],
 ['招生','录取','生源','admission','enrollment'],
 ['宿舍','住宿','寝室','dormitory','dorm'],
 ['奖学金','助学金','奖助','scholarship'],
 ['科研','课题','项目','research'],
 ['导师','指导教师','advisor','supervisor','mentor'],
 ['工号','职工号'],
 ['学号','学生编号'],
 ['学生','学员','在校生','student']
]
const stopBigrams=new Set(['统计','查询','请问','多少','哪些','什么','如何','现在','一下','相关','情况','进行','需要','想要','帮忙','列出','显示','获取','得到','所有','全部','各个','每个','每位','以及','还有','是否','有没有','帮我','给我','看看'])
const stopWords=new Set(['select','from','where','join','group','limit','distinct','union','the','and','for','with'])

// 切分：英文标识符保留全名并拆分（schema/下划线/驼峰），中文保留整词（<=8 字）+ 二元组。
function tokenize(text){
 const out=new Map()
 const add=(term,factor)=>{if(term&&term.length>1)out.set(term,Math.max(out.get(term)||0,factor))}
 for(const s of String(text||'').match(/[A-Za-z][A-Za-z0-9_.]*|[\p{Script=Han}]+/gu)||[]){
  if(/^[A-Za-z]/.test(s)){
   const low=s.toLowerCase()
   add(low,low.includes('.')||low.includes('_')?1.5:1)
   const segments=low.split('.')
   if(segments.length>1)add(segments.at(-1),1.2)
   for(const part of s.split(/[._]/)){
    add(part.toLowerCase(),1)
    for(const camel of part.replace(/([a-z0-9])([A-Z])/g,'$1 $2').split(' '))add(camel.toLowerCase(),0.9)
   }
  }else{
   if(s.length===1)out.set(s,0.6) // 单字标签（如枚举 男/女）保留，权重低
   else{
    if(s.length<=8)add(s,1.6)
    for(let i=1;i<s.length;i++)add(s.slice(i-1,i+1),1)
   }
  }
 }
 return out
}
function groupWordsIn(query,baseTokens){
 const low=query.toLowerCase(),found=[]
 for(const group of synonymGroups){
  const hit=group.find(w=>/[\p{Script=Han}]/u.test(w)?query.includes(w):baseTokens.has(w))
  if(hit)found.push({group,hit})
 }
 return found
}
// 查询词：原词权重 1（整词/全名更高），同义词扩展权重 0.55 并记录来源用于命中理由。
function queryTerms(q){
 const base=tokenize(q),terms=new Map()
 const put=(term,weight,via,synonym)=>{
  const old=terms.get(term)
  if(!old||weight>old.weight)terms.set(term,{term,weight,via:via||'',synonym:synonym||''})
 }
 for(const [term,factor] of base){
  if(stopBigrams.has(term)||stopWords.has(term))continue
  put(term,factor)
 }
 for(const {group,hit} of groupWordsIn(q,base)){
  for(const word of group){
   if(word===hit)continue
   for(const [term,factor] of tokenize(word))put(term,0.55*factor,hit,word)
  }
 }
 return [...terms.values()].sort((a,b)=>b.weight-a.weight).slice(0,240)
}

const MAX_TABLES=10,MAX_HISTORY=5,MAX_DOCS=3,DOC_TEXT_LIMIT=5000,FIELD_LIMIT=80,TEXT_LIMIT=8000
const VECTOR_MIN_SIM=0.16,VECTOR_WEIGHT=10,VECTOR_REASON_SIM=0.3
const CORE_FIELD_CAP=40,LINEAGE_FIELD_CAP=12,SMALL_TABLE_FIELDS=25,ENUM_VALUE_CAP=12
// 参考资料不再设固定总量上限：自动检索本身受 top-N / 单条截断约束；
// 用户可在模型设置中按需配置参考 token 上限（0 表示不限制），超限时优先保留重点关注。
export const REFERENCE_TOKEN_WARN=80000
export function referenceChars(items){return (items||[]).reduce((n,it)=>n+(it?.text?.length||0),0)}
export function estimateTokens(text){
 let han=0,other=0
 for(const ch of String(text||'')){
  const c=ch.codePointAt(0)
  if((c>=0x3400&&c<=0x4dbf)||(c>=0x4e00&&c<=0x9fff)||(c>=0xf900&&c<=0xfaff))han++
  else other++
 }
 return han+Math.ceil(other/4)
}
export function referenceTokens(items){return (items||[]).reduce((n,it)=>n+estimateTokens(it?.text||''),0)}
// 按给定顺序（即优先级）取能装进字符上限的前缀；第一项装不下即停止，
// 不跳过高优先级项去凑后面的低优先级项（既有语义，勿改）。
// 可选字符上限：limit<=0 表示不限制；正数时按优先级前缀截断。
export function selectWithinLimit(items,limit=0){
 const list=[...(items||[])]
 if(!(limit>0))return list
 const picked=[];let total=0
 for(const it of list){
  const len=it?.text?.length||0
  if(total+len>limit)break
  total+=len;picked.push(it)
 }
 return picked
}
// 可选 token / 字符预算：0 或未配置表示不限制；超出时按优先级贪心跳过装不下的项。
// 重点关注项由调用方排在最前，因此预算紧张时优先保留。
export function selectWithinBudget(items,options={}){
 const tokenBudget=typeof options==='number'?options:(options.tokenBudget??0)
 const charLimit=typeof options==='number'?(options.charLimit??0):(options.charLimit??options.charBudget??0)
 const picked=[];let chars=0,tokens=0
 for(const it of items||[]){
  const len=it?.text?.length||0,tok=estimateTokens(it?.text||'')
  if(tokenBudget>0&&tokens+tok>tokenBudget)continue
  if(charLimit>0&&chars+len>charLimit)continue
  chars+=len;tokens+=tok;picked.push(it)
 }
 return picked
}

export function parseDocMeta(r){
 const body=String(r.body||r.raw||'')
 const m=/^\uFEFF?---\s*\n([\s\S]*?)\n---\s*\n?/.exec(body)
 const frontmatter=m?m[1]:'',fields={}
 for(const line of frontmatter.split('\n')){
  const kv=/^\s*([\w\u4e00-\u9fff-]+)\s*[:：]\s*(.*)$/.exec(line)
  if(kv)fields[kv[1].toLowerCase()]=kv[2].trim()
 }
 return {frontmatter,body:m?body.slice(m[0].length):body,fields}
}
const NORM_DOC=/规范|制度|标准|口径|规则|要求|指南|办法|细则|约定|准则|业务说明/
export function docKind(r){return classifyDoc(r,parseDocMeta(r).fields)}
function classifyDoc(r,fields){
 const name=String(r.name||''),tags=(r.tags||[]).map(t=>String(t).trim())
 const flag=String(fields.skill||fields.type||'').toLowerCase()
 if(['true','skill','技能'].includes(flag)||tags.some(t=>/^(技能|skills?)$/i.test(t))||/^(技能|skill)\s*[:：\-]/i.test(name))return '技能'
 if(['spec','规范','规范文档','norm','rule'].includes(flag)||NORM_DOC.test(name)||tags.some(t=>/规范|制度|标准|准则/.test(t)))return '规范文档'
 return '说明文档'
}
function vectorText(doc){
 const r=doc.ref||{}
 if(doc.kind==='table'){
  const e=r
  const title=[e.name,e.chineseName,e.comment].filter(Boolean).join(' ')
  const rest=(e.fields||[]).flatMap(f=>[f.name,f.chineseName,f.comment,f.type,...(f.enums||[]).map(v=>v.label),f.bookName||'']).filter(Boolean).join(' ')
  return title+' '+title+' '+title+' '+rest
 }
 if(doc.kind==='doc'){
  const meta=doc.meta
  const title=[r.name,...(r.tags||[]),meta.fields.name,meta.fields.description,meta.fields.keywords].filter(Boolean).join(' ')
  return title+' '+title+' '+title+' '+meta.body.slice(0,12000)
 }
 const text=String(r.body||r.raw||'').slice(0,8000)
 const title=[r.name,...(r.tags||[])].filter(Boolean).join(' ')
 return title+' '+title+' '+title+' '+text
}
function fieldLine(f,values,enumNote){
 return [f.name,f.type,f.pk?'主键':'',f.partition?'分区':'',f.chineseName,f.comment!==f.chineseName&&f.comment,
  f.codeTable?'关联码表 '+f.codeTable.table+' 编码列 '+f.codeTable.code+' 含义列 '+f.codeTable.label:'',
  values.length?'枚举 '+JSON.stringify(values)+(enumNote||''):''].filter(Boolean).join(' ')
}
export function tableReference(e,complete=false){
 const fields=complete?e.fields:e.fields.slice(0,FIELD_LIMIT)
 const lines=fields.map(f=>fieldLine(f,(f.enums||[]).slice(0,40)))
 const detail=['物理表 '+e.name,e.chineseName,e.chineseName!==e.comment&&e.comment,'字段定义',...lines].filter(Boolean).join('\n')
 return {type:'表结构',name:e.name,text:complete?detail:detail.slice(0,TEXT_LIMIT),preview:e.fields.length?e.fields.length+' 个字段':'未归档字段',reasons:[]}
}
// 用户手动指定为重点关注的数据表：按需生成完整参考，不预建全部字典缓存。
export function manualReference(e){
 const ref=tableReference(e,true)
 ref.preview=[e.chineseName||e.comment,ref.preview].filter(Boolean).join(' · ')
 ref.manual=true
 return ref
}

// ---------- 反馈（纯函数，规模修剪与计数封顶防污染） ----------
const FEEDBACK_COUNT_CAP=20,FEEDBACK_TABLE_LIMIT=500,FEEDBACK_TERM_PAIR_LIMIT=2000
export function emptyFeedback(){return {version:1,tables:{},terms:{}}}
function sanitizeFeedback(feedback){
 const out=emptyFeedback()
 if(!feedback||typeof feedback!=='object')return out
 const clamp=v=>Number.isFinite(v)?Math.max(0,Math.min(FEEDBACK_COUNT_CAP,Math.floor(v))):0
 for(const [key,entry] of Object.entries(feedback.tables||{})){
  if(!key||key.length>200||!entry||typeof entry!=='object')continue
  out.tables[key.toLowerCase()]={added:clamp(entry.added),removed:clamp(entry.removed),kept:clamp(entry.kept),
   last:Number.isFinite(entry.last)?Math.max(0,entry.last):0}
 }
 for(const [term,assoc] of Object.entries(feedback.terms||{})){
  if(!term||term.length>64||!assoc||typeof assoc!=='object')continue
  const clean={}
  for(const [key,count] of Object.entries(assoc)){
   const n=clamp(count)
   if(key&&key.length<=200&&n>0)clean[key.toLowerCase()]=n
  }
  if(Object.keys(clean).length)out.terms[term]=clean
 }
 return out
}
function feedbackTerms(query){
 const base=tokenize(query),terms=[]
 for(const {hit} of groupWordsIn(query,base))if(!terms.includes(hit))terms.push(hit)
 for(const term of base.keys()){
  if(/^[a-z]/.test(term)&&!stopWords.has(term)&&!terms.includes(term))terms.push(term)
 }
 if(!terms.length){
  for(const term of base.keys())if(term.length===2&&!stopBigrams.has(term))terms.push(term)
 }
 return terms.slice(0,20)
}
export function recordFeedback(feedback,event={}){
 const out=sanitizeFeedback(feedback)
 const time=Number.isFinite(event.time)?event.time:Date.now()
 const keys=list=>[...new Set((list||[]).filter(k=>typeof k==='string'&&k.trim()).map(k=>k.trim().toLowerCase().slice(0,200)))]
 const added=keys(event.added),removed=keys(event.removed),kept=keys(event.kept)
 const terms=feedbackTerms(String(event.query||''))
 const bump=(key,field)=>{
  const entry=out.tables[key]||(out.tables[key]={added:0,removed:0,kept:0,last:0})
  entry[field]=Math.min(FEEDBACK_COUNT_CAP,entry[field]+1)
  entry.last=Math.max(entry.last,time)
 }
 for(const key of added)bump(key,'added')
 for(const key of kept)bump(key,'kept')
 for(const key of removed)bump(key,'removed')
 for(const term of terms){
  for(const key of [...added,...kept]){
   const assoc=out.terms[term]||(out.terms[term]={})
   assoc[key]=Math.min(FEEDBACK_COUNT_CAP,(assoc[key]||0)+1)
  }
  for(const key of removed){
   const assoc=out.terms[term]
   if(assoc&&assoc[key]){assoc[key]--;if(assoc[key]<=0)delete assoc[key];if(!Object.keys(assoc).length)delete out.terms[term]}
  }
 }
 // 修剪：表按最近使用保留，term 关联按计数保留。
 const tableKeys=Object.keys(out.tables)
 if(tableKeys.length>FEEDBACK_TABLE_LIMIT){
  tableKeys.sort((a,b)=>out.tables[a].last-out.tables[b].last
   ||(out.tables[a].added+out.tables[a].kept-out.tables[a].removed)-(out.tables[b].added+out.tables[b].kept-out.tables[b].removed))
  for(const key of tableKeys.slice(0,tableKeys.length-FEEDBACK_TABLE_LIMIT))delete out.tables[key]
 }
 let pairs=[]
 for(const [term,assoc] of Object.entries(out.terms))for(const [key,count] of Object.entries(assoc))pairs.push([term,key,count])
 if(pairs.length>FEEDBACK_TERM_PAIR_LIMIT){
  pairs.sort((a,b)=>a[2]-b[2]||b[0].length-a[0].length)
  for(const [term,key] of pairs.slice(0,pairs.length-FEEDBACK_TERM_PAIR_LIMIT)){
   delete out.terms[term][key]
   if(!Object.keys(out.terms[term]).length)delete out.terms[term]
  }
 }
 return out
}

// ---------- BM25 倒排索引（按 map 对象 WeakMap 缓存，签名失效） ----------
const indexCache=new WeakMap()
export function isDataset(row){
 const parsed=datasetForRow(row)
 if(!parsed?.sql)return false
 // DDL exports often finish with a SELECT of a maintenance function.
 return !!parsed.sources.length||!(row.ddl||row.analysis?.defs?.length)
}
const cacheStats={builds:0,hits:0}
export function retrievalCacheStats(){return {...cacheStats}}
// 缓存索引所依赖的原始值，直接比较字符串引用 / 值，不逐字符哈希正文。
// 行、表引用也需比较，避免同 ID 的团队版本替换后继续使用旧对象。
function indexInputs(map,rows,previous){
 const values=previous||[]
 let pos=0
 const check=previous?v=>values[pos++]===v:v=>{values.push(v);return true}
 if(!check(map.size))return null
 for(const [key,e] of map){
  if(!check(key)||!check(e)||!check(e.dropped))return null
  if(e.dropped)continue
  if(!check(e.name)||!check(e.chineseName)||!check(e.comment)||!check(e.fields.length))return null
  for(const f of e.fields){
   if(!check(f.name)||!check(f.chineseName)||!check(f.comment)||!check(f.type)||
      !check(f.bookName)||!check(f.codeTable?.table)||!check(f.enums?.length||0))return null
   if(f.enums)for(const v of f.enums)if(!check(v.value)||!check(v.label))return null
  }
  if(!check(e.docs?.size??e.docs?.length??0))return null
  let count=0
  if(e.docs)for(const row of e.docs){
   if(count++>=50)break
   if(!check(row.name))return null
  }
 }
 for(const r of rows){
  if(r.kind!=='MD'&&r.kind!=='SQL')continue
  if(r.kind==='SQL'&&!isDataset(r))continue
  if(!check(r)||!check(r.kind)||!check(r.id)||!check(r.name)||!check(r.raw)||
     !check(r.body)||!check(r.tags?.length||0))return null
  if(r.tags)for(const tag of r.tags)if(!check(tag))return null
  if(r.kind==='SQL'){
   if(!check(r.analysis?.queries?.length||0))return null
   if(r.analysis?.queries)for(const name of r.analysis.queries)if(!check(name))return null
  }
 }
 return previous&&pos!==values.length?null:values
}
function buildIndex(map,rows){
 const postings=new Map(),fieldNameIndex=new Map(),tableByKey=new Map()
 const datasets=new Map()
 const tableDocs=[],historyDocs=[],docDocs=[]
 const shortTokens=new Map()
 function newDoc(kind,key,ref){
  return {kind,key,ref,terms:new Map(),len:0}
 }
 function addText(doc,text,weight,fieldIdx=-1){
  if(!text)return
  let tokens=shortTokens.get(text)
  if(!tokens){
   tokens=tokenize(text)
   if(text.length<=64)shortTokens.set(text,tokens)
  }
  for(const [term,factor] of tokens){
   let info=doc.terms.get(term)
   if(!info){info={doc,tf:0,fields:null};doc.terms.set(term,info)}
   const w=weight*factor
   info.tf=Math.min(30,info.tf+w)
   // 同一字段所有文本连续入索引。按 [字段序号, 权重, ...] 顺序存储即可。
   if(fieldIdx>=0){
    const fields=info.fields??=[]
    if(fields.length&&fields[fields.length-2]===fieldIdx)fields[fields.length-1]+=w
    else fields.push(fieldIdx,w)
   }
  }
 }
 for(const [key,e] of map){
  if(e.dropped)continue
  const doc=newDoc('table',key,e)
  addText(doc,e.name,7)
  if(e.chineseName)addText(doc,e.chineseName,7)
  if(e.comment&&e.comment!==e.chineseName)addText(doc,e.comment,6)
  let docCount=0
  for(const row of e.docs||[]){if(++docCount>50)break;addText(doc,row.name,1)}
  e.fields.forEach((f,i)=>{
   addText(doc,f.name,4,i)
   const label=f.chineseName||f.comment
   if(label)addText(doc,label,4.5,i)
   if(f.comment&&f.comment!==label)addText(doc,f.comment,3,i)
   if(f.type)addText(doc,f.type,0.3,i)
   for(const v of f.enums||[]){
    addText(doc,v.label,3.5,i)
    if(v.value)addText(doc,String(v.value),1.5,i)
   }
   if(f.codeTable)addText(doc,f.codeTable.table,1.5,i)
   if(f.bookName)addText(doc,f.bookName,2,i)
   const nameKey=f.name.toLowerCase()
   if(!fieldNameIndex.has(nameKey))fieldNameIndex.set(nameKey,[])
   fieldNameIndex.get(nameKey).push({doc,idx:i})
  })
  tableDocs.push(doc);tableByKey.set(key,doc)
 }
 for(const r of rows||[]){
  if(!isDataset(r))continue
  const doc=newDoc('history',r.id||r.name,r)
  doc.profile=datasetProfile(r,datasetForRow(r),map)
  datasets.set(doc.key,doc)
  addText(doc,r.name,7)
  for(const tag of r.tags||[])addText(doc,tag,4)
  for(const out of doc.profile.evidence.outputs)addText(doc,out.name,5)
  for(const field of doc.profile.fields)addText(doc,field,3)
  for(const name of r.analysis?.queries||[])addText(doc,name,4)
  addText(doc,(r.raw||'').slice(0,30000),0.7)
  historyDocs.push(doc)
 }
 for(const r of rows||[]){
  if(r.kind!=='MD')continue
  const doc=newDoc('doc','doc:'+(r.id||r.name),r)
  const meta=parseDocMeta(r)
  doc.meta=meta
  doc.docKind=classifyDoc(r,meta.fields)
  addText(doc,r.name,7)
  for(const tag of r.tags||[])addText(doc,tag,3)
  for(const key of ['name','description','keywords','when','title']){
   const val=meta.fields[key]
   if(val)addText(doc,val,4)
  }
  addText(doc,meta.body.slice(0,30000),0.7)
  docDocs.push(doc)
 }
 shortTokens.clear()
 const lengths={table:0,history:0,doc:0}
 const groups={table:tableDocs,history:historyDocs,doc:docDocs}
 const vectorDocs=[...tableDocs,...historyDocs,...docDocs]
 for(const doc of vectorDocs){
  for(const [term,info] of doc.terms){
   doc.len+=info.tf
   let posting=postings.get(term)
   if(!posting){posting={table:0,history:0,doc:0,list:[]};postings.set(term,posting)}
   posting[doc.kind]++
   posting.list.push(info)
  }
  doc.terms=null
  doc.len=doc.len||1
  lengths[doc.kind]+=doc.len
 }
 // IDF 和 BM25 的长度归一化只依赖索引，查询时只需乘以查询词权重。
 const K1=1.2,B=0.75
 for(const [kind,docs] of Object.entries(groups)){
  if(!docs.length)continue
  const avg=lengths[kind]/docs.length
  for(const doc of docs)doc.norm=K1*(1-B+B*doc.len/avg)
 }
 for(const posting of postings.values()){
  for(const kind of ['table','history','doc']){
   const n=groups[kind].length,df=posting[kind]
   if(df)posting[kind]=Math.log(1+(n-df+0.5)/(df+0.5))
  }
  for(const info of posting.list)info.tf=info.tf*(K1+1)/(info.tf+info.doc.norm)
 }
 const vectorIndex=buildVectorIndex(vectorDocs.map(vectorText))
 return {postings,fieldNameIndex,tableByKey,datasets,docDocs,vectorDocs,vectorIndex,labels:new Map()}
}
function getIndex(map,rows){
 const cached=indexCache.get(map)
 if(cached&&indexInputs(map,rows,cached.sig)){cacheStats.hits++;return cached.index}
 const sig=indexInputs(map,rows)
 const index=buildIndex(map,rows)
 indexCache.set(map,{sig,index})
 cacheStats.builds++
 return index
}

const normalized=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
function exactMatcher(labels,queryNorm){
 // 词片随索引复用。查询命中只在本次检索中缓存，避免保留用户输入。
 const hits=new Map(),enumHits=new Map()
 return (label,min=2)=>{
  if(!label)return ''
  const memo=min===1?enumHits:hits
  const known=memo.get(label)
  if(known!==undefined)return known
  let parts=labels.get(label)
  if(!parts){
   parts=[{text:label,norm:normalized(label)}]
   for(const text of label.split(/[（(]/)[0].split(/[_，,、；;：:\s/]+/)){
    if(text&&text!==label)parts.push({text,norm:normalized(text)})
   }
   labels.set(label,parts)
  }
  let hit=''
  for(const {text,norm} of parts){
   if(text.length>hit.length&&norm.length>=min&&queryNorm.includes(norm))hit=text
  }
  memo.set(label,hit)
  return hit
 }
}
const isJoinKey=f=>/(_id|_code|_key)$/i.test(f.name)||/(org|dept|date|time)/i.test(f.name)
 ||/(^|_)dt$/i.test(f.name)||/单位|部门|日期/.test(f.comment||'')
const isOds=name=>/(^|\.)ods[_.]/i.test(name)||/_ods(_|$)/i.test(name)||/(^|\.)raw[_.]/i.test(name)

// Excerpt only ordinary explanatory documents. Skills and business
// specifications retain their original ordered instructions.
function matchingSections(body,words){
 if(body.length<900||!words.length)return ''
 const sections=[]
 let fence='',lines=[]
 for(const line of body.slice(0,30000).split('\n')){
  const marker=/^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
  if(marker){
   if(!fence)fence=marker
   else if(marker.startsWith(fence)&&line.trim()===marker)fence=''
  }
  if(!fence&&/^#{1,6}\s/.test(line)&&lines.length){
   sections.push(lines.join('\n').trim());lines=[]
  }
  lines.push(line)
 }
 if(!fence&&body.length<=30000)sections.push(lines.join('\n').trim())
 let picked=[],length=0
 for(const text of sections){
  const low=text.toLowerCase()
  if(!words.some(w=>low.includes(w)))continue
  if(length+text.length+2>DOC_TEXT_LIMIT)continue
  picked.push(text)
  length+=text.length+2
 }
 if(!picked.length||length>=body.length)return ''
 return picked.join('\n\n')
}

// The studio owns one immutable catalog snapshot between refreshes. Defer
// indexing until there is a query, then reuse it without walking every field.
export function snapshotRetriever(map,rows){
 let index
 return (q,ruleFields=[],feedback=null,options)=>rank(q,map,()=>index??=buildIndex(map,rows),ruleFields,feedback,options)
}
// Other callers may mutate dictionaries or rows in place.
export function retrieve(q,map,rows,ruleFields=[],feedback=null,options){
 return rank(q,map,()=>getIndex(map,rows||[]),ruleFields,feedback,options)
}
// 资料库允许手工改写血缘。analysis.queries 用于召回；statements 保留
// 原 SQL 每条语句的读写表，用于排除。仅为入选的历史片段缓存，沿用索引失效规则。
function physicalTables(doc){
 if(!doc.physicalTables){
  const statements=doc.ref.analysis?.statements
  const names=statements?.length?statements.flatMap(s=>[...(s.reads||[]),...(s.writes||[])]):
   sqlTables(doc.ref.raw||'').map(r=>r.name)
  doc.physicalTables=[...new Set(names.map(name=>name.toLowerCase()))]
 }
 return [...doc.physicalTables]
}
// A small budget must preserve both sides of a requested comparison.
// Keep expressions intact: an arbitrary slice can silently change a query.
function datasetSummary({sql,outputs,grouping,sources,sections},keys,terms,large){
 const important=outputs.filter(o=>{
  const name=normalized(o.name)
  return terms.some(t=>name.includes(t.term))||/\b(?:sum|count|avg|min|max)\s*\(/i.test(o.expression)
 })
 const ranked=[...new Set([...keys,...important,...outputs])]
 const parts=['结构摘要（非完整 SQL）']
 if(sections.from?.length<=(large?2400:150)&&!/^with\b/i.test(sql))parts.push(sections.from)
 else if(sources.length)parts.push('来源 '+sources.slice(0,8).join(', '))
 const mappings=[]
 for(const {name,expression} of ranked){
  const field=expression&&expression!==name?expression+' AS '+name:name
  if(field.length>(large?500:120))continue
  mappings.push(field)
  if(mappings.length>=(large?20:6)||mappings.join(', ').length>(large?1500:160))break
 }
 const outline=[parts[0],sources.length?'来源 '+sources.slice(0,3).join(', '):'',
  mappings.length?'输出 '+mappings.slice(0,2).join(', '):''].filter(Boolean).join('\n')
 if(mappings.length)parts.push('输出 '+mappings.join(', '))
 for(const clause of [sections.where,grouping,sections.having])if(clause&&clause.length<=(large?900:180))parts.push(clause)
 return {outline,summary:parts.join('\n')}
}
function rank(q,map,resolveIndex,ruleFields,feedback,{pinnedDatasets,request,prior=[]}={}){
 q=String(q||'')
 const ruleSet=new Set((ruleFields||[]).map(f=>String(f).toLowerCase()))
 if(!q.trim()&&!ruleSet.size&&!pinnedDatasets?.size)return []
 const index=resolveIndex()
 const terms=queryTerms(q)
 const queryNorm=normalized(q),queryLow=q.toLowerCase()
 const exactPart=exactMatcher(index.labels,queryNorm)
 const fb=sanitizeFeedback(feedback)
 const candidates=new Map()
 const candidate=doc=>{
  let c=candidates.get(doc)
  if(!c){c={doc,score:0,fieldScores:new Map(),synonyms:null,exact:false,
   titleHit:'',fieldHits:null,enumHits:null,ruleHits:null,
   lineageFrom:'',historyBoost:false,feedbackBoost:0};candidates.set(doc,c)}
  return c
 }
 // BM25：只走倒排表。
 for(const {term,weight,via,synonym} of terms){
  const posting=index.postings.get(term)
  if(!posting)continue
  const viaKey=via&&via+'→'+synonym,reason=via&&{via,synonym}
  for(const {doc,tf,fields} of posting.list){
   const factor=weight*posting[doc.kind]
   const c=candidate(doc)
   c.score+=factor*tf
   if(doc.kind==='doc'){if(!c.docHits)c.docHits=new Map();c.docHits.set(term,Math.max(c.docHits.get(term)||0,weight))}
   if(via&&doc.kind==='table')(c.synonyms??=new Map()).set(viaKey,reason)
   if(fields)(c.concepts??=new Set()).add(via||term)
   if(fields)for(let i=0;i<fields.length;i+=2){
    const idx=fields[i]
    c.fieldScores.set(idx,(c.fieldScores.get(idx)||0)+factor*Math.min(fields[i+1],6)/4)
   }
  }
 }
 // 口径字段：经字段名索引直接定位，不依赖查询词命中。
 for(const name of ruleSet){
  for(const {doc,idx} of index.fieldNameIndex.get(name)||[]){
   const c=candidate(doc)
   c.ruleHits??=new Set()
   if(!c.ruleHits.has(idx)){c.ruleHits.add(idx);c.score+=55;c.fieldScores.set(idx,(c.fieldScores.get(idx)||0)+55)}
  }
 }
 // 反馈 term 关联可召回词法未命中的表（用户此前为同类需求手动选过）。
 const fbLookup=Object.keys(fb.terms).length?new Set([...feedbackTerms(q),...terms.filter(t=>!t.via).map(t=>t.term)]):[]
 const termBoosts=new Map()
 for(const term of fbLookup){
  for(const [key,count] of Object.entries(fb.terms[term]||{})){
   const doc=index.tableByKey.get(key)
   if(doc&&count>0){
    candidate(doc)
    termBoosts.set(doc,(termBoosts.get(doc)||0)+Math.min(count,5)*4)
   }
  }
 }
 // 本地向量召回：对词法候选与额外文档计算余弦相似度，超阈值加权并补充候选。
 for(const c of candidates.values())c.baseScore=c.score
 const sims=vectorScores(index.vectorIndex,q)
 for(let i=0;i<(index.vectorDocs||[]).length;i++){
  const doc=index.vectorDocs[i],sim=sims[i]||0
  if(!(sim>0))continue
  if(doc.kind==='table'&&!doc.ref.fields.length)continue
  if(doc.kind==='history'&&!(doc.ref.analysis?.queries?.length))continue
  if(sim<VECTOR_MIN_SIM&&!candidates.has(doc))continue
  const c=candidate(doc)
  c.vectorSim=Math.max(c.vectorSim||0,sim)
  if(sim>=VECTOR_MIN_SIM)c.score+=sim*VECTOR_WEIGHT
 }
 // 规范文档与技能：默认纳入参考（不依赖需求关键词）；说明文档需被关键词或向量命中。
 for(const doc of index.docDocs||[]){
  const kind=doc.docKind
  if(kind==='说明文档')continue
  const c=candidate(doc)
  c.score+=kind==='技能'?2.4:1.6
 }
 // 精确命中强加权：只检查候选表标题与已命中的字段/枚举，不全量扫描。
 for(const c of candidates.values()){
  const doc=c.doc
  if(doc.kind==='history'||doc.kind==='doc'){
   const hit=exactPart(doc.ref.name)
   if(hit){c.score+=(doc.kind==='doc'?55:50)+hit.length*3;c.exact=true;c.titleHit=hit}
   if(doc.kind==='doc'){
    for(const tag of doc.ref.tags||[]){
     const th=exactPart(tag)
     if(th){c.titleHit=c.titleHit||th;c.score+=28+th.length*2;c.exact=true}
    }
    for(const val of Object.values(doc.meta.fields)){
     const mh=exactPart(val)
     if(mh){c.titleHit=c.titleHit||mh;c.score+=22+mh.length*2;c.exact=true;break}
    }
   }
   continue
  }
  const e=doc.ref
  const title=exactPart(e.chineseName||e.comment)||exactPart(e.name)
  if(title){c.titleHit=title;c.exact=true;c.score+=70+title.length*4}
  if(e.name.length>=3&&queryLow.includes(e.name.toLowerCase())){c.exact=true;c.score+=90}
  let fieldBoost=0,enumBoost=0
  for(const idx of c.fieldScores.keys()){
   const f=e.fields[idx]
   if(!f)continue
   if(fieldBoost<90){
    const label=exactPart(f.chineseName||f.comment)||exactPart(f.name)
    if(label){(c.fieldHits??=new Map()).set(idx,label);fieldBoost+=25+label.length*3;c.exact=true}
   }
   if(enumBoost<60&&f.enums?.length){
    const enums=f.enums.filter(v=>exactPart(v.label,1))
    if(enums.length){(c.enumHits??=new Map()).set(idx,enums);enumBoost+=30;c.exact=true}
   }
   if(fieldBoost>=90&&enumBoost>=60)break
  }
  c.score+=Math.min(fieldBoost,90)+Math.min(enumBoost,60)
  if(c.score>0)c.score+=Math.min(e.docs?.size||0,5)*1.5
  if(isOds(e.name)&&!c.exact)c.score*=0.85
  // 反馈加权（封顶）：手动添加/生成保留为正，取消为负，term 关联额外加权。
  const entry=fb.tables[c.doc.key]
  let boost=0
  if(entry)boost+=Math.min(entry.added,5)*6+Math.min(entry.kept,5)*3-Math.min(entry.removed,5)*8
  boost+=Math.min(termBoosts.get(doc)||0,30)
  c.feedbackBoost=Math.max(-45,Math.min(60,boost))
  c.score+=c.feedbackBoost
 }
 // 两次只需前 3 / 10 张表，保持同分候选的原始顺序，无需全量排序。
 const compareTable=(a,b)=>b.score-a.score||(b.doc.ref.docs?.size||0)-(a.doc.ref.docs?.size||0)||a.doc.ref.name.localeCompare(b.doc.ref.name)
 const tableCandidates=limit=>{
  const best=[]
  for(const c of candidates.values()){
   if(c.doc.kind!=='table'||!c.doc.ref.fields.length||!(c.score>0))continue
   let pos=best.length
   while(pos>0&&compareTable(c,best[pos-1])<0)pos--
   if(pos===limit)continue
   best.splice(pos,0,c)
   if(best.length>limit)best.pop()
  }
  return best
 }
 for(const id of pinnedDatasets||[]){
  const doc=index.datasets.get(id)
  if(doc)candidate(doc)
 }
 const historyCandidates=[...candidates.values()]
  .filter(c=>c.doc.kind==='history')
  .sort((a,b)=>b.score-a.score)
 let primary=prioritizeDatasets(historyCandidates,request??q,pinnedDatasets,terms)
 for(const previous of prior){
  if(primary.length)break
  primary=prioritizeDatasets(historyCandidates,previous,pinnedDatasets,terms)
 }
 const preferred=new Set(primary)
 // 历史 SQL 命中可带动其引用表（标题语义往往比表注释更贴近需求说法）。
 for(const h of new Set([...primary,...historyCandidates.slice(0,MAX_HISTORY)])){
  for(const name of h.doc.ref.analysis?.queries||[]){
   const doc=index.tableByKey.get(name.toLowerCase())
   if(!doc||!doc.ref.fields.length)continue
   const c=candidate(doc),target=preferred.has(h)?Math.max(60,h.score):h.score*0.35
   if(c.score<target){c.score=target;c.historyBoost=true}
  }
 }
 // 血缘一跳扩展（降权）：核心表上下游以核心分 22% 进入候选。
 for(const core of tableCandidates(3)){
  const e=core.doc.ref
  for(const neighbor of [...e.up.keys(),...e.down.keys()]){
   const doc=index.tableByKey.get(neighbor.name.toLowerCase())
   if(!doc||!doc.ref.fields.length)continue
   const c=candidate(doc),target=core.score*0.22
   if(c.score<target){c.score=target;c.lineageFrom=e.name}
  }
 }
 const chosen=tableCandidates(MAX_TABLES)
 // MD 文档：技能 > 规范文档 > 说明文档；技能/规范文档默认带，说明文档需命中关键词。
 const docRank=kind=>kind==='技能'?14:kind==='规范文档'?8:0
 const docCandidates=[...candidates.values()].filter(c=>c.doc.kind==='doc')
  .map(c=>({c,kind:c.doc.docKind}))
  .filter(({c,kind})=>kind!=='说明文档'||c.exact||(c.vectorSim||0)>=0.28||(c.baseScore||0)>=0.25)
  .sort((a,b)=>(docRank(b.kind)+b.c.score)-(docRank(a.kind)+a.c.score)||(b.c.doc.ref.time||0)-(a.c.doc.ref.time||0))
  .map(x=>x.c)
 const docItems=[]
 for(const c of docCandidates.slice(0,MAX_DOCS)){
  const r=c.doc.ref,body=String(r.body||r.raw||'').trim(),kind=c.doc.docKind
  const text=body.length>DOC_TEXT_LIMIT?body.slice(0,DOC_TEXT_LIMIT)+'\n\n（文档较长，已截断；全文共 '+body.length+' 字符，可在资料库查看全文）':body
  const words=[...(c.docHits||new Map()).entries()].filter(([t])=>t.length>=2).sort((a,b)=>b[1]-a[1]).map(([t])=>t).slice(0,4)
  const reasons=[]
  if(c.titleHit)reasons.push('命中 '+c.titleHit)
  if(words.length)reasons.push('关键词 '+words.join('、'))
  if((c.vectorSim||0)>=VECTOR_REASON_SIM)reasons.push('向量相似 '+c.vectorSim.toFixed(2))
  if(!reasons.length)reasons.push('默认参考')
  const excerpt=kind==='说明文档'?matchingSections(body,words):''
  docItems.push({type:kind,name:r.name,text,excerpt,preview:reasons.join(' · '),reasons,score:Math.round(c.score*10)/10,doc:true,sourceId:r.id,background:!c.exact})
 }
 const items=[...docItems]
 for(const c of chosen){
  const e=c.doc.ref
  const fieldHits=c.fieldHits||new Map(),enumHits=c.enumHits||new Map()
  const lineageOnly=!!c.lineageFrom&&!c.fieldScores.size&&!c.exact
  const mapping=[]
  if(c.titleHit&&c.titleHit!==e.name)mapping.push(c.titleHit+' → '+e.name)
  const relevant=[...c.fieldScores.entries()].filter(([,s])=>s>0).sort((a,b)=>b[1]-a[1])
  for(const [idx,label] of fieldHits)if(label!==e.fields[idx].name)mapping.push(label+' → '+e.fields[idx].name)
  for(const [idx,enums] of enumHits)for(const v of enums)mapping.push(v.label+' → '+e.fields[idx].name+' = '+JSON.stringify(v.value))
  // 字段裁剪：小表全发；大表只发相关字段 + 主键/分区/疑似 JOIN 键/口径字段。
  let sendIdx
  if(e.fields.length<=SMALL_TABLE_FIELDS){
   sendIdx=e.fields.map((_,i)=>i)
  }else{
   const cap=lineageOnly?LINEAGE_FIELD_CAP:CORE_FIELD_CAP
   const picked=new Set()
   const take=i=>{if(picked.size<cap)picked.add(i)}
   for(const [idx] of relevant)take(idx)
   e.fields.forEach((f,i)=>{if(f.pk||f.partition||ruleSet.has(f.name.toLowerCase()))take(i)})
   e.fields.forEach((f,i)=>{if(isJoinKey(f))take(i)})
   if(!relevant.length)for(let i=0;i<e.fields.length&&picked.size<cap;i++)picked.add(i)
   sendIdx=[...picked].sort((a,b)=>a-b)
  }
  const lines=sendIdx.map(idx=>{
   const f=e.fields[idx],matched=enumHits.get(idx)||[]
   const values=[...matched,...(f.enums||[]).filter(v=>!matched.includes(v))].slice(0,ENUM_VALUE_CAP)
   const note=(f.enums||[]).length>values.length?'（枚举共 '+(f.enums||[]).length+' 个，已截断）':''
   return fieldLine(f,values,note)
  })
  const pruned=sendIdx.length<e.fields.length
  const detail=['物理表 '+e.name,e.comment,
   mapping.length?'中文匹配（本表）\n'+[...new Set(mapping)].join('\n'):'',
   pruned?'字段定义（已裁剪 '+sendIdx.length+'/'+e.fields.length+'，相关字段与键字段优先，其余字段未发送）':'字段定义',
   ...lines].filter(Boolean).join('\n')
  // 命中理由
  const reasons=[]
  const labels=[e.chineseName,e.comment,...e.fields.map(f=>f.chineseName||f.comment)].filter(Boolean)
  for(const {via,synonym} of c.synonyms?.values()||[]){
   if(labels.some(label=>label.includes(synonym))&&reasons.length<3)reasons.push('命中 '+synonym+'←'+via)
  }
  if(c.titleHit&&!reasons.length)reasons.push('命中 '+c.titleHit)
  for(const [idx] of relevant.slice(0,3)){
   const f=e.fields[idx],label=f.chineseName||f.comment||f.name
   reasons.push('字段 '+String(label).slice(0,16))
  }
  for(const enums of enumHits.values())for(const v of enums.slice(0,2))reasons.push('枚举 '+v.label)
  for(const idx of c.ruleHits||[])reasons.push('口径字段 '+e.fields[idx].name)
  if(c.historyBoost)reasons.push('历史 SQL 关联')
  if(c.feedbackBoost>=6)reasons.push('曾手动选用')
  if((c.vectorSim||0)>=VECTOR_REASON_SIM)reasons.push('向量相似 '+c.vectorSim.toFixed(2))
  if(c.lineageFrom)reasons.push('血缘关联')
  const uniqueReasons=[...new Set(reasons)].slice(0,6)
  items.push({type:'表结构',name:e.name,text:detail.slice(0,TEXT_LIMIT),
   preview:uniqueReasons.join(' · ')||[...new Set(mapping)].slice(0,8).join('　'),
   reasons:uniqueReasons,score:Math.round(c.score*10)/10,
   evidence:{ranked:relevant.map(([idx])=>idx),exact:[...fieldHits.keys()],enumMatches:[...enumHits.entries()],
    title:!!c.titleHit,lineageOnly,historyBoost:!!c.historyBoost,rule:!!c.ruleHits?.size,base:c.baseScore||0,
    concepts:[...c.concepts||[]],synonyms:[...c.synonyms?.values()||[]].map(x=>x.synonym)}})
 }
 const edges=new Set()
 for(const c of chosen){
  const e=c.doc.ref
  for(const x of e.up.keys())edges.add(x.name+' → '+e.name)
  for(const x of e.down.keys())edges.add(e.name+' → '+x.name)
 }
 if(edges.size)items.push({type:'表血缘',name:Math.min(edges.size,20)+' 条关系',
  text:[...edges].slice(0,20).join('\n'),preview:'血缘关联',reasons:['血缘关联']})
 // Select each requested business source first. Table affinity is only a
 // tie-breaker for additional examples, never a prerequisite for a dataset.
 const chosenNames=new Set(chosen.map(c=>c.doc.key))
 for(const h of historyCandidates){
  if(h.doc.ref.analysis?.queries?.some(name=>chosenNames.has(name.toLowerCase())))h.score+=10
  h.score+=h.similarity||0
 }
 const extra=historyCandidates.filter(h=>!preferred.has(h)).sort((a,b)=>b.score-a.score)
 const remaining=Math.max(0,MAX_HISTORY-primary.filter(h=>!h.pinned).length)
 const datasets=[]
 for(const h of [...primary,...extra.slice(0,remaining)]){
  const {ref,profile,key}=h.doc
  const {sql,outputs,grouping,rawLength}=profile.evidence
  const joins=h.doc.joins??=(sql.length<=60000?joinEvidence(sql,map):[])
  const names=physicalTables(h.doc)
  const reasons=[h.reason||(h.titleHit?'命中 '+h.titleHit:'历史 SQL 关联')]
  if(h.keys.length)reasons.push('候选列 '+h.keys.map(o=>o.name).join('、'))
  if(h.operation)reasons.push(h.operation)
  if(outputs.length)reasons.push(outputs.length+' 个输出字段')
  if(grouping)reasons.push('有分组')
  if(profile.evidence.sections.where)reasons.push('有筛选')
  const main=preferred.has(h)
  const hint=h.key&&h.keys.length?'「'+h.key+'」候选输出（待核对） '+h.keys.map(o=>o.name).join('、')+'\n':''
  const limit=h.pinned?Infinity:main?TEXT_LIMIT:1800
  const {summary,outline}=datasetSummary(profile.evidence,h.keys,terms,sql.length>limit)
  const text=hint+(sql.length>limit?summary:sql)
  datasets.push({type:'历史 SQL',name:ref.name,sourceId:key,text,summary:hint+summary,outline:hint+outline,
   preview:reasons.join(' · '),reasons,score:Math.round(h.score*10)/10,
   tables:[...(ref.analysis?.queries||[])],titleHit:!!h.titleHit,physicalTables:names,
   reads:profile.evidence.sources,outputs,grouping,masked:sql.includes('?')||sql.includes('/*参数省略*/'),
   focus:!!h.pinned,datasetMatch:main,truncated:rawLength>1800||sql.length>limit,
   summarized:sql.length>limit,joins:joins.map(j=>({...j,pairs:j.pairs.map(p=>[...p])}))})
 }
 return [...datasets.slice(0,primary.length),...items,...datasets.slice(primary.length)]
}
