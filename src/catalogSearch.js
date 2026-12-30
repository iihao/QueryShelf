// The catalog is a snapshot. A refresh (including codebook edits) creates
// new entries. No concatenated copy of a shared codebook per field.
import {observedFields} from './observedFields.js'

const indexed=new WeakMap(),books=new WeakMap()
const fold=s=>String(s??'').normalize('NFKC').toLowerCase()
const compact=s=>s.replace(/[_\s-]+/g,'')
const parts=(...values)=>[...new Set(values.filter(Boolean).map(fold))]

function metadata(item){
 let data=indexed.get(item)
 if(!data){
  const name=fold(item.name)
  data={name,plain:compact(name),labels:parts(item.chineseName,item.comment),
   info:parts(item.type,item.bookName)}
  indexed.set(item,data)
 }
 return data
}

function codes(values){
 let text=books.get(values)
 if(!text){
  text=values.map(v=>fold(v.value)+'\n'+fold(v.label)).join('\n')
  books.set(values,text)
 }
 return text
}

// Keep the qualifier when pasting quoted SQL identifiers. Space-separated
// terms can still occur in different fields of a single table.
function keywords(query){
 const input=fold(query).trim().replace(/["\x60\[\]]/g,'')
  .replace(/([\p{L}\p{N}_$])\s*\.\s*(?=[\p{L}\p{N}_$])/gu,'$1.')
 return [...new Set(input.split(/\s+/).filter(Boolean))]
}

function score(meta,{word,plain},values){
 if(meta.name===word)return 100
 if(meta.labels.includes(word))return 96
 if(meta.name.startsWith(word))return 82
 if(meta.name.includes(word))return 74
 if(meta.labels.some(t=>t.includes(word)))return 70
 if(plain.length>=3&&meta.plain.includes(plain))return meta.plain===plain?90:64
 if(meta.info.some(t=>t.includes(word)))return 48
 if(values?.length&&codes(values).includes(word))return 44
 return 0
}

export function catalogSearch(query,map){
 const words=keywords(query)
 const token=word=>({word,plain:compact(word)})
 const terms=words.map(word=>{
  const dot=word.lastIndexOf('.')
  const qualifier=dot>0&&dot<word.length-1?word.slice(0,dot):''
  return {...token(word),qualifier,field:qualifier&&token(word.slice(dot+1))}
 })
 const fragments=[...new Set(terms.flatMap(t=>t.field?[t.word,t.field.word]:[t.word]))]
 const matches=value=>fragments.some(w=>value.includes(w))
 let fromSQL

 function match(entry,fieldsOnly=false){
  const observed=!entry.fields.length&&!entry.dropped&&!!map&&(words.length>0||fieldsOnly)
  const fields=observed?((fromSQL??=observedFields(map)).get(entry)||[]):entry.fields
  const hits=[]
  if(!words.length)return {fields,hits,rank:0,observed:!!fields.length&&observed}
  const table=metadata(entry),required=[],optional=[]
  let tableScore=0
  for(const term of terms){
   const {qualifier}=term
   if(qualifier&&(table.name===qualifier||table.name.endsWith('.'+qualifier))){
    required.push(term.field)
    continue
   }
   const value=fieldsOnly?0:score(table,term)
   if(!value)required.push(term)
   else{
    optional.push(term)
    tableScore=Math.max(tableScore,value===100?110:value===96?98:54)
   }
  }
  // A table and one of its columns can share a name. Do not hide the
  // matching column merely because all terms also matched the table.
  const needed=required.length?required:optional
  const missing=new Set(required),scores=[]
  let best=0
  for(let i=0;i<fields.length;i++){
   const field=fields[i],meta=metadata(field)
   let rank=0
   for(const term of needed){
    const value=score(meta,term,field.enums)
    if(value){missing.delete(term);rank+=value}
   }
   if(rank){
    scores[i]=rank
    hits.push(i)
    best=Math.max(best,rank)
   }
  }
  if(missing.size)return null
  hits.sort((a,b)=>scores[b]-scores[a])
  const rank=Math.max(tableScore,best-(observed?5:0))
  return {fields,hits,rank,observed:observed&&!!fields.length}
 }

 function mark(text,esc){
  const raw=String(text??'')
  if(!raw||!words.length)return esc(raw)
  const normalized=fold(raw),ranges=[]
  for(const term of fragments){
   let pos=normalized.indexOf(term)
   while(pos!==-1){
    ranges.push([pos,pos+term.length])
    pos=normalized.indexOf(term,pos+term.length)
   }
  }
  if(!ranges.length){
   const exact=fragments.some(w=>compact(w).length>=3&&compact(w)===compact(normalized))
   return exact?'<mark>'+esc(raw)+'</mark>':esc(raw)
  }
  if(raw.length!==normalized.length)return '<mark>'+esc(raw)+'</mark>'
  let html='',cursor=0
  ranges.sort((a,b)=>a[0]-b[0]||b[1]-a[1])
  for(const [start,end] of ranges){
   if(end<=cursor)continue
   html+=esc(raw.slice(cursor,start))+'<mark>'+esc(raw.slice(Math.max(cursor,start),end))+'</mark>'
   cursor=end
  }
  return html+esc(raw.slice(cursor))
 }

 function enumHit(f){
  if(!words.length||!f.enums?.length||!matches(codes(f.enums)))return
  let partial
  for(const v of f.enums){
   const value=fold(v.value),label=fold(v.label)
   if(fragments.includes(value)||fragments.includes(label))return v
   if(!partial&&(matches(value)||matches(label)))partial=v
  }
  return partial
 }
 function fieldHint(f){
  const hit=enumHit(f)
  const detail=hit?hit.value+' · '+hit.label:[f.bookName,f.type].find(v=>v&&matches(fold(v)))
  let label=f.comment||f.chineseName
  if(label?.length>54&&label!==f.name){
   const text=fold(label),term=fragments.find(w=>text.includes(w))
   const start=term?Math.max(0,text.indexOf(term)-8):0
   label=(start?'…':'')+label.slice(start,start+50)+(start+50<label.length?'…':'')
  }
  return [f.name,detail,label!==f.name&&label].filter(Boolean).join(' · ')
 }
 return {match,mark,fieldHint,enumHit}
}
