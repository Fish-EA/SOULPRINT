// All mail, cookies and storage here belong to a disposable local test environment.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {CookieJar,JSDOM,VirtualConsole} from 'jsdom'
import worker from './worker.mjs'
const origin='https://admin.example.test'
const env={AUTH_MODE:'email',ADMIN_HOST:'admin.example.test',PUBLIC_HOST:'self.example.test',OWNER:'owner@example.test',LOGIN_SECRET:'mock-only-'.repeat(6),RESEND_API_KEY:'fake',BUCKET:'mock',BITIFUL_TOKEN:'local'}
async function rig(t,options={}){
 const outbox=[],events=[],errors=[],checks=[]
 const onMail=(url,data)=>{
  assert.equal(url,'https://api.resend.com/emails')
  assert.deepEqual(data.to,[env.OWNER])
  outbox.push(data.text.match(/[0-9]{8}/)[0])
 }
 const schema=readFileSync('schema.sql','utf8')
 let dispatch,query
 const usage='https://api.bitiful.com/s4/data/mock/usage'
 const usageReply=ResponseType=>options.syncFails?new ResponseType('',{status:503}):ResponseType.json({total_bytes:2*1073741824})
 
 if(process.env.SOULPRINT_TEST_BUNDLE==='1'){
  const {Miniflare,Response:LocalResponse,convertV4MiniflareOptions}=await import('miniflare')
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:'.wrangler/beta/worker.js',compatibilityDate:'2026-06-01',d1Databases:['DB'],bindings:env,
   outboundService:async req=>{if(req.url===usage)return usageReply(LocalResponse);onMail(req.url,await req.json());return new LocalResponse('{}')}
  }))
  t.after(()=>mf.dispose())
  const db=await mf.getD1Database('DB')
  await db.batch(schema.trim().split(/\n(?=CREATE |INSERT OR IGNORE INTO shot_time)/).map(s=>db.prepare(s)))
  dispatch=(url,opts)=>mf.dispatchFetch(url,opts)
  query=s=>db.prepare(s).first()
 }else{
  const sql=new DatabaseSync(':memory:')
  sql.exec(schema)
  const stmt=(s,args=[])=>{
   const p=sql.prepare(s)
   return {bind:(...a)=>stmt(s,a),run:()=>({meta:p.run(...args)}),first:()=>p.get(...args)??null,all:()=>({results:p.all(...args)})}
  }
  const DB={prepare:stmt,batch:rows=>{
   sql.exec('BEGIN')
   try{const data=rows.map(x=>x.run());sql.exec('COMMIT');return data}
   catch(err){sql.exec('ROLLBACK');throw err}
  }}
  const original=global.fetch
  global.fetch=async(url,o)=>{if(url===usage)return usageReply(Response);onMail(url,JSON.parse(o.body));return Response.json({})}
  t.after(()=>{global.fetch=original;sql.close()})
  dispatch=(url,opts)=>worker.fetch(new Request(url,opts),{...env,DB})
  query=s=>stmt(s).first()
 }
 const jar=new CookieJar()
 const request=async(path,ops={})=>{
  const url=origin+path
  const headers=Object.fromEntries(new Headers(ops.headers))
  if(ops.method==='POST')headers.origin=origin
  if(ops.credentials!=='omit')headers.cookie=jar.getCookieStringSync(url)
  if(path==='/login/status')checks.push(headers['x-soulprint-session']?'page':headers.cookie?.includes('__Host-sp-session=')?'cookie':'anonymous')
  const r=await dispatch(url,{method:ops.method||'GET',headers,body:ops.body})
  const cookie=r.headers.get('set-cookie')
  if(cookie&&!options.cookiesBlocked&&!(options.rejectSession&&cookie.startsWith('__Host-sp-session='))){
   assert.ok(cookie.includes('HttpOnly; Secure; SameSite=Strict'))
   jar.setCookieSync(cookie,url)
  }
  events.push([path,r.status])
  if(path==='/login/verify'&&options.drop&&r.ok){options.drop=false;throw new TypeError('模拟断线')}
  return r
 }
 const post=(path,body)=>request('/login/'+path,{method:'POST',body:JSON.stringify(body)})
 const open=async({omitNavigationCookie=false}={})=>{
  const res=await request('/',omitNavigationCookie?{credentials:'omit'}:{})
  const source=await res.text()
  assert.ok(source.includes('id="owner-login"'))
  assert.ok(!source.includes('模拟验证码'))
  const html=source.replace(/location\.replace\(['"]\/['"]\)/g,'window.landed=true')
  assert.notEqual(html,source)
  const vc=new VirtualConsole()
  vc.on('jsdomError',e=>errors.push(e.name))
  const d=new JSDOM(html,{url:origin+'/',cookieJar:jar,virtualConsole:vc,runScripts:'dangerously',beforeParse(w){
   w.scrollTo=()=>{}
   w.fetch=async(path,ops)=>{
    assert.equal(ops.credentials,new Headers(ops.headers).has('X-Soulprint-Session')?'omit':'same-origin')
    assert.equal(ops.redirect,'error')
    assert.equal(ops.cache,'no-store')
    const response=await request(path,ops)
    if(path==='/'&&response.headers.get('content-type')?.includes('text/html')){
     // JSDOM cannot navigate. Keep the actual click and network operation,
     // then record the final redirect on the test window.
     const body=(await response.text()).replace(/location\.replace\(['"]\/['"]\)/g,'window.landed=true')
     return new Response(body,{status:response.status,headers:response.headers})
    }
    return response
   }
   options.setupWindow?.(w)
  }})
  const w=d.window,el=id=>w.document.getElementById(id)
  t.after(()=>{w.close();assert.deepEqual(errors,[])})
  const send=async()=>{
   await t.waitFor(()=>assert.notEqual(el('owner-login')?.getAttribute('aria-busy'),'true'),{interval:10,timeout:5000})
   el('owner-email').value=env.OWNER
   el('send-code').click()
   await t.waitFor(()=>assert.ok(!el('sign-in').disabled),{interval:10,timeout:5000})
  }
  const verify=async(code,twice=false)=>{
   el('owner-pin').value=code
   el('owner-pin').dispatchEvent(new w.Event('input',{bubbles:true}))
   el('sign-in').click()
   if(twice)el('sign-in').click()
   await t.waitFor(()=>assert.ok(w.landed||el('profiles')||el('sign-in')&&!el('sign-in').disabled),{interval:10,timeout:5000})
  }
  return {w,el,send,verify,status:()=>el('login-message').textContent}
 }
 return {query,post,open,events,outbox,request,dispatch,checks}
}
export {rig,origin,env}
