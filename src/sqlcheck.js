const FW={'，':',','；':';','：':':','（':'(','）':')','。':'.','、':',','＝':'=','＋':'+','－':'-','＊':'*','／':'/','｜':'|','．':'.','＜':'<','＞':'>','！':'!','？':'?','‘':"'",'’':"'",'“':'"','”':'"','＇':"'",'＂':'"','［':'[','］':']','｛':'{','｝':'}','　':' '}
const isFW=c=>Object.prototype.hasOwnProperty.call(FW,c)
const isFWChar=c=>/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/.test(c)
const isWordChar=c=>/[\p{L}\p{N}_$]/u.test(c)
function scan(text){
 const n=text.length,toks=[];let i=0
 while(i<n){
  const c=text[i]
  if(c===' '||c==='\t'||c==='\r'||c==='\n'){i++;continue}
  if(c==='-'&&text[i+1]==='-'){
   let j=text.indexOf('\n',i);if(j<0)j=n
   toks.push({type:'comment',start:i,end:j,text:text.slice(i,j)});i=j;continue
  }
  if(c==='/'&&text[i+1]==='*'){
   let depth=1,j=i+2
   while(j<n&&depth){
    if(text[j]==='/'&&text[j+1]==='*'){depth++;j+=2}
    else if(text[j]==='*'&&text[j+1]==='/'){depth--;j+=2}
    else j++
   }
   if(depth){toks.push({type:'badcomment',start:i,end:n,text:text.slice(i)});i=n;continue}
   toks.push({type:'comment',start:i,end:j,text:text.slice(i,j)});i=j;continue
  }
  if(c==='#'&&(i===0||/\s/.test(text[i-1]))&&(i+1>=n||' \t\r\n'.includes(text[i+1]))){
   let j=text.indexOf('\n',i);if(j<0)j=n
   toks.push({type:'comment',start:i,end:j,text:text.slice(i,j)});i=j;continue
  }
  if(c==='$'){
   const m=/^\$[A-Za-z_][\w]*\$|^\$\$/.exec(text.slice(i,i+64))
   if(m){
    const end=text.indexOf(m[0],i+m[0].length)
    if(end>=0){toks.push({type:'string',start:i,end:end+m[0].length,text:text.slice(i,end+m[0].length)});i=end+m[0].length;continue}
   }
  }
  if(c==="'"||c==='"'||c==='`'){
   const type=c==="'"?'string':c==='"'?'dident':'bident'
   let j=i+1,closed=false
   while(j<n){
    if(text[j]==='\\'&&j+1<n){j+=2;continue}
    if(text[j]===c){if(text[j+1]===c){j+=2;continue}j++;closed=true;break}
    j++
   }
   if(!closed){toks.push({type:'bad'+type,start:i,end:n,text:text.slice(i)});i=n;continue}
   toks.push({type,start:i,end:j,text:text.slice(i,j)});i=j;continue
  }
  if(c==='['){
   let j=i+1,closed=false
   while(j<n&&text[j]!=='\n'){
    if(text[j]===']'){if(text[j+1]===']'){j+=2;continue}j++;closed=true;break}
    j++
   }
   if(closed&&j>i+2){toks.push({type:'bident',start:i,end:j,text:text.slice(i,j)});i=j;continue}
   toks.push({type:'punct',start:i,end:i+1,text:c});i++;continue
  }
  if(isFW(c)){toks.push({type:'fw',start:i,end:i+1,text:c});i++;continue}
  if(isFWChar(c)){toks.push({type:'fwchar',start:i,end:i+1,text:c});i++;continue}
  if(/[0-9]/.test(c)){
   let j=i
   while(j<n&&/[0-9]/.test(text[j]))j++
   if(text[j]==='.'&&/[0-9]/.test(text[j+1]||'')){j++;while(j<n&&/[0-9]/.test(text[j]))j++}
   if((text[j]==='e'||text[j]==='E')&&/[0-9+-]/.test(text[j+1]||'')){
    let k=j+1;if(text[k]==='+'||text[k]==='-')k++
    if(/[0-9]/.test(text[k]||'')){j=k;while(j<n&&/[0-9]/.test(text[j]))j++}
   }
   if(j<n&&isWordChar(text[j])){while(j<n&&isWordChar(text[j]))j++;toks.push({type:'word',start:i,end:j,text:text.slice(i,j)});i=j;continue}
   toks.push({type:'num',start:i,end:j,text:text.slice(i,j)});i=j;continue
  }
  if(isWordChar(c)){
   let j=i;while(j<n&&isWordChar(text[j]))j++
   toks.push({type:'word',start:i,end:j,text:text.slice(i,j)});i=j;continue
  }
  const two=text.slice(i,i+2)
  if(['<=','>=','<>','!=','||','::','=>','->','==','&&',':=','!~','~*','!<','!>'].includes(two)){toks.push({type:'op',start:i,end:i+2,text:two});i+=2;continue}
  toks.push({type:['(',')',',',';'].includes(c)?'punct':'op',start:i,end:i+1,text:c});i++
 }
 return toks
}
export function checkSQL(text){
 const src=String(text??'')
 const toks=scan(src),sig=toks.filter(t=>t.type!=='comment')
 const issues=[]
 const lineStarts=[0]
 for(let i=0;i<src.length;i++)if(src[i]==='\n')lineStarts.push(i+1)
 const locate=pos=>{let lo=0,hi=lineStarts.length-1;while(lo<hi){const mid=(lo+hi+1)>>1;if(lineStarts[mid]<=pos)lo=mid;else hi=mid-1}return {line:lo+1,col:pos-lineStarts[lo]+1}}
 const add=(start,end,message,severity='error')=>{
  if(!Number.isFinite(start)||issues.length>=500)return
  const e=Math.max(Number.isFinite(end)?end:start+1,start+1)
  const {line,col}=locate(start)
  issues.push({start,end:e,line,col,message,severity})
 }
 const lower=t=>t&&t.type==='word'?t.text.toLowerCase():''
 for(const t of sig){
  if(t.type==='fw'){
   const c=t.text
   if(c==='　')add(t.start,t.end,'全角空格，应改为普通空格')
   else if('‘’＇'.includes(c))add(t.start,t.end,'检测到中文单引号「'+c+'」，字符串应使用英文单引号')
   else if('“”＂'.includes(c))add(t.start,t.end,'检测到中文双引号「'+c+'」，引号应使用英文半角符号')
   else add(t.start,t.end,'检测到全角/中文标点「'+c+'」，应改为英文「'+FW[c]+'」')
  }else if(t.type==='fwchar')add(t.start,t.end,'检测到全角字符「'+t.text+'」，应改为半角')
  else if(t.type==='badstring')add(t.start,Math.min(t.end,t.start+1),'字符串的英文单引号未闭合')
  else if(t.type==='baddident')add(t.start,Math.min(t.end,t.start+1),'双引号标识符未闭合')
  else if(t.type==='badbident')add(t.start,Math.min(t.end,t.start+1),'反引号标识符未闭合')
  else if(t.type==='badcomment')add(t.start,Math.min(t.end,t.start+2),'块注释 /* 未闭合')
 }
 const parens=[]
 for(const t of sig){
  if(t.type!=='punct')continue
  if(t.text==='(')parens.push(t)
  else if(t.text===')'){if(parens.length)parens.pop();else add(t.start,t.end,'多余的右括号「)」，缺少对应的左括号')}
 }
 for(const t of parens)add(t.start,t.end,'左括号「(」缺少对应的右括号')
 const S=sig.length
 const nextStopWords=new Set(['from','where','group','order','having','limit','offset','union','intersect','except','on','using','join','left','right','inner','full','cross','natural','outer','set','values','returning','qualify','window','when','then','else','end','by','as','and','or'])
 const clauseAfter=new Set(['from','where','group','order','having','limit','offset','union','intersect','except','join','left','right','inner','full','cross','natural','outer','on','using','when','then','else','end','set','values','returning','qualify','window','by'])
 for(let i=0;i<S;i++){
  const t=sig[i],tx=t.text,low=lower(t),prev=sig[i-1],next=sig[i+1],prevK=lower(prev),nextK=lower(next)
  if(t.type==='punct'&&tx===','){
   if(!prev||(prev.type==='punct'&&['(','[',','].includes(prev.text))||(prev.type==='op'&&prev.text!=='*')||['select','distinct','where','and','or','on','having','by','set','values','when','then','else','group','order'].includes(prevK))
    add(t.start,t.end,'逗号前缺少字段或表达式')
   if(!next||(next.type==='punct'&&[')',',',';'].includes(next.text))||clauseAfter.has(nextK))
    add(t.start,t.end,'逗号后缺少字段或表达式'+(nextK==='from'?'（FROM 前多了逗号）':'（尾随逗号）'))
   continue
  }
  if(t.type==='op'){
   if(tx==='=='){add(t.start,t.end,'比较应使用单个 =，而不是 ==');continue}
   if(tx==='.'){
    if(!next||next.type==='punct'||(next.type==='word'&&['from','where','group','order','having','limit','as'].includes(nextK)))
     add(t.start,t.end,'点号后缺少字段名')
    else if(next.type==='num'&&(!prev||prev.type==='op'||prev.type==='punct')){}
    else if(!prev||prev.type==='punct'||(prev.type==='op'&&prev.text!==')')||['select','where','and','or','from','on','set'].includes(prevK))
     add(t.start,t.end,'点号前缺少表名或别名')
    continue
   }
   if(['::','=>','->','&&',':=','!~','~*','!<','!>'].includes(tx))continue
   const cmp=['=','<>','!=','<=','>=','<','>'].includes(tx)
   if(cmp){
    if(!next||(next.type==='punct'&&[',',';',')'].includes(next.text))||nextStopWords.has(nextK))
     add(t.start,t.end,'运算符「'+tx+'」后缺少表达式')
    else if(tx!=='='&&tx!=='!='&&tx!=='<>'&&false){}
    if(!prev||(prev.type==='punct'&&['(',','].includes(prev.text))||(prev.type==='op'&&prev.text!==')')||['where','and','or','on','having','select','when','then','else','by','set','returning','values','case'].includes(prevK))
     add(t.start,t.end,'运算符「'+tx+'」前缺少表达式')
    if(tx==='='&&(next&&next.text==='='))continue
    continue
   }
   if(['+','-','*','/','%','||'].includes(tx)){
    const star=tx==='*'
    const starAllowed=star&&(prev&&(prev.text==='.'||prev.text==='('||prev.text===','||['select','distinct','all'].includes(prevK)))
    if(star&&starAllowed)continue
    if(!next||(next.type==='punct'&&[',',';',')'].includes(next.text))||clauseAfter.has(nextK)||nextK==='and'||nextK==='or')
     add(t.start,t.end,'运算符「'+tx+'」后缺少表达式')
    else if(tx!=='+'&&tx!=='-'&&(!prev||prev.type==='punct'||(prev.type==='op'&&prev.text!==')')||['where','and','or','on','having','select','when','then','else','by','set'].includes(prevK)))
     add(t.start,t.end,'运算符「'+tx+'」前缺少表达式')
    continue
   }
   continue
  }
  if(t.type!=='word')continue
  if(low==='select'){
   if(!next||nextK==='from'||nextK==='where'||(next.type==='punct'&&[',',';',')'].includes(next.text)))
    add(t.start,t.end,'SELECT 后缺少查询字段')
  }else if(low==='from'){
   const fn=prev&&prev.text==='('&&sig[i-2]&&sig[i-2].type==='word'&&['extract','trim','substring','position','overlay'].includes(sig[i-2].text.toLowerCase())
   if(!fn&&(!next||(next.type==='punct'&&[',',';',')'].includes(next.text))||nextK&&['where','group','order','having','limit','offset','union','intersect','except','on','using','join','left','right','inner','full','cross','natural','set','returning','window','qualify','select','and','or'].includes(nextK)))
    add(t.start,t.end,'FROM 后缺少表名')
  }else if(low==='where'){
   if(!next||(next.type==='punct'&&[';',')'].includes(next.text))||['group','order','having','limit','offset','union','intersect','except','and','or','select','from'].includes(nextK))
    add(t.start,t.end,'WHERE 后缺少筛选条件')
  }else if(low==='and'||low==='or'){
   if(!prev||(prev.type==='punct'&&['(',';',','].includes(prev.text))||prev.type==='op'||['where','and','or','on','having','when','then','else','select','by'].includes(prevK))
    add(t.start,t.end,'「'+tx.toUpperCase()+'」前缺少条件')
   if(!next||(next.type==='punct'&&[',',';',')'].includes(next.text))||(next.type==='op'&&!['-','+','('].includes(next.text))||['from','where','group','order','having','limit','offset','union','intersect','except','on','using','join','left','right','inner','full','cross','natural','and','or','then','else','end','when','set','values','select'].includes(nextK))
    add(t.start,t.end,'「'+tx.toUpperCase()+'」后缺少条件')
  }else if(low==='group'){
   if(prevK!=='within'&&(!next||nextK!=='by'))add(t.start,t.end,'「'+tx.toUpperCase()+'」后应接 BY')
  }else if(low==='order'){
   if(!next||nextK!=='by')add(t.start,t.end,'「'+tx.toUpperCase()+'」后应接 BY')
  }else if(low==='limit'){
   if(!next||(next.type==='punct'&&[';',')'].includes(next.text))||['where','group','order','having','union'].includes(nextK))
    add(t.start,t.end,'LIMIT 后缺少行数')
  }else if(low==='in'){
   if(!(next&&next.type==='punct'&&next.text==='('))add(t.start,t.end,'IN 后缺少括号列表')
  }else if(low==='on'||low==='set'||low==='using'){
   if(!next||(next.type==='punct'&&[';',')',','].includes(next.text))||['where','group','order','having','limit','offset','union','join','left','right','inner','full','cross','on','using','set','values','returning'].includes(nextK))
    add(t.start,t.end,'「'+tx.toUpperCase()+'」后缺少内容')
  }
 }
 const cases=[]
 for(const t of sig){
  if(t.type!=='word')continue
  const l=t.text.toLowerCase()
  if(l==='case')cases.push(t)
  else if(l==='end'&&cases.length)cases.pop()
 }
 for(const t of cases)add(t.start,t.end,'CASE 缺少对应的 END')
 const joinBreak=new Set(['where','group','order','having','limit','offset','union','intersect','except','on','using','join','left','right','inner','full','cross','natural','outer','qualify','window','returning','set','values'])
 for(let i=0;i<S;i++){
  const t=sig[i]
  if(t.type!=='word'||t.text.toLowerCase()!=='join')continue
  if(prevJ(sig,i)&&['cross','natural'].includes(lower(sig[i-1])))continue
  let depth=0,found=false,stop=false
  for(let j=i+1;j<S;j++){
   const u=sig[j],uk=lower(u)
   if(u.type==='punct'){
    if(u.text==='(')depth++
    else if(u.text===')'){if(depth===0){stop=true;break}depth--}
    else if(depth===0&&(u.text===','||u.text===';')){stop=true;break}
    continue
   }
   if(depth>0)continue
   if(u.type==='word'&&['on','using'].includes(uk)){found=true;break}
   if(u.type==='word'&&joinBreak.has(uk)){stop=true;break}
  }
  if(!found&&!stop)add(t.start,t.end,'JOIN 后缺少 ON 或 USING 关联条件')
 }
 function prevJ(a,i){return a[i-1]}
 for(let i=0;i<S;i++){
  const t=sig[i]
  if(t.type!=='word'||t.text.toLowerCase()!=='between')continue
  let depth=0,found=false,stop=false
  for(let j=i+1;j<S;j++){
   const u=sig[j],uk=lower(u)
   if(u.type==='punct'){
    if(u.text==='(')depth++
    else if(u.text===')'){if(depth===0){stop=true;break}depth--}
    else if(depth===0&&(u.text===','||u.text===';')){stop=true;break}
    continue
   }
   if(depth>0)continue
   if(u.type==='word'&&uk==='and'){found=true;break}
   if(u.type==='word'&&['where','group','order','having','limit','offset','union','intersect','except','on','using','then','else','end','when','from','select'].includes(uk)){stop=true;break}
  }
  if(!found)add(t.start,t.end,'BETWEEN 后缺少 AND')
 }
 const matchParen=(arr,open)=>{let d=0;for(let k=open;k<arr.length;k++){const u=arr[k];if(u.type==='punct'){if(u.text==='(')d++;else if(u.text===')'){d--;if(d===0)return k}}}return -1}
 const countTop=(arr,a,b)=>{let d=0,n=0,any=false;for(let k=a;k<b;k++){const u=arr[k];if(u.type==='punct'){if(u.text==='(')d++;else if(u.text===')')d--;else if(u.text===','&&d===0)n++}any=true}return any?n+1:0}
 for(let i=0;i<S;i++){
  const t=sig[i]
  if(t.type!=='word'||t.text.toLowerCase()!=='insert')continue
  let j=i+1
  if(!(sig[j]&&lower(sig[j])==='into'))continue
  j++
  if(!(sig[j]&&['word','dident','bident'].includes(sig[j].type)))continue
  j++
  while(sig[j]&&sig[j].text==='.'){if(!sig[j+1])break;j+=2}
  let cols=0
  if(sig[j]&&sig[j].text==='('){
   const end=matchParen(sig,j);if(end<0)continue
   cols=countTop(sig,j+1,end)
   j=end+1
  }
  if(!(sig[j]&&lower(sig[j])==='values'))continue
  const kw=sig[j];j++
  if(!(sig[j]&&sig[j].text==='('))continue
  const end=matchParen(sig,j);if(end<0)continue
  const vals=countTop(sig,j+1,end)
  if(cols&&vals!==cols)add(kw.start,kw.end,'VALUES 的值数量（'+vals+'）与列数量（'+cols+'）不一致')
 }
 issues.sort((a,b)=>a.start-b.start||a.end-b.end)
 const out=[]
 for(const it of issues){if(out.length&&out.at(-1).start===it.start)continue;out.push(it)}
 return out
}
