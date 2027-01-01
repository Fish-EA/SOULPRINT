import test from 'node:test'
import assert from 'node:assert/strict'
import {webcrypto} from 'node:crypto'
import {rig,origin} from './release-fixture.mjs'

// The test browser has its own in-memory database. Each navigation creates a fresh
// document. Structured cloning prevents a reference from surviving by accident.
function memoryDatabase(){
 const databases=new Map()
 function open(name){
  const request={}
  queueMicrotask(()=>{
   const fresh=!databases.has(name)
   if(fresh)databases.set(name,new Map())
   const stores=databases.get(name)
   request.result={
    objectStoreNames:{contains:key=>stores.has(key)},
    createObjectStore(key){stores.set(key,new Map())},
    close(){},
    transaction(){
     const tx={objectStore(key){
      const table=stores.get(key)
      if(!table)throw Error('Missing test object store')
      function operation(fn){
       const r={}
       queueMicrotask(()=>{
        r.result=structuredClone(fn())
        r.onsuccess?.({target:r})
       })
       return r
      }
      return {
       get:id=>operation(()=>table.get(id)),
       put:(value,id)=>operation(()=>{table.set(id,structuredClone(value));return id}),
       delete:id=>operation(()=>{table.delete(id)})
      }
     }}
     setImmediate(()=>tx.oncomplete?.())
     return tx
    }
   }
   if(fresh)request.onupgradeneeded?.({target:request})
   request.onsuccess?.({target:request})
  })
  return request
 }
 return {open,current:()=>databases.get('soulprint.admin.v1')?.get('sessions')?.get('current')}
}

const until=(t,predicate)=>t.waitFor(()=>assert.ok(predicate()),{interval:10,timeout:5000})
const ready=p=>p.el('owner-login')?.getAttribute('aria-busy')!=='true'&&p.el('send-code')&&!p.el('send-code').disabled
function checkStorage(p,blocked=false){
 assert.equal(p.w.location.href,origin+'/')
 if(blocked){
  assert.throws(()=>p.w.sessionStorage,{name:'SecurityError'})
  assert.throws(()=>p.w.localStorage,{name:'SecurityError'})
  return
 }
 assert.equal(p.w.sessionStorage.length,0)
 assert.equal(p.w.localStorage.length,0)
}
const count=(x,path)=>x.events.filter(([p])=>p===path).length
const offline=()=>{throw new TypeError('Offline')}
const portal=path=>path==='/login/logout'?new Response('<html>暂时不可用</html>',{headers:{'content-type':'text/html'}}):null

async function browser(t,mode='database'){
 const db=memoryDatabase()
 let state=null,reply,elapsed=0,dbAvailable=true
 const x=await rig(t,{cookiesBlocked:mode!=='cookies',setupWindow(w){
  const crypto=mode==='no-crypto'?{getRandomValues:a=>webcrypto.getRandomValues(a)}:webcrypto
  Object.defineProperty(w,'crypto',{value:crypto})
  w.Date.now=()=>Date.now()+elapsed
  const unavailable=()=>{throw new w.DOMException('Storage unavailable','SecurityError')}
  if(dbAvailable&&mode!=='history'&&mode!=='memory')w.indexedDB=db
  else Object.defineProperty(w,'indexedDB',{get:unavailable})
  if(mode==='memory'){
   for(const name of ['sessionStorage','localStorage'])Object.defineProperty(w,name,{get:unavailable})
   w.history.replaceState=unavailable
  }else if(state)w.history.replaceState(structuredClone(state),'')
  state=null
  const send=w.fetch
  w.fetch=async(path,opts)=>(await reply?.(path))??send(path,opts)
 }})
 const dashboard=p=>until(t,()=>p.el('profiles')&&/暂无档案|共 [0-9]+ 份档案/.test(p.el('profileStatus').textContent)&&p.el('summary').textContent)
 const saved=p=>mode==='history'?p.w.history.state?.soulprintAdmin:db.current()
 const login=async()=>{
  const p=await x.open()
  await until(t,()=>ready(p))
  await p.send()
  assert.equal(x.outbox.length,1)
  await p.verify(x.outbox[0])
  if(mode==='cookies')assert.equal(p.w.landed,true)
  else await dashboard(p)
  checkStorage(p,mode==='memory')
  return p
 }
 const reload=async(p,after=0)=>{
  p.w.dispatchEvent(new p.w.PageTransitionEvent('pagehide'))
  state=structuredClone(p.w.history.state)
  elapsed+=after
  p.w.close()
  return x.open()
 }
 return {...x,login,dashboard,reload,saved,setReply:handler=>{reply=handler},setDatabaseAvailable:available=>{dbAvailable=available}}
}

test('normal browser refresh keeps the existing owner login until explicit logout',async t=>{
 const x=await browser(t,'cookies')
 const p=await x.login()
 assert.ok(!x.saved(p)&&!p.w.history.state?.soulprintAdmin)
 for(let i=0;i<2;i++){
  const page=await (await x.request('/')).text()
  assert.ok(page.includes('id="profiles"'))
  assert.equal((await x.request('/login/status')).status,200)
  assert.equal((await x.request('/quota')).status,200)
 }
 assert.equal(count(x,'/login/verify'),1)
 assert.equal((await x.post('logout',{})).status,200)
 assert.ok((await (await x.request('/')).text()).includes('id="owner-login"'))
 assert.equal((await x.request('/login/status')).status,403)
 assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,0)
 assert.equal(x.outbox.length,1)
})

for(const mode of ['database','history']){
 test('cookie-free '+mode+' restores a working dashboard twice and honors logout',async t=>{
  const x=await browser(t,mode)
  let p=await x.login()
  assert.equal(x.saved(p)?.key?.extractable,false)
  const deadline=x.saved(p).expires
  assert.match(p.el('owner-session-info').textContent,mode==='database'?/此浏览器/:/关闭标签页/)
  if(mode==='history'){
   const other=await x.open()
   await until(t,()=>ready(other))
   assert.equal(other.el('profiles'),null)
  }
  const expiry=(await x.query('SELECT expires FROM login_sessions')).expires
  p.el('nickname').value='虚构档案'
  p.el('create').click()
  await until(t,()=>p.el('profileStatus').textContent==='共 1 份档案')
  for(let i=0;i<2;i++){
   p=await x.reload(p)
   await x.dashboard(p)
   assert.match(p.el('profiles').textContent,/虚构档案/)
   assert.equal(p.el('expiredLogin').hidden,true)
   checkStorage(p)
   assert.equal(x.saved(p).expires,deadline)
   assert.equal((await x.query('SELECT expires FROM login_sessions')).expires,expiry)
   assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,1)
   if(!i){
    p.el('cap').value='38'
    p.el('flow').value='20'
    p.el('quotaSave').click()
    await until(t,()=>!p.el('quotaSave').disabled)
   }
   assert.match(p.el('summary').textContent,/总容量 38 GiB.*已用 2\.0+/)
  }
  assert.equal(count(x,'/save'),1)
  assert.equal((await x.query('SELECT count(*) n FROM people')).n,1)
  p.w.document.querySelector('button.logout').click()
  await until(t,()=>p.w.landed)
  assert.equal(count(x,'/login/logout'),1)
  assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,0)
  assert.ok(!x.saved(p))
  p=await x.reload(p)
  await until(t,()=>ready(p))
  assert.equal(p.el('profiles'),null)
  assert.equal(count(x,'/login/verify'),1)
  assert.equal(x.outbox.length,1)
 })
}

test('an expired login returns to the form without loading private panels or repeating a failed restore',async t=>{
 const x=await browser(t)
 let p=await x.login()
 await x.query('UPDATE login_sessions SET expires=0 RETURNING expires')
 const before=count(x,'/people')
 p=await x.reload(p)
 await until(t,()=>ready(p))
 assert.match(p.status(),/登录已失效/)
 assert.equal(p.el('profiles'),null)
 assert.ok(!x.saved(p))
 const checks=x.checks.length
 p=await x.reload(p)
 await until(t,()=>ready(p))
 assert.deepEqual(x.checks.slice(checks),['anonymous'])
 assert.equal(count(x,'/people'),before)
 assert.equal(x.outbox.length,1)
})

test('a pending restore waits for the server before opening the dashboard or allowing another login',async t=>{
 const x=await browser(t)
 const first=await x.login()
 const gate=Promise.withResolvers()
 let pending=false
 x.setReply(path=>{
  if(path==='/login/status'){pending=true;return gate.promise}
 })
 const p=await x.reload(first)
 await until(t,()=>pending)
 try{
  assert.equal(p.el('owner-login').getAttribute('aria-busy'),'true')
  assert.equal(p.el('send-code').disabled,true)
  assert.equal(p.el('sign-in').disabled,true)
  assert.equal(p.el('profiles'),null)
  p.el('send-code').click()
  p.el('sign-in').click()
 }finally{gate.resolve()}
 await x.dashboard(p)
 assert.equal(count(x,'/login/send'),1)
 assert.equal(count(x,'/login/verify'),1)
 assert.equal(x.outbox.length,1)
})

test('temporary outage during restore permits a retry without another code',async t=>{
 const x=await browser(t)
 let p=await x.login()
 x.setReply(offline)
 p=await x.reload(p)
 await until(t,()=>p.el('retry-login')&&!p.el('retry-login').hidden)
 assert.equal(p.el('profiles'),null)
 assert.ok(x.saved(p))
 x.setReply()
 p.el('retry-login').click()
 await x.dashboard(p)
 assert.equal(count(x,'/login/verify'),1)
 assert.equal(x.outbox.length,1)
})

for(const mode of ['memory','no-crypto']){
 test('cookie-free '+mode+' login explains that refreshing needs another verification',async t=>{
  const x=await browser(t,mode)
  const p=await x.login()
  assert.match(p.el('owner-session-info').textContent,/刷新后需重新验证/)
  assert.ok(!x.saved(p)&&!p.w.history.state?.soulprintAdmin)
  const page=await x.reload(p)
  await until(t,()=>ready(page))
  assert.equal(page.el('profiles'),null)
  assert.equal(x.outbox.length,1)
 })
}

for(const [problem,failure] of [['a disconnection',offline],['a temporary HTML page',portal]]){
 test('logout after '+problem+' can be retried and another tab then reports expiry',async t=>{
  const x=await browser(t)
  const p=await x.login(),other=await x.open()
  await x.dashboard(other)
  const button=p.w.document.querySelector('button.logout')
  x.setReply(failure)
  button.click()
  await until(t,()=>!button.disabled&&/重试/.test(p.el('logoutStatus').textContent))
  assert.ok(x.saved(p))
  assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,1)
  x.setReply()
  button.click()
  button.click()
  await until(t,()=>p.w.landed)
  assert.equal(count(x,'/login/logout'),1)
  assert.ok(!x.saved(p))
  other.el('refreshProfiles').click()
  await until(t,()=>!other.el('expiredLogin').hidden)
  assert.match(other.el('profileStatus').textContent,/登录已失效/)
  const fresh=await x.reload(other)
  await until(t,()=>ready(fresh))
  assert.equal(fresh.el('profiles'),null)
  assert.equal(x.outbox.length,1)
 })
}

test('the browser discards a recovery record after eight hours before contacting the dashboard',async t=>{
 const x=await browser(t)
 const p=await x.login()
 assert.ok(x.saved(p))
 const checks=x.checks.length
 const fresh=await x.reload(p,8*60*60*1000+1)
 await until(t,()=>ready(fresh))
 assert.ok(!x.saved(fresh))
 assert.deepEqual(x.checks.slice(checks),['anonymous'])
 assert.equal(fresh.el('profiles'),null)
 assert.equal(x.outbox.length,1)
})

test('a tab can still reload if a previously working database temporarily becomes unavailable',async t=>{
 const x=await browser(t)
 let p=await x.login()
 assert.equal(x.saved(p)?.key?.extractable,false)
 const expiry=(await x.query('SELECT expires FROM login_sessions')).expires
 const checks=x.checks.length
 for(const available of [false,true]){
  x.setDatabaseAvailable(available)
  p=await x.reload(p)
  await x.dashboard(p)
  checkStorage(p)
  assert.match(p.el('owner-session-info').textContent,available?/此浏览器/:/关闭标签页/)
  assert.equal((await x.query('SELECT expires FROM login_sessions')).expires,expiry)
 }
 assert.deepEqual(x.checks.slice(checks),['page','page'])
 assert.equal(x.outbox.length,1)
 assert.equal(count(x,'/login/verify'),1)
 p.w.document.querySelector('button.logout').click()
 await until(t,()=>p.w.landed)
 assert.ok(!x.saved(p)&&!p.w.history.state?.soulprintAdmin)
 assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,0)
})
