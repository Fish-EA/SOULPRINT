// Recheck service state without navigating away from the browser draft.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM,VirtualConsole} from 'jsdom'
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8')
const active=()=>Response.json({paused:false,site:{name:'练习站点'},remaining:40})
const paused=()=>Response.json({paused:true})
const lost=()=>{throw new TypeError('offline')}
async function page(t,initial=active){
 const errors=[],requests=[]
 const dom=new JSDOM(read('public/index.html'),{url:'https://local.invalid/',runScripts:'outside-only',virtualConsole:new VirtualConsole().on('jsdomError',err=>errors.push(err.message))})
 const w=dom.window,d=w.document,el=s=>d.querySelector(s)
 const until=fn=>t.waitFor(()=>assert.ok(fn()),{interval:10,timeout:3000})
 w.scrollTo=()=>{}
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))}
 w.localStorage.setItem('soulprint.consent.v1','yes')
 let reply=initial,poll
 w.fetch=async (url,options)=>{
  requests.push(url)
  assert.equal(url,'/availability')
  assert.equal(options.cache,'no-store')
  return reply()
 }
 w.setInterval=(callback,ms)=>{if(ms===60000)poll=callback}
 const scripts=Array.from(d.querySelectorAll('script[src]'),s=>read('public/'+s.getAttribute('src').slice(2)))
 w.eval(scripts.join('\n;'))
 t.after(()=>{w.close();assert.deepEqual(errors,[]);assert.ok(requests.every(x=>x==='/availability'))})
 await until(()=>el('[data-action="start"]')||el('#stop').open)
 return {w,d,el,until,requests,poll,setReply:r=>{reply=r}}
}
test('temporary outage keeps unsaved answers, selected speaker and chat through automatic and manual rechecks',async t=>{
 const {w,el,until,poll,setReply}=await page(t)
 w.Storage.prototype.setItem=()=>{throw Error('storage disabled')}
 el('[data-action="start"]').click()
 const name=el('#input-name'),chat=el('.assist textarea'),who=el('.assist select')
 name.value='临时昵称'
 name.dispatchEvent(new w.Event('input',{bubbles:true}))
 chat.value='小安：今天休息\n阿青：好'
 chat.dispatchEvent(new w.Event('input',{bubbles:true}))
 who.value='小安'
 const stop=el('#stop')
 setReply(lost)
 await poll()
 assert.equal(stop.open,true)
 assert.equal(stop.dispatchEvent(new w.Event('cancel',{cancelable:true})),false)
 setReply(paused)
 await poll()
 assert.equal(stop.open,true)
 setReply(active)
 await poll()
 assert.equal(stop.open,false)
 setReply(lost)
 await poll()
 assert.equal(stop.open,true)
 setReply(active)
 el('#stop button').click()
 await until(()=>!stop.open)
 assert.equal(el('#input-name'),name)
 assert.equal(name.value,'临时昵称')
 assert.equal(el('.assist textarea'),chat)
 assert.equal(chat.value,'小安：今天休息\n阿青：好')
 assert.equal(who.value,'小安')
 assert.match(el('#save-status').textContent,/未保存/)
})
test('initial outage blocks startup until the service confirms it is open, without reloading',async t=>{
 const {el,poll,until,setReply,requests}=await page(t,lost)
 const stop=el('#stop')
 assert.equal(stop.open,true)
 assert.equal(el('[data-action="start"]'),null)
 for(const response of [paused,()=>Response.json({paused:false},{status:503}),()=>new Response('offline')]){
  setReply(response)
  await poll()
  assert.equal(stop.open,true)
  assert.equal(el('[data-action="start"]'),null)
 }
 let resume
 setReply(()=>new Promise(resolve=>{resume=resolve}))
 const count=requests.length
 el('#stop button').click()
 el('#stop button').click()
 const timed=poll()
 assert.equal(requests.length,count+1)
 assert.equal(stop.open,true)
 assert.equal(el('#stop button').disabled,true)
 resume(active())
 await timed
 await until(()=>el('[data-action="start"]'))
 assert.equal(stop.open,false)
 assert.match(el('.brand-word').textContent,/练习站点/)
 setReply(active)
 await poll()
 assert.equal(el('#stop button').disabled,false)
})
test('single-file preview uses simulated availability and opens offline',async t=>{
 const errors=[]
 const dom=new JSDOM(read('../SOULPRINT-前台预览版.html'),{url:'file:///preview.html',runScripts:'dangerously',virtualConsole:new VirtualConsole().on('jsdomError',err=>errors.push(err.message)),beforeParse(w){
  w.fetch=async()=>{errors.push('unexpected network');throw Error()}
 }})
 t.after(()=>{dom.window.close();assert.deepEqual(errors,[])})
 const doc=dom.window.document
 await t.waitFor(()=>assert.ok(doc.querySelector('[data-action="start"]')),{interval:10,timeout:3000})
 assert.equal(doc.querySelector('#stop').open,false)
 assert.equal(doc.querySelector('.storage-scale').getAttribute('aria-valuenow'),'30')
 assert.equal(doc.querySelector('script[src]'),null)
})
