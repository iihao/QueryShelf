// 本地向量检索：字符 n-gram + 词项的 TF-IDF 特征哈希向量（纯本地计算，无模型文件、无网络）。
// 与 BM25 词法检索互补：余弦相似度对部分命中、语序变化和近义描述给出软召回，分数经阈值后加权融合。
export const VECTOR_DIM=256
function fnv(s,seed=0){
 let h=(2166136261^seed)>>>0
 for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}
 return h>>>0
}
function features(text){
 const counts=new Map()
 const add=f=>{
  if(f&&f.length>=2)counts.set(f,(counts.get(f)||0)+1)
 }
 const source=String(text||'')
 for(const m of source.matchAll(/[A-Za-z][A-Za-z0-9_]*|[\p{Script=Han}]+/gu)){
  const s=m[0]
  if(/^[A-Za-z]/.test(s)){
   const low=s.toLowerCase()
   add('w:'+low)
   for(const p of low.split(/_+/))if(p&&p!==low)add('w:'+p)
  }else{
   if(s.length<=8)add('h:'+s)
   for(let i=0;i<s.length;i++){
    if(i+1<s.length)add('c2:'+s.slice(i,i+2))
    if(i+2<s.length)add('c3:'+s.slice(i,i+3))
   }
  }
 }
 return counts
}
export function buildVectorIndex(texts){
 const list=(texts||[]).map(t=>features(t))
 const df=new Map()
 for(const m of list)for(const k of m.keys())df.set(k,(df.get(k)||0)+1)
 const n=list.length
 const idf=f=>Math.log(1+(n-(df.get(f)||0)+0.5)/((df.get(f)||0)+0.5))
 const docs=[]
 for(const m of list){
  const v=new Float32Array(VECTOR_DIM);let norm=0
  for(const [f,tf] of m){
   const h=fnv(f),sign=(fnv(f,0x9e3779b9)&1)?1:-1
   v[h%VECTOR_DIM]+=sign*(1+Math.log(tf))*idf(f)
  }
  for(let i=0;i<VECTOR_DIM;i++)norm+=v[i]*v[i]
  if(norm>0){const scale=1/Math.sqrt(norm);for(let i=0;i<VECTOR_DIM;i++)v[i]*=scale}
  docs.push(v)
 }
 return {dim:VECTOR_DIM,docs,vocab:new Set(df.keys()),idf,count:n}
}
export function vectorScores(index,query){
 if(!index||!index.docs?.length)return []
 const v=new Float32Array(index.dim)
 let norm=0
 for(const [f,tf] of features(query)){
  if(!index.vocab.has(f))continue
  const h=fnv(f),sign=(fnv(f,0x9e3779b9)&1)?1:-1
  v[h%index.dim]+=sign*(1+Math.log(tf))*index.idf(f)
 }
 // Visit non-zero coordinates in the original order to preserve scores.
 const nonzero=[]
 for(let i=0;i<index.dim;i++)if(v[i]){norm+=v[i]*v[i];nonzero.push(i)}
 if(norm<=0)return index.docs.map(()=>0)
 const scale=1/Math.sqrt(norm)
 return index.docs.map(doc=>{
  let dot=0
  for(let j=0;j<nonzero.length;j++){const i=nonzero[j];dot+=v[i]*doc[i]}
  const sim=dot*scale
  return sim>0?Math.min(1,sim):0
 })
}
