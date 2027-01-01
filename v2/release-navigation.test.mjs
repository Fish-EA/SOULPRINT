import test from 'node:test'
import assert from 'node:assert/strict'
import {webcrypto} from 'node:crypto'
import {rig,origin} from './release-fixture.mjs'

const wait=(t,check)=>t.waitFor(()=>assert.ok(check()),{interval:10,timeout:6000})
const dashboard=(t,p)=>wait(t,()=>p.el('profileStatus')?.textContent==='暂无档案'&&p.el('summary')?.textContent)
async function signIn(x){
 const p=await x.open()
 await p.send()
 assert.equal(x.outbox.length,1)
 await p.verify(x.outbox[0])
 return p
}
function oneSignIn(x){
 assert.equal(x.outbox.length,1)
 assert.equal(x.events.filter(([path])=>path==='/login/verify').length,1)
}

test('a navigation without the cookie recovers an existing same-origin cookie session',async t=>{
 const x=await rig(t)
 const first=await signIn(x)
 assert.ok(first.w.landed)
 first.w.close()
 // Only the top-level navigation lacks cookies. Requests made by this new
 // document use the same cookie jar, just as on a direct same-site revisit.
 const start=x.events.length
 const p=await x.open({omitNavigationCookie:true})
 await dashboard(t,p)
 assert.ok(x.events.slice(start).some(([path,status])=>path==='/login/status'&&status===200))
 assert.equal(p.w.location.href,origin+'/')
 assert.equal(p.el('owner-login'),null)
 assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,1)
 p.w.document.querySelector('button.logout').click()
 await wait(t,()=>p.w.landed)
 assert.equal((await x.request('/login/status')).status,403)
 assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,0)
 oneSignIn(x)
})

// Re-create the document, carrying only this tab's structured history entry.
// IndexedDB is unavailable. No application variables survive the navigation.
async function historyTab(t,{legacy=false,intercept}={}){
 let state
 const x=await rig(t,{cookiesBlocked:true,setupWindow(w){
  const crypto=legacy?{subtle:webcrypto.subtle,getRandomValues:v=>webcrypto.getRandomValues(v)}:webcrypto
  Object.defineProperty(w,'crypto',{value:crypto})
  Object.defineProperty(w,'indexedDB',{get(){throw new w.DOMException('Storage unavailable','SecurityError')}})
  if(state){
   w.history.replaceState(structuredClone(state),'')
   const send=w.fetch
   w.fetch=async(path,opts)=>{
    if(path==='/login/status'&&new Headers(opts.headers).has('X-Soulprint-Session'))await intercept?.()
    return send(path,opts)
   }
  }
 }})
 const first=await signIn(x)
 await dashboard(t,first)
 first.w.dispatchEvent(new first.w.PageTransitionEvent('pagehide'))
 state=structuredClone(first.w.history.state)
 first.w.close()
 assert.equal(state?.soulprintAdmin?.key?.extractable,false)
 return {x,page:await x.open()}
}

test('without randomUUID a cookie-free browser can still restore this tab using Web Crypto',async t=>{
 const {x,page}=await historyTab(t,{legacy:true})
 await dashboard(t,page)
 assert.equal(page.w.location.href,origin+'/')
 assert.equal(page.w.localStorage.length,0)
 assert.equal(page.w.sessionStorage.length,0)
 oneSignIn(x)
})

function visible(w,el){
 if(!el)return false
 for(let node=el;node;node=node.parentElement){
  const css=w.getComputedStyle(node)
  if(node.hidden||css.display==='none'||css.visibility==='hidden'||css.opacity==='0')return false
 }
 return true
}
test('a slow session check shows neither the login fields nor private panels until it finishes',async t=>{
 const gate=Promise.withResolvers()
 let pending=false
 const {x,page}=await historyTab(t,{intercept:()=>{pending=true;return gate.promise}})
 try{
  await wait(t,()=>pending)
  assert.equal(page.el('profiles'),null)
  assert.ok(visible(page.w,page.el('restore-status')))
  assert.match(page.el('restore-status').textContent,/恢复/)
  for(const id of ['login-heading','instructions','safety','owner-email','owner-pin','send-code','sign-in']){
   assert.equal(visible(page.w,page.el(id)),false,id+' visible during restore')
  }
 }finally{gate.resolve()}
 await dashboard(t,page)
 oneSignIn(x)
})

test('a WebView without AbortSignal.timeout can load profiles and use the logout button',async t=>{
 const x=await rig(t,{cookiesBlocked:true,setupWindow(w){
  Object.defineProperty(w.AbortSignal,'timeout',{value:undefined,configurable:true,writable:true})
 }})
 const page=await signIn(x)
 await wait(t,()=>page.el('profileStatus')?.textContent&&!page.el('refreshProfiles').disabled)
 const button=page.w.document.querySelector('button.logout')
 button.click()
 await wait(t,()=>page.w.landed||!button.disabled)
 assert.equal(x.events.filter(([p,s])=>p==='/people'&&s===200).length,1)
 assert.equal(x.events.filter(([p,s])=>p==='/login/logout'&&s===200).length,1)
 assert.equal(page.w.landed,true)
 assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,0)
 oneSignIn(x)
})
