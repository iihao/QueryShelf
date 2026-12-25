function safeCell(value){
 return value.trim().replace(/\\/g,'\\\\').replace(/\|/g,'\\|').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\r?\n/g,'<br>')
}
function table(rows){
 const n=rows.reduce((a,r)=>Math.max(a,r.length),0)
 const lines=rows.map(r=>'| '+Array.from({length:n},(_,i)=>safeCell(r[i]||'')).join(' | ')+' |')
 lines.splice(1,0,'| '+Array(n).fill('---').join(' | ')+' |')
 return lines.join('\n')
}
function read(lines,start,sep){
 const fields=[]
 let s='',quoted=false
 for(let i=start;i<lines.length;i++){
  const line=lines[i]
  for(let k=0;k<line.length;k++){
   const c=line[k]
   if(quoted){
    if(c==='"'){
     if(line[k+1]==='"'){s+='"';k++}
     else if(k===line.length-1||line[k+1]===sep)quoted=false
     else s+=c
    }else s+=c
   }else if(c==='"'&&!s)quoted=true
   else if(c===sep){fields.push(s);s=''}
   else s+=c
  }
  if(!quoted){fields.push(s);return {fields,end:i+1}}
  s+='\n'
 }
 return null
}
export function markdownTables(text){
 if(!/[\t,]/.test(text))return text
 const lines=text.replace(/\r\n?/g,'\n').split('\n'),out=[]
 let i=0,fence='',changed=false
 while(i<lines.length){
  const line=lines[i],marker=line.match(/^ {0,3}(`{3,}|~{3,})/)
  if(marker||fence){
   if(!fence)fence=marker[1]
   else if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length)fence=''
   out.push(line);i++;continue
  }
  const sep=line.includes('\t')?'\t':','
  if(!line.includes(sep)||/^\s*\|.*\|\s*$/.test(line)||/^\t+[^\t]+$/.test(line)&&!lines[i+1]?.includes('\t')){
   out.push(line);i++;continue
  }
  const rows=[]
  let j=i
  while(j<lines.length&&lines[j].trim()&&!/^ {0,3}(`{3,}|~{3,})/.test(lines[j])){
   const entry=read(lines,j,sep)
   if(!entry||entry.fields.length<2)break
   if(rows.length&&sep===','&&entry.fields.length!==rows[0].length)break
   rows.push(entry.fields);j=entry.end
  }
  const valid=rows.length>=2&&(sep==='\t'?rows.some(r=>r[0].trim()):rows[0].every(x=>x.trim().length>0&&x.length<48&&!/[。！？；]/.test(x))&&!/^\s*[-*#>]/.test(line)&&!line.includes('|')&&!/[,][ ]/.test(line))
  if(!valid){out.push(line);i++;continue}
  if(out.length&&out.at(-1).trim())out.push('')
  out.push(table(rows))
  if(j<lines.length&&lines[j].trim())out.push('')
  changed=true;i=j
 }
 return changed?out.join('\n'):text
}
export function htmlTable(html){
 if(!html||!/<table[\s>]/i.test(html)||typeof document==='undefined')return ''
 const template=document.createElement('template')
 template.innerHTML=html
 const root=template.content
 root.querySelectorAll('script,style,meta,link,noscript,title').forEach(el=>el.remove())
 const grids=[...root.querySelectorAll('table')].filter(el=>!el.parentElement?.closest('table'))
 if(!grids.length)return ''
 const result=[]
 for(const el of grids){
  if(el.querySelector('table'))return ''
  const rows=[]
  for(const [i,tr] of Array.from(el.rows).entries()){
   const row=rows[i]??=[]
   let j=0
   for(const cell of tr.cells){
    while(row[j]!==undefined)j++
    const height=Math.min(cell.rowSpan||1,el.rows.length-i),width=cell.colSpan||1
    if(j+width>2048||height*width>10000)return ''
    cell.querySelectorAll('br').forEach(x=>x.replaceWith('\n'))
    for(let a=0;a<height;a++){
     const dest=rows[i+a]??=[]
     for(let b=0;b<width;b++)dest[j+b]=a||b?'':cell.textContent
    }
    j+=width
   }
  }
  if(!rows.length)return ''
  result.push(table(rows))
  el.remove()
 }
 if(root.textContent.trim())return ''
 return result.join('\n\n')
}
export function inputForPaste(text,html,kind){
 if(kind&&kind!=='MD')return {text,kind}
 const rich=htmlTable(html)
 if(rich&&!text.includes('\t'))return {text:text||rich,kind:'MD',converted:rich}
 if(/^\s*<table[\s>]/i.test(text)){
  const converted=htmlTable(text)
  if(converted)return {text,kind:'MD',converted}
 }
 return {text,kind}
}
