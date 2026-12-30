// Keep unsaved form values separate from the host-confirmed configuration.
export function modelSettings({$,send,running,changed}){
 const config=$('#config'),val=id=>$('#'+id).value.trim()
 let settings={}
 let probeToken=0,probing=false,configuring=false
 const modelSelect=$('#models'),configMsg=$('#configMsg')
 function message(text,state=''){
  configMsg.textContent=text
  configMsg.dataset.state=state
 }
 function resetList(){
  modelSelect.replaceChildren();modelSelect.hidden=true
 }
 function busyProbe(busy){
  probing=busy
  for(const selector of ['#url','#secret','#model','#remember','#forget','#saveConfig','#getModels','#models','#refBudget'])$(selector).disabled=busy
  $('#testAPI').textContent=busy?'停止请求':'测试连接'
 }
 function cancelProbe(){
  if(probing){probeToken++;send('cancelProbe');busyProbe(false);message('已取消请求。')}
 }
 function probe(action){
  if(configuring)return
  if(probing)return cancelProbe()
  if(!val('url')){message('请先输入 API 地址。','error');$('#url').focus();return}
  if(action==='models'||!val('model'))message('正在获取可用模型…')
  else message('正在测试模型对话…')
  busyProbe(true)
  send('probe',{token:++probeToken,action,url:val('url'),model:val('model'),key:val('secret')})
 }
 function result(data){
  if(!probing||data.token!==probeToken||!config.open)return
  busyProbe(false)
  if(data.error){message(data.error,'error');return}
  if(data.models){
   resetList()
   modelSelect.add(new Option('从 '+data.models.length+' 个模型中选择',''))
   for(const id of data.models)modelSelect.add(new Option(id,id))
   modelSelect.hidden=false
   if(data.models.includes(val('model')))modelSelect.value=val('model')
  }
  message(data.message,'ok')
 }
 $('#getModels').onclick=()=>probe('models')
 $('#testAPI').onclick=()=>probe('chat')
 modelSelect.onchange=()=>{
  if(modelSelect.value){$('#model').value=modelSelect.value;message('点击「测试连接」验证所选模型。')}
 }
 $('#model').oninput=()=>{modelSelect.value='';message('可测试当前模型，也可直接保存。')}
 $('#url').oninput=()=>{resetList();message('请确认服务地址和对应密钥。')}
 $('#secret').oninput=()=>{resetList();message('仅向上方服务地址发送请求。')}
 function startSettings(){
  if(config.open||running()||configuring)return
  resetList();message('')
  $('#url').value=settings.url||'';$('#model').value=settings.model||'';$('#secret').value='';$('#remember').checked=!!settings.remember
  const budget=Number(settings.refBudget)||0
  if(!Array.from($('#refBudget').options).some(o=>Number(o.value)===budget))$('#refBudget').add(new Option('约 '+budget+' token','' + budget))
  $('#refBudget').value=String(budget)
  message('密钥默认仅本次会话使用。测试连接可能产生少量费用。')
  config.showModal()
  $('.configFields').scrollTop=0
 }
 $('#setup').onclick=startSettings
 config.oncancel=e=>{if(configuring)e.preventDefault()}
 config.onclose=()=>{cancelProbe();$('#secret').value=''}
 $('#cancelConfig').onclick=()=>config.close()
 function configure(forget){
  if(configuring||probing)return
  const value=forget
   ?{url:settings.url,model:settings.model,refBudget:settings.refBudget||0,key:'',remember:false}
   :{url:val('url'),model:val('model'),key:val('secret'),remember:$('#remember').checked,refBudget:Number($('#refBudget').value)||0}
  config.inert=configuring=true
  send('settings',{...value,forget})
 }
 $('#saveConfig').onclick=()=>configure(false)
 $('#forget').onclick=()=>{if(settings.url&&val('url')===settings.url)configure(true);else $('#configMsg').textContent='请先保存目标地址，再清除对应密钥。'}
 function receive(kind,data){
  if(kind==='probeResult'){result(data);return true}
  if(kind==='settingsError'){
   config.inert=configuring=false
   message(data,'error')
   return true
  }
  if(kind!=='settings'&&kind!=='configured')return false
  settings=data
  $('#modelTag').textContent=settings.model||'配置模型'
  $('#setup').title=settings.model?'模型设置 · '+settings.model:'配置模型'
  if(kind==='configured'){
   config.inert=configuring=false
   if(config.open)config.close()
  }
  changed(settings,kind==='configured')
  return true
 }
 return {open:startSettings,receive}
}
