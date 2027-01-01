import {theme} from './theme.mjs'

// Browser support varies. The server remains the sole authority for session
// validity. A reload never creates a new session or extends the original one.
function browserLogin(){
 const maxAge=8*60*60*1000
 function database(action,record){
  return new Promise((resolve,reject)=>{
   let db,tx,finished=false,value
   const end=ok=>{
    if(finished)return
    finished=true
    clearTimeout(timer)
    db?.close()
    if(ok)resolve(value)
    else reject(Error('浏览器存储不可用'))
   }
   const timer=setTimeout(()=>{try{tx?.abort()}catch{}end(false)},1800)
   try{
    const open=indexedDB.open('soulprint.admin.v1',1)
    open.onerror=open.onblocked=()=>end(false)
    open.onupgradeneeded=()=>{
     if(!open.result.objectStoreNames.contains('sessions'))open.result.createObjectStore('sessions')
    }
    open.onsuccess=()=>{
     db=open.result
     if(finished){db.close();return}
     try{
      db.onversionchange=()=>db.close()
      tx=db.transaction('sessions',action==='get'?'readonly':'readwrite')
      const store=tx.objectStore('sessions')
      tx.onabort=tx.onerror=()=>end(false)
      tx.oncomplete=()=>end(true)
      if(action==='put')store.put(record,'current')
      else{
       const read=store.get('current')
       read.onsuccess=()=>{
        value=read.result
        // Logging out an older tab must not delete a later sign-in.
        if(action==='delete'&&value&&value.id===record.id)store.delete('current')
       }
      }
     }catch{end(false)}
    }
   }catch{end(false)}
  })
 }
 function inTab(){try{return history.state?.soulprintAdmin}catch{return null}}
 function forgetTab(id){
  try{
   if(!inTab()||inTab().id!==id)return
   const next={...history.state}
   delete next.soulprintAdmin
   history.replaceState(next,'')
  }catch{}
 }
 async function clear(record){
  if(!record?.id)return
  forgetTab(record.id)
  try{await database('delete',record)}catch{}
 }
 async function unlock(record){
  if(!record||typeof record.id!=='string'||!Number.isFinite(record.expires)||
     record.expires<=Date.now()||record.expires>Date.now()+maxAge+60000||
     record.key?.extractable!==false||record.key.algorithm?.name!=='AES-GCM')return ''
  const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv},record.key,record.data)
  if(bytes.byteLength!==72)return ''
  const value=String.fromCharCode(...new Uint8Array(bytes))
  return /^[0-9a-f-]{72}$/.test(value)?value:''
 }
 async function read(){
  // In a browser with no database access a history entry may still survive a
  // normal reload. Never put a mailbox, code or raw session in browser history.
  const tab=inTab()
  let device
  try{device=await database('get')}catch{}
  // Some browsers allow a write followed by a read, but lose the database
  // when the page is reloaded. Keep the tab's copy available in that case.
  for(const [record,mode] of [[device,'device'],[tab,'tab']]){
   if(!record)continue
   let session=''
   try{session=await unlock(record)}catch{}
   if(session)return {record,session,mode}
   if(mode==='tab')forgetTab(record.id)
   else try{await database('delete',record)}catch{}
  }
  return null
 }
 async function save(session){
  try{
   const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
   const iv=crypto.getRandomValues(new Uint8Array(12))
   const bytes=Uint8Array.from(session,c=>c.charCodeAt(0))
   const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes)
   const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
   const record={id,expires:Date.now()+maxAge,key,iv,data}
   let onDevice=false
   try{
    await database('put',record)
    const saved=await database('get')
    onDevice=saved?.id===record.id&&await unlock(saved)===session
   }catch{}
   forgetTab(inTab()?.id)
   try{
    history.replaceState({...history.state,soulprintAdmin:record},'')
    if(await unlock(inTab())===session)return {record,mode:onDevice?'device':'tab'}
   }catch{}
   forgetTab(record.id)
   if(onDevice)return {record,mode:'device'}
  }catch{}
  return {mode:'memory'}
 }
 return {read,save,clear}
}

// Kept self-contained so the shipped login page and the offline exercise use
// the same form, input normalization, busy state and acknowledgement checks.
function loginClient(request,enter,acceptNotice,store){
 const el=id=>document.getElementById(id)
 const form=el('owner-login'),mail=el('owner-email'),pin=el('owner-pin')
 const send=el('send-code'),submit=el('sign-in'),edit=el('change-email'),message=el('login-message')
 const storeKey='soulprint.login.form.v1'
 let challenge=null,emailAtSend='',pageForm='',pageSession='',busy=false,uncertain=false,completed=false,timer
 let preferPage=false,lastSend=0
 // Only a form identifier and time survive a reload. Neither is sufficient
 // without the browser cookie. Never store the mailbox, code or session here.
 try{
  const state=JSON.parse(sessionStorage.getItem(storeKey))
  if(/^[a-f0-9]{32}$/.test(state?.flow)&&Number.isFinite(state.at)&&Date.now()-state.at<300000)challenge=state
 }catch{}
 function remember(state){
  challenge=state
  try{if(state&&!pageForm)sessionStorage.setItem(storeKey,JSON.stringify(state));else sessionStorage.removeItem(storeKey)}catch{}
 }
 const digits=value=>value.replace(/[０-９]/g,c=>String(c.charCodeAt(0)-65296)).replace(/[\s\u200b-\u200d\ufeff]/gu,'')
 function paint(){
  clearTimeout(timer)
  const sentAt=challenge?.at||lastSend
  const left=sentAt?Math.max(0,60-Math.floor((Date.now()-sentAt)/1000)):0
  send.disabled=busy||completed||left>0
  send.textContent=left?left+' 秒后重发':challenge?'重新发送':'发送验证码'
  submit.disabled=busy||completed
  submit.textContent=uncertain?'检查登录状态':'登录'
  mail.readOnly=busy||!!emailAtSend||mail.hasAttribute('data-fixed')
  pin.readOnly=busy||completed
  edit.hidden=!emailAtSend||mail.hasAttribute('data-fixed')
  edit.disabled=busy||completed
  if(left&&!completed)timer=setTimeout(paint,1000)
 }
 const tell=(text,failed=false)=>{message.textContent=text;message.classList.toggle('failed',failed)}
 const fallback='连接中断，请检查网络后重试。'
 async function finish(){
  const result=await request('status',null,'',pageSession)
  if(!result.ok||result.text!=='已登录')return false
  tell('验证成功，正在进入后台…')
  if(!pageSession&&cached){await store.clear(cached.record);cached=null}
  await enter(pageSession,store)
  cached=null
  completed=true
  remember(null)
  pageForm=pageSession=''
  pin.value=''
  return true
 }
 function reset(){
  emailAtSend=pageForm=pageSession=''
  uncertain=false
  pin.value=''
  remember(null)
 }
 function invalid(text,field){
  tell(text,true)
  field.focus()
 }
 async function run(sending){
  if(busy||completed)return
  const email=emailAtSend||mail.value.trim()
  if(!emailAtSend){
   mail.value=email
   if(!email||!mail.validity.valid)return invalid('请填写完整的站主邮箱。',mail)
  }
  const code=digits(pin.value)
  if(!sending&&!uncertain){
   if(!challenge)return invalid('请先在本页发送验证码，再回到本页输入。',send)
   if(!/^[0-9]{8}$/.test(code))return invalid('请填写完整的 8 位数字验证码。',pin)
  }
  if(sending&&send.disabled)return
  busy=true;paint()
  let submitted=false
  try{
   if(!sending&&uncertain){
    tell('正在确认登录状态…')
    if(await finish())return
    uncertain=false
    tell('尚未登录。请重试本次验证码，如已失效请重新发送。',true)
    return
   }
   if(sending){
    tell('正在检查浏览器…')
    const ready=await request('prepare')
    if(!ready.ok||ready.text!=='已准备')return tell(ready.ok?'登录页面已更新，请刷新后重试。':ready.text,true)
    const flow=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
    const at=Date.now()
    tell('正在发送验证码…')
    const sent=await request('send',{email,flow,pageOnly:preferPage},ready.form)
    if(!sent.ok||sent.text!=='已受理')return tell(sent.ok?'未收到发码确认，请稍后重试。':sent.text,true)
    pageForm=sent.page?ready.form:''
    pageSession=''
    lastSend=at
    retry.hidden=true
    remember({flow,at})
    emailAtSend=email
    pin.value=''
    uncertain=false
    tell(acceptNotice()+(pageForm?' 当前浏览器不保存 Cookie，将使用本页登录。完成验证前请勿刷新或关页。':''))
    return
   }
   tell('正在验证…')
   submitted=true
   const result=await request('verify',{email,code,flow:challenge.flow},pageForm)
   if(!result.ok)return tell(result.text,true)
   if(result.text!=='已登录')return tell('未收到有效登录确认，请重新检查本页。',true)
   pageSession=result.session||''
   if(await finish())return
   preferPage=true
   reset()
   tell('验证码已通过，但浏览器未保留登录 Cookie。请等倒计时结束后重新发码，本次将使用本页登录。',true)
  }catch{
   if(submitted){
    uncertain=true
    if(pageForm&&!pageSession){uncertain=false;return tell('未收到验证结果，请重试。如果验证码已用过，请在本页重新发码。',true)}
    try{if(await finish())return}catch{}
   }
   tell(uncertain?'未收到登录确认。请保留本页，点「检查登录状态」。':fallback,true)
  }finally{
   busy=false;paint()
   if(sending&&emailAtSend&&!completed)pin.focus()
  }
 }
 if(challenge)tell('若刚才在此页发过验证码，请补全站主邮箱并输入本次验证码。')
 pin.oninput=()=>{const value=digits(pin.value);if(value!==pin.value)pin.value=value}
 send.onclick=()=>run(true)
 edit.onclick=()=>{if(!busy&&!completed){reset();paint();tell('请核对邮箱后重新发送验证码。');mail.focus()}}
 form.onsubmit=e=>{e.preventDefault();run(false)}
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)paint()})
 window.addEventListener('pageshow',event=>{if(event.persisted&&form.isConnected){if(completed)location.reload();else paint()}})
 paint()
 const retry=el('retry-login')
 const progress=el('restore-status')
 const heading=el('login-heading')
 const instructions=el('instructions')
 const safety=el('safety')
 let cached=null
 async function resume(){
  if(!store||busy||completed)return
  busy=true
  form.setAttribute('aria-busy','true')
  form.hidden=true
  heading.hidden=instructions.hidden=safety.hidden=true
  progress.hidden=false
  retry.hidden=true
  paint()
  try{
   cached??=await store.read()
   // A top-level navigation can omit a Strict cookie that a same-origin
   // fetch can still send. Check with the server before showing a new form.
   const result=await request('status',null,'',cached?.session)
   if(result.expired){
    if(!cached)return
    await store.clear(cached.record)
    cached=null
    return tell('登录已失效，请重新登录。',true)
   }
   if(!result.ok||result.text!=='已登录')throw Error()
   await enter(cached?.session||'',store,cached||{mode:'cookie'})
   remember(null)
   completed=true
   cached=null
  }catch{
   // Retain the existing recovery record on temporary network or server errors.
   retry.hidden=false
   tell('暂时无法确认登录，请检查网络后点「重试恢复」，也可以重新发码。',true)
  }finally{
   busy=false
   form.removeAttribute('aria-busy')
   progress.hidden=true
   heading.hidden=instructions.hidden=safety.hidden=false
   form.hidden=false
   paint()
  }
 }
 retry.onclick=resume
 if(store)resume()
}
async function loginRequest(action,body,form,session){
 const controller=new AbortController()
 const timer=setTimeout(()=>controller.abort(),18000)
 try{
  const options={method:action==='status'?'GET':'POST',credentials:session?'omit':'same-origin',mode:'same-origin',referrerPolicy:'strict-origin',redirect:'error',cache:'no-store',signal:controller.signal}
  options.headers={}
  if(form)options.headers['X-Soulprint-Form']=form
  if(session)options.headers['X-Soulprint-Session']=session
  if(body){options.headers['Content-Type']='application/json';options.body=JSON.stringify(body)}
  const r=await fetch('/login/'+action,options)
  const type=r.headers.get('Content-Type')||''
  if(!type.toLowerCase().startsWith('text/plain'))throw Error('unexpected response')
  const text=await r.text()
  return {ok:r.ok,expired:r.status===403&&r.headers.get('X-Soulprint-Login')==='required',text:text.slice(0,200),form:r.headers.get('X-Soulprint-Form'),page:r.headers.get('X-Soulprint-Mode')==='page',session:r.headers.get('X-Soulprint-Session')}
 }finally{clearTimeout(timer)}
}
async function enterDashboard(session,store,restored){
 const cookie=restored?.mode==='cookie'
 if(!session&&!cookie){location.replace('/');return}
 // Authorization is sent only to the same-origin dashboard API. Restoring
 // the shell does not create a new session or update the recovery deadline.
 let saved=restored?{mode:restored.mode,record:restored.record}:null
 let ended=false
 const send=window.fetch.bind(window)
 const allowed=new Set(['/','/people','/quota','/save','/sync','/storage-check','/site','/ai','/vault','/studio','/skills','/materials','/archive','/login/status','/login/logout'])
 const pageFetch=async(path,options={})=>{
  if(ended||typeof path!=='string'||!allowed.has(path))throw Error('本页登录已结束，请重新登录')
  const headers=new Headers(options.headers)
  if(!cookie)headers.set('X-Soulprint-Session',session)
  const r=await send(path,{...options,headers,credentials:cookie?'same-origin':'omit',referrerPolicy:'strict-origin',mode:'same-origin',cache:'no-store',redirect:'error'})
  const loggedOut=path==='/login/logout'&&r.ok&&await r.clone().text()==='已退出'
  if(loggedOut||r.status===403&&r.headers.get('X-Soulprint-Login')==='required'){
   ended=true
   session=''
   await store.clear(saved?.record)
   saved=null
  }
  return r
 }
 const response=await pageFetch('/')
 if(!response.ok||!response.headers.get('content-type')?.includes('text/html'))throw Error()
 const content=await response.text()
 const html=new DOMParser().parseFromString(content,'text/html')
 if(!html.body.classList.contains('admin')||!html.querySelector('#profiles'))throw Error()
 saved??=await store.save(session)
 const notice=html.querySelector('#owner-session-info')||document.createElement('p')
 notice.setAttribute('role','status')
 notice.id='owner-session-info'
 notice.textContent=cookie?'登录已恢复 · 使用浏览器 Cookie，最长 8 小时。共用设备请用完退出。'
  :saved.mode==='device'?'登录已保留 · 此浏览器刷新或重新打开后台可继续使用，最长 8 小时。共用设备请用完退出。'
  :saved.mode==='tab'?'本页登录 · 刷新可继续使用，关闭标签页后需重新验证，最长 8 小时。'
  :'本页登录 · 浏览器不允许保存登录信息，刷新后需重新验证。可改用系统浏览器。'
 html.querySelector('.mast').after(notice)
 window.fetch=pageFetch
 document.documentElement.replaceWith(document.adoptNode(html.documentElement))
 for(const old of [...document.querySelectorAll('script')]){
  const script=document.createElement('script')
  script.textContent=old.textContent
  old.replaceWith(script)
 }
 window.addEventListener('pagehide',()=>{
  ended=true;session='';saved=null
  const back=document.createElement('a')
  back.href='/';back.textContent='重新打开后台'
  document.body.replaceChildren(back)
 },{once:true})
 window.scrollTo(0,0)
}
export const loginLayout=`<!doctype html><html lang="zh-CN"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>站主管理 · SOULPRINT</title>${theme}
<style>
body{min-height:96vh;display:grid;align-items:center;margin:0 auto;background:#f6f0e4}
main{width:100%;max-width:430px;margin:5vh auto;padding:clamp(18px,5vw,28px);box-shadow:0 5px 0 #37291e12}
main>small{font:600 12px/1.6 monospace;letter-spacing:.11em;color:#b2391b}
h1{font:700 28px/1.25 Georgia,serif;margin:10px 0}
main p{margin:10px 0;font-size:14px;color:#605546}
label{display:block;font-weight:600;font-size:14px;margin-top:12px}
input,button{margin:4px 0 0;width:100%;font-size:16px}input[readonly]{color:#635548;background:#f6efe2}
#sign-in{margin-top:12px}#login-message{min-height:1.6em;color:#35543b;overflow-wrap:anywhere}
#login-message.failed{color:#a33116}#owner-pin{letter-spacing:.14em}
#change-email{width:auto;min-height:36px;font-size:14px;border:none;background:none;padding:3px 0;color:#9c341a}
#safety{margin:14px 0 0;padding-top:12px;border-top:1px solid #ddd1bc;font-size:13px}
</style><main><small>SOULPRINT 2.0.2　/　站主入口</small><h1 id="login-heading">登录管理后台</h1>
<p id="instructions">验证码只发往已登记的站主邮箱。请在本页完成登录。</p>
<h1 id="restore-status" aria-live=polite hidden>正在恢复登录…</h1>
<form id="owner-login" novalidate>
<label for="owner-email">站主邮箱</label><input id="owner-email" type=email required autocomplete=username autocapitalize=none spellcheck=false>
<button type=button id="send-code" class=secondary>发送验证码</button>
<label for="owner-pin">8 位验证码</label><input id="owner-pin" inputmode=numeric type=text autocomplete=one-time-code required>
<button type=submit id="sign-in">登录</button>
<button id="retry-login" type=button class=secondary hidden>重试恢复</button>
<button id="change-email" type=button hidden>更改邮箱</button>
<p id="login-message" role=status aria-live=polite></p></form>
<p id="safety">验证码 5 分钟内有效，请勿转发。登录最长 8 小时。登录后刷新会自动尝试恢复。共用设备请在使用后退出。</p></main>`
export const loginPage=loginLayout+'<script>function __name(fn){return fn}('+loginClient.toString()+')('+loginRequest.toString()+','+enterDashboard.toString()+',()=>"如邮箱匹配，验证码将发送至站主邮箱。请回到本页填写。",('+browserLogin.toString()+')())<\/script></html>'
export {loginClient}
