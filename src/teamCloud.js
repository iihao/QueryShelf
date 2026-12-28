// The host owns OAuth. Only the short, user-facing code and repository names
// cross into this dialog. No bearer tokens, refresh tokens or device secrets.
export function cloudDialog({$,send}) {
 const dialog=$('#teamConnectDialog'),submit=$('#teamConnectSubmit'),status=$('#cloudStatus')
 const select=$('#cloudRepo'),logout=$('#cloudLogout'),error=$('#teamConnectError')
 let pending='',repos=[],account='',retryLogin=false
 const lookup=$('#cloudLookup')
 function display(text){
  status.textContent=text
  const waiting=!!pending,joining=pending==='join'
  $('#cloudDevice').hidden=true
  $('#cloudCode').textContent=''
  $('#cloudChoices').hidden=waiting||!repos.length
  $('#teamConnectClose').disabled=joining
  $('#teamChooseLocal').hidden=true
  for(const button of dialog.querySelectorAll('[data-connect]'))button.disabled=waiting
  logout.hidden=lookup.hidden=waiting||!account
  submit.disabled=waiting
  submit.textContent=joining?'正在下载…':waiting?'请稍候…':repos.length?'连接团队':account?'刷新仓库':'使用 GitHub 登录'
 }
 function open(){
  repos=[]
  account=''
  lookup.open=false
  $('#cloudUrl').value=''
  retryLogin=false
  display('通过浏览器授权，选择团队私有库。已登录的账号可直接继续。')
 }
 function start(mode){
  if(pending)return
  pending=mode
  error.textContent=''
  const repo=repos[select.selectedIndex]
  display(mode==='join'?'正在校验并下载团队资料，原有资料保留在本机。':mode==='logout'?'正在清除登录信息…':'正在连接 GitHub…')
  if(mode==='lookup')send('teamCloud',{mode,url:$('#cloudUrl').value.trim()})
  else send('teamCloud',mode==='join'?{mode,id:repo.id,name:repo.name}:{mode})
 }
 function receive(kind,result){
  if(!['teamDevice','teamCloudResult','teamCloudError'].includes(kind))return false
  if(!pending)return true
  if(kind==='teamDevice'){
   display('在浏览器中输入下方一次性验证码，确认登录。')
   $('#cloudCode').textContent=result.code
   $('#cloudDevice').hidden=false
   submit.hidden=true
   dialog.querySelector('footer').hidden=true
   return true
  }
  const action=pending
  pending=''
  submit.hidden=false
  dialog.querySelector('footer').hidden=false
  if(!result?.ok){
   display('未能完成连接。已有团队资料仍可离线使用。')
   error.textContent=result?.message||String(result)
   if(['login','start'].includes(action)){
    retryLogin=true
    logout.hidden=false
    submit.textContent='重新登录'
   }
   return true
  }
  if(action==='join'){
   display('')
   dialog.close()
   return true
  }
  if(result.loggedOut){open();status.textContent='已退出本机登录，离线资料仍保留在这台电脑上。';return true}
  if(result.found)repos=[result.found,...repos.filter(r=>r.id!==result.found.id)]
  else{account=result.login;repos=result.repos}
  lookup.open=false
  retryLogin=false
  select.replaceChildren(...repos.map(r=>new Option(r.name+(r.writable?'':' · 只读'),r.name)))
  display('已登录 @'+account+(repos.length?'，连接时只下载团队资料。':'。没有可用的私有库，请确认已接受仓库邀请，且管理员已安装应用。'))
  return true
 }
 $('#cloudOpen').onclick=()=>send('copy',{text:$('#cloudCode').textContent})
 $('#cloudFind').onclick=()=>start('lookup')
 logout.onclick=()=>start('logout')
 dialog.addEventListener('cancel',event=>{if(pending==='join')event.preventDefault()})
 dialog.addEventListener('close',()=>{
  if(pending){send('teamCloud',{mode:'cancel'});pending='';submit.hidden=false;display('')}
  dialog.querySelector('footer').hidden=false
  $('#cloudCode').textContent=''
 })
 return {open,receive,submit:()=>start(repos.length?'join':account?'repos':retryLogin?'login':'start'),busy:()=>pending==='join'}
}
