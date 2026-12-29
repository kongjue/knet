'use strict'
const zh = navigator.language.toLowerCase().startsWith('zh')
const t = (cn,en) => zh ? cn : en
const BASE = t('基座','Base')
const $ = s => document.querySelector(s)
const clean = x => String(x ?? '').replace(/zteplus/ig,BASE)
const node = (tag,text,cls='') => {
  const n=document.createElement(tag)
  n.className=cls
  n.textContent=clean(text)
  return n
}
document.documentElement.lang=t('zh-CN','en')
document.title=$('h1').textContent=t('路由器救援页','Router recovery')
$('summary').textContent=t('许可与来源','License and source')
$('details').ontoggle=()=>{
  $('#license').textContent=$('details').open?t('基于 ZTEPlus，© MiohalationM 及贡献者。按 GPL-3.0 分发，不提供担保。对应源码、修改与构建方法见本发行版源码包及 SOURCE-OFFER.md，许可全文见 LICENSE。','Based on ZTEPlus, © MiohalationM and contributors. GPL-3.0, without warranty. See the release source archive and SOURCE-OFFER.md for corresponding source, changes and build instructions. See LICENSE for terms.'):''
}
function notice(msg,bad=false){
  const el=$('#notice')
  el.hidden=!msg
  el.textContent=clean(msg)
  el.className=bad?'bad':''
}
let csrf=''
async function api(path,data){
  const post=data!==undefined, upload=data instanceof FormData
  const headers=post?{'X-CSRF-Token':csrf}:{}
  if(post&&!upload)headers['Content-Type']='application/json'
  const timeout=path.startsWith('rpkg/market')?810000:upload?120000:20000
  const res=await fetch('/api/v1/'+path,{method:post?'POST':'GET',headers,body:upload?data:JSON.stringify(data),cache:'no-store',signal:AbortSignal.timeout(timeout)})
  const out=await res.json().catch(()=>null)
  if(post&&res.status===409&&out?.error==='pre_snapshot_failed'&&!path.includes('snapshot=skip')&&!path.startsWith('rpkg/market')){
    const proceed=await ask(t('自动备份失败','Automatic backup failed'),clean(out.message)+' '+t('继续后可能无法恢复当前设置。','You may be unable to restore the current settings.'),false,t('不备份，继续','Continue without backup'))
    if(proceed===null)throw Error(t('已取消，未更改设置。','Cancelled. No changes made.'))
    return api(path+(path.includes('?')?'&':'?')+'snapshot=skip',data)
  }
  if(out?.error==='invalid_credentials')throw Error(t('面板密码不对。请输入登录这个面板的密码，不是路由器后台密码。','Wrong panel password. Use the password for this panel, not the router admin password.'))
  if(!res.ok||!out)throw Error(clean(out?.message||out?.error||'HTTP '+res.status))
  return out
}
async function run(btn,fn){
  btn.disabled=true
  notice('')
  try{await fn()}catch(e){notice(e.message,true)}finally{btn.disabled=false}
}
function button(text,fn,cls=''){
  const b=node('button',text,cls)
  b.type='button'
  b.onclick=()=>run(b,fn)
  return b
}
function ask(title,body,password=false,confirmText=t('确认','Confirm')){
  const d=$('dialog'),input=$('dialog input')
  $('dialog h2').textContent=clean(title)
  $('dialog p').textContent=clean(body)
  input.value=''
  input.required=password
  input.hidden=!password
  input.placeholder=t('面板登录密码（不是路由器后台密码）','Panel password (not the router admin password)')
  $('dialog button').textContent=t('取消','Cancel')
  // Not a submit button: Enter must confirm, not cancel.
  $('dialog button').onclick=()=>d.close()
  $('dialog .primary').textContent=confirmText
  d.returnValue=''
  d.showModal()
  return new Promise(resolve=>{d.onclose=()=>{
    const result=d.returnValue==='ok'?input.value:null
    input.value=''
    resolve(result)
  }})
}
function action(label,detail,url,restart=false){
  return button(label,async()=>{
    if(await ask(label,detail)===null)return
    const result=await api(url,{})
    if(restart||result.restarted){notice(t('正在重新启动，请稍后刷新。','Restarting. Refresh in a moment.'));return}
    await refresh()
    notice(t('操作已完成','Done'))
  },'danger')
}
function block(id,heading,desc){
  const el=$(id)
  el.replaceChildren(node('h2',heading),node('p',desc))
  return el
}
async function start(){
  const state=await api('auth/state')
  $('#device').textContent=clean(state.model)
  csrf=state.csrf_token||''
  const setup=state.setup_required
  $('#login').hidden=state.authenticated
  $('article').hidden=$('#account').hidden=!state.authenticated
  if(!state.authenticated){
    const label=setup?t('设置面板密码','Set panel password'):t('登录','Sign in')
    const el=block('#login',label,setup?t('用来登录这个面板，和路由器后台密码无关。至少 8 个字符，请妥善保管。','Used to sign in to this panel, separate from the router admin password. Use at least 8 characters and keep it safe.'):t('请输入面板登录密码，不是路由器后台密码。','Enter the panel password, not the router admin password.'))
    const form=node('form',''),pass=node('input',''),again=node('input','')
    for(const input of [pass,again]){
      input.type='password';input.autocomplete=setup?'new-password':'current-password';input.required=true
    }
    pass.placeholder=t('面板密码','Panel password')
    again.placeholder=t('再输入一次','Repeat password')
    const submit=node('button',label,'primary')
    form.append(pass)
    if(setup){pass.minLength=8;form.append(again)}
    form.append(submit);el.append(form)
    form.onsubmit=e=>{e.preventDefault();run(submit,async()=>{
      if(setup&&pass.value!==again.value)throw Error(t('两次密码不一致','Passwords do not match'))
      await api(setup?'auth/setup':'auth/login',{password:pass.value})
      form.reset()
      await start()
    })}
    return
  }
  $('#account').replaceChildren(button(t('刷新','Refresh'),refresh),button(t('退出登录','Sign out'),async()=>{await api('auth/logout',{});location.reload()}))
  await refresh()
}
async function enable(o){
  if(!o.compatible)throw Error(o.message)
  const sig=o.signature==='verified'?t('签名已验证','Verified'):t('警告：来源未经验证','Warning: unverified source')
  const pass=await ask(t('试用并启用','Try and activate'),o.name+' · '+(o.publisher||t('未知发布者','Unknown publisher'))+' · '+sig+t('。界面可读取管理数据和密码。仅在信任来源时继续。两分钟内未确认会退回。',' • This interface can read passwords and settings. Continue only if trusted. Reverts after two minutes unless confirmed.'),o.needs_password)
  if(pass===null)return
  await api('console-ui/trial',{id:o.id,password:pass})
  location.assign('/ui/default')
}
async function upload(file){
  if(!file)throw Error(t('请选择 .kpkg 界面包','Select a .kpkg file'))
  const data=new FormData()
  data.append('package',file)
  const report=await api('rpkg/inspect?storage=internal',data)
  const m=report.manifest
  if(m.kind!=='page'||!m.console)throw Error(t('该文件不是界面包','Not an interface package'))
  const checks=(report.checks||[]).filter(c=>c.status!=='ok')
  const warning=checks.map(c=>c.message).join(' ')
  if(checks.some(c=>c.status==='blocked'))throw Error(warning)
  if(await ask(t('安装界面包','Install interface'),m.name+' '+m.version+' · '+(report.publisher||t('未知发布者','Unknown publisher'))+' '+warning+t(' 将写入内置存储，可能替换旧备份。',' Writes to internal storage and may replace an older backup.'))===null)return
  await api('rpkg/install?storage=internal',data)
  await refresh()
  const option=(await api('console-ui')).options.find(o=>o.id===m.id)
  if(!option)throw Error(t('已安装，请检查界面兼容性和启用状态','Installed. Check compatibility and activation.'))
  await enable(option)
}
// Only the authenticated recovery page owns this flow. A launch link can
// highlight the button but cannot select a source, grant consent or start I/O.
let installingConsole=false
async function installConsole(){
  if(installingConsole)return
  installingConsole=true
  const repo='kongjue/knet-console'
  try{
    notice(t('正在检查 KNet Console 发布版本…','Checking KNet Console releases…'))
    const release=await api('rpkg/market',{repo})
    const choices=(release.assets||[]).filter(a=>Number.isSafeInteger(a.id)&&a.id>0&&/^knet-console-[a-zA-Z0-9.+_-]+\.kpkg$/.test(a.name)&&a.arch_match&&a.fits_storage)
    if(choices.length!==1)throw Error(t('没有找到唯一适用的界面包。请检查发布版本和可用空间，或手动上传。','No unique compatible package fits. Check the release and free space, or upload manually.'))
    const asset=choices[0]
    notice('')
    if(await ask(t('安装 KNet Console？','Install KNet Console?'),repo+' · '+asset.name+t('。基座会验证签名并写入内置存储，可能替换旧备份。',' • The base will verify the signature and write to internal storage, possibly replacing an older backup.'))===null)return
    notice(t('正在下载、验签和安装，请不要重复提交。','Downloading, verifying and installing. Please wait.'))
    const installed=await api('rpkg/market',{repo,package:asset.id,key:0,install:true,storage:'internal'})
    notice('')
    await refresh()
    const o=(await api('console-ui')).options.find(x=>x.id==='knet-console')
    if(installed.id!=='knet-console'||installed.signature_status!=='verified'||!installed.publisher||
       !o||o.signature!=='verified'||o.publisher!==installed.publisher||o.version!==installed.manifest?.version){
      throw Error(t('无法核对已安装的界面和发布者，已停止启用。请刷新检查。','Could not verify the installed interface and publisher. Activation stopped. Refresh to check.'))
    }
    if(!o.confirmed)await enable(o)
  }finally{installingConsole=false}
}
// Refreshes can overlap (the Refresh button during an action); only the newest one may draw.
let drawing=0
async function refresh(){
  const turn=++drawing
  const health=$('#health')
  health.replaceChildren()
  function metric(label){
    const wrap=node('div',''),v=node('b','…')
    wrap.append(node('small',label),v);health.append(wrap);return v
  }
  const version=metric(BASE),wan=metric(t('宽带','Internet')),dns=metric('DNS')
  const ui=block('#ui',t('管理界面','Interface'),t('从 KNet 仓库安装，或上传本机的 .kpkg 界面包。','Install from the KNet repository or upload a local .kpkg file.'))
  const online=button(t('在线安装 KNet Console','Install KNet Console online'),installConsole,'primary')
  online.id='install-console'
  ui.append(online)
  if(location.hash==='#install-knet-console')online.focus()
  const file=node('input','')
  file.type='file';file.accept='.kpkg,.rpkg'
  ui.append(file,button(t('上传并检查','Upload and check'),()=>upload(file.files[0])))
  const snap=block('#snap',t('恢复设置','Restore settings'),t('选择故障发生前的快照，恢复当时的路由器设置。','Choose a snapshot from before the problem began.'))
  const actions=block('#actions',t('插件与安全模式','Plugins and safe mode'),t('如果启用插件后网络异常，可以先停用全部插件。','If the network failed after enabling a plugin, disable all plugins first.'))
  const recover=action(t('重新启用插件','Enable plugins again'),t('管理界面会恢复。其他插件（包括代理）仍保持停用，需要在管理界面里逐个启动。','The interface comes back. Other plugins, including the proxy, stay off until you start them there.'),'plugins/recover')
  recover.className='primary'
  recover.hidden=true
  const stop=action(t('停用全部插件','Disable all plugins'),t('代理等插件功能会中断，管理界面会退回救援页。之后可以在这里重新启用。','Plugin services such as the proxy stop and this page replaces the interface. You can enable them again here.'),'plugins/disable-all')
  actions.append(recover,stop)
  const base=block('#base',t('退回上一版','Roll back'),t('仅在有旧版备份时可用。退回前请先保存重要设置。','Requires a previous backup. Save important settings first.'))
  base.append(action(t('退回上一版','Roll back ')+BASE,t('将换回上一次备份的程序并重新启动，网络可能暂时中断。','Restores the previous program and restarts. Connectivity may be interrupted.'),'system/update/rollback',true))
  const unknown=t('暂不可用','Unavailable')
  const load=async(path,el,fn,body)=>{
    try{const out=await api(path,body);if(turn===drawing)fn(out)}catch(e){if(turn===drawing)el.append(node('p',unknown+' · '+e.message,'bad'))}
  }
  await Promise.all([
    load('status',actions,s=>{
      version.textContent=clean(s.product_version||s.version)
      if(s.model)$('#device').textContent=clean(s.model)
      if(s.safe_mode)actions.append(action(t('退出安全模式','Exit safe mode'),t('将重新启用正常网络服务，故障可能再次出现。','Normal services will resume. The issue may return.'),'recovery/exit-safe-mode'))
    }),
    load('system/doctor',actions,r=>{
      for(const [key,v] of [['wan',wan],['dns',dns]]){
        const c=r.checks.find(x=>x.id===key)
        v.textContent=!c?unknown:c.status==='ok'?t('正常','Healthy'):t('需检查','Check')
        v.className=c?.status==='ok'?'ok':'bad'
        if(c&&c.status!=='ok')actions.append(node('p',c.summary))
      }
    },{}),
    load('console-ui',ui,r=>{
      if(r.last_fallback)ui.append(node('p',t('上次退回 · ','Last fallback · ')+r.last_fallback.message,'bad'))
      for(const o of r.options){
        const div=node('div','','item')
        div.append(node('b',o.name+' '+o.version+'+'+o.revision),node('small',o.message||o.publisher||t('未知发布者','Unknown publisher')))
        if(o.compatible&&!o.confirmed)div.append(button(t('试用并启用','Try and activate'),()=>enable(o)))
        ui.append(div)
      }
      if(r.active){
        const link=node('a',t('返回管理界面','Open interface'))
        link.href='/ui/default'
        ui.append(node('p',t('当前版本 ','Active ')+r.active.version+'+'+r.active.revision),link)
        actions.append(action(t('仅使用救援页','Use recovery only'),t('所有浏览器都将回到救援页。界面包仍保留。','All browsers will use recovery. The package stays installed.'),'console-ui/reset'))
      }
    }),
    load('rpkg',base,r=>{
      if(r.disabled){recover.hidden=false;stop.hidden=true}
      for(const i of r.items||[])if(i.manifest?.console&&i.previous_version){
        const div=node('div','','item')
        div.append(action(t('退回界面 ','Restore interface ')+i.previous_version,t('将旧版换回当前安装位置。未确认的版本需重新试用。','Swaps the installed interface with its backup. Unconfirmed versions require a new trial.'),'rpkg/'+encodeURIComponent(i.id)+'/rollback'))
        base.append(div)
      }
    }),
    load('system/snapshots',snap,r=>{
      const list=r.snapshots||[]
      if(!list.length){snap.append(node('small',t('没有可恢复的快照','No snapshots available')));return}
      const sel=node('select','')
      for(const s of list){const o=node('option',s.name+' · '+new Date(s.created_at).toLocaleString());o.value=s.id;sel.append(o)}
      snap.append(sel,button(t('恢复此快照','Restore snapshot'),async()=>{
        if(await ask(t('覆盖当前设置？','Replace current settings?'),sel.selectedOptions[0].textContent+t('。此后修改的设置会丢失，网络可能短暂中断。',' • Later changes will be lost. Connectivity may be interrupted.'))===null)return
        await api('system/snapshots/'+encodeURIComponent(sel.value)+'/restore',{})
        notice(t('已恢复设置，请稍后刷新。','Settings restored. Refresh in a moment.'))
      }))
    })
  ])
  for(const el of [version,wan,dns])if(el.textContent==='…')el.textContent=unknown
}
start().catch(e=>notice(e.message,true))
