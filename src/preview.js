const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const safeUrl=u=>{
 const t=String(u).trim()
 if(!t||/^(javascript|vbscript|data):/i.test(t.replace(/[\u0000-\u0020\u007f]+/g,'')))return ''
 return t
}
function inline(text){
 const codes=[]
 let s=String(text).replace(/`([^`\n]+)`/g,(m,c)=>{codes.push(c);return '\u0000'+(codes.length-1)+'\u0000'})
 s=esc(s)
 s=s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g,(m,alt,url)=>'<span class="mdImage" title="'+safeUrl(url)+'">'+(alt||'图片')+'</span>')
 s=s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(m,t,url)=>{const u=safeUrl(url);return u?'<a href="'+u+'">'+t+'</a>':t})
 s=s.replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>')
 s=s.replace(/(^|[^*])\*([^*\n]+)\*/g,'$1<em>$2</em>')
 s=s.replace(/~~([^~\n]+)~~/g,'<del>$1</del>')
 s=s.replace(/\u0000(\d+)\u0000/g,(m,i)=>'<code>'+esc(codes[Number(i)])+'</code>')
 return s
}
const HR=/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const SEP=/^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/
const FENCE=/^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/
const isTableStart=(lines,i)=>lines[i].includes('|')&&i+1<lines.length&&SEP.test(lines[i+1])
function cells(row){
 let s=row.trim()
 if(s.startsWith('|'))s=s.slice(1)
 if(s.endsWith('|')&&!s.endsWith('\\|'))s=s.slice(0,-1)
 const out=[];let cur=''
 for(let k=0;k<s.length;k++){
  const c=s[k]
  if(c==='\\'&&s[k+1]==='|'){cur+='|';k++}
  else if(c==='|'){out.push(cur.trim());cur=''}
  else cur+=c
 }
 out.push(cur.trim())
 return out
}
export function renderMarkdown(text){
 const lines=String(text??'').replace(/\r\n?/g,'\n').split('\n'),out=[]
 let i=0
 while(i<lines.length){
  const line=lines[i]
  if(!line.trim()){i++;continue}
  let m=line.match(FENCE)
  if(m){
   const fence=m[1],lang=m[2],buf=[];i++
   const close=new RegExp('^ {0,3}'+(fence[0]==='`'?'`':'~')+'{'+fence.length+',}\\s*$')
   while(i<lines.length&&!close.test(lines[i])){buf.push(lines[i]);i++}
   if(i<lines.length)i++
   out.push('<pre class="mdCode"><code'+(lang?' class="language-'+esc(lang)+'"':'')+'>'+esc(buf.join('\n'))+'</code></pre>')
   continue
  }
  m=line.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/)
  if(m){const n=m[1].length;out.push('<h'+n+'>'+inline(m[2])+'</h'+n+'>');i++;continue}
  if(HR.test(line)){out.push('<hr>');i++;continue}
  if(isTableStart(lines,i)){
   const head=cells(line),align=cells(lines[i+1]).map(c=>/^:-+:$/.test(c)?'center':/-+:$/.test(c)?'right':/^:-+/.test(c)?'left':'')
   const cell=(tag,v,j)=>'<'+tag+(align[j]?' style="text-align:'+align[j]+'"':'')+'>'+inline(v||'')+'</'+tag+'>'
   i+=2
   const body=[]
   while(i<lines.length&&lines[i].trim()&&lines[i].includes('|')&&!FENCE.test(lines[i])){body.push(cells(lines[i]));i++}
   out.push('<table><thead><tr>'+head.map((h,j)=>cell('th',h,j)).join('')+'</tr></thead>'+(body.length?'<tbody>'+body.map(r=>'<tr>'+head.map((_,j)=>cell('td',r[j],j)).join('')+'</tr>').join('')+'</tbody>':'')+'</table>')
   continue
  }
  if(/^\s{0,3}>/.test(line)){
   const buf=[]
   while(i<lines.length&&/^\s{0,3}>/.test(lines[i])){buf.push(lines[i].replace(/^\s{0,3}>\s?/,''));i++}
   out.push('<blockquote>'+renderMarkdown(buf.join('\n'))+'</blockquote>')
   continue
  }
  m=line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
  if(m){
   const ordered=/\d/.test(m[2]),base=m[1].length,items=[]
   while(i<lines.length){
    const mm=lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
    if(mm&&/\d/.test(mm[2])===ordered&&Math.abs(mm[1].length-base)<2){items.push([mm[3]]);i++;continue}
    if(items.length&&/^\s{2,}\S/.test(lines[i])&&!FENCE.test(lines[i])){items.at(-1).push(lines[i].replace(/^\s{2,}/,''));i++;continue}
    break
   }
   const tag=ordered?'ol':'ul'
   out.push('<'+tag+'>'+items.map(it=>{
    let txt=it.join('\n')
    const box=txt.replace(/^\[([ xX])\]\s+/,m=>m.includes('x')||m.includes('X')?'\u2611 ':'\u2610 ')
    return '<li>'+inline(box).replace(/\n/g,'<br>')+'</li>'
   }).join('')+'</'+tag+'>')
   continue
  }
  const buf=[line];i++
  while(i<lines.length&&lines[i].trim()&&!FENCE.test(lines[i])&&!HR.test(lines[i])&&!/^ {0,3}(#{1,6})\s|^\s{0,3}>|^(\s*)([-*+]|\d+[.)])\s+|^\s*\|?\s*:?-{2,}:?\s*\|/.test(lines[i])&&!isTableStart(lines,i)){buf.push(lines[i]);i++}
  out.push('<p>'+inline(buf.join('\n')).replace(/\n/g,'<br>')+'</p>')
 }
 return out.join('\n')
}
const DROP=new Set(['SCRIPT','STYLE','IFRAME','FRAME','FRAMESET','OBJECT','EMBED','APPLET','LINK','META','BASE','TITLE','NOSCRIPT','TEMPLATE','FORM','INPUT','BUTTON','SELECT','TEXTAREA','AUDIO','VIDEO','SOURCE','TRACK','CANVAS','SVG','MATH'])
const bad=v=>/^(javascript|vbscript|data):/i.test(String(v).replace(/[\u0000-\u0020\u007f]+/g,''))
export function renderHTML(html,escape){
 if(typeof DOMParser==='undefined'||typeof document==='undefined')return '<pre>'+escape(String(html??''))+'</pre>'
 const doc=new DOMParser().parseFromString(String(html??''),'text/html')
 const walk=node=>{
  for(const child of [...node.children]){
   if(DROP.has(child.tagName)){child.remove();continue}
   for(const attr of [...child.attributes]){
    const name=attr.name.toLowerCase()
    if(name.startsWith('on')||name==='srcdoc'||name==='formaction')child.removeAttribute(attr.name)
    else if(['href','src','xlink:href','action','poster','srcset','data'].includes(name)&&bad(attr.value))child.removeAttribute(attr.name)
   }
   walk(child)
  }
 }
 walk(doc.body)
 return doc.body.innerHTML
}
