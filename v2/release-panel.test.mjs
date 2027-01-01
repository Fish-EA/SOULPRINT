import test from 'node:test'
import assert from 'node:assert/strict'
import {CookieJar,JSDOM,VirtualConsole} from 'jsdom'
import {rig} from './release-fixture.mjs'
const wait=(t,p)=>t.waitFor(()=>assert.ok(p()),{interval:12,timeout:6000})

async function dashboard(t,opts={}){
 opts.cookiesBlocked=true
 const x=await rig(t,opts),p=await x.open()
 await p.send();await p.verify(x.outbox[0])
 await wait(t,()=>p.el('profileStatus')?.textContent==='暂无档案'&&p.el('summary').textContent)
 const admin=(url,body)=>p.w.fetch(url,{method:'POST',body:JSON.stringify(body)})
 return {...p,...x,admin}
}
async function invite(t,x,url,mode='keep',jar=new CookieJar()){
 const res=await x.dispatch(url,{})
 assert.equal(res.status,200)
 const errors=[],calls=[]
 const vc=new VirtualConsole().on('jsdomError',e=>errors.push(e.message))
 const {window:w}=new JSDOM(await res.text(),{url,cookieJar:jar,runScripts:'dangerously',virtualConsole:vc,beforeParse(w){
  w.HTMLElement.prototype.scrollIntoView=()=>{}
  w.scrollTo=()=>{}
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))}
  w.fetch=async(path,opts)=>{
   assert.equal(new URL(path,url).href,url)
   const body=JSON.parse(opts.body)
   const cookie=jar.getCookieStringSync(url)
   const r=await x.dispatch(url,{method:'POST',headers:{origin:new URL(url).origin,cookie},body:opts.body})
   const set=r.headers.get('Set-Cookie')
   if(set&&mode==='keep')jar.setCookieSync(set,url)
   calls.push(body.action)
   if(mode==='drop')throw new TypeError('模拟首次中断')
   return r
  }
 }})
 t.after(()=>{w.close();assert.deepEqual(errors,[])})
 const el=s=>w.document.querySelector(s)
 el('#begin').click()
 await wait(t,()=>el('.nav-next')||el('#msg').textContent)
 return {w,el,calls,jar}
}
test('a dropped start or blocked device cookie leaves a new link unbound and the original device can return',async t=>{
 const x=await dashboard(t)
 assert.equal((await x.admin('/save',{capacity:40,traffic:18})).status,200)
 const {url}=await (await x.admin('/people',{action:'create',note:'试填',quick:true})).json()
 const person=()=>x.query('SELECT device FROM people')
 const first=await invite(t,x,url,'drop')
 assert.match(first.el('#msg').textContent,/暂时无法连接/)
 assert.equal((await person()).device,null)
 const blocked=await invite(t,x,url,'block')
 assert.deepEqual(blocked.calls,['start','start'])
 assert.match(blocked.el('#msg').textContent,/没有绑定链接/)
 assert.equal((await person()).device,null)
 const ok=await invite(t,x,url)
 assert.ok(ok.el('#input-name'))
 assert.deepEqual(ok.calls,['start','start'])
 const saved=await person()
 assert.ok(saved.device)
 const other=await invite(t,x,url)
 assert.match(other.el('#msg').textContent,/已绑定其他设备/)
 assert.equal((await person()).device,saved.device)
 const resumed=await invite(t,x,url,'keep',ok.jar)
 assert.deepEqual(resumed.calls,['start'])
 assert.ok(resumed.el('#input-name'))
 assert.equal((await x.query('SELECT count(*) n FROM revisions')).n,0)
})
test('empty chapters in a shortened invitation do not leave gaps in chapter numbers',async t=>{
 const x=await dashboard(t)
 await x.admin('/save',{capacity:100,traffic:30})
 const {url}=await (await x.admin('/people',{action:'create',note:'只留首尾'})).json()
 await x.query("UPDATE people SET items=json_array(json_extract(items,'$[0]'),json_extract(items,'$[#-1]')) RETURNING id")
 const p=await invite(t,x,url)
 assert.match(p.el('.chapter-head-copy').textContent,/CHAPTER 01 . 02/)
 p.el('.nav-next').click()
 assert.match(p.el('.chapter-head-copy').textContent,/CHAPTER 02 . 02/)
})
test('new profile in a page-only login is created once, list refresh preserves existing drafts and expiry is announced',async t=>{
 const x=await dashboard(t)
 const {el,w}=x
 el('nickname').value='手机试填'
 el('photos').checked=false
 el('allowchat').checked=true
 el('create').click();el('create').click()
 await wait(t,()=>!el('create').disabled)
 assert.equal(el('profileStatus').textContent,'共 1 份档案')
 assert.equal((await x.query('SELECT count(*) n FROM people')).n,1)
 assert.equal((await x.query('SELECT count(*) n FROM photo_off')).n,1)
 assert.equal((await x.query('SELECT count(*) n FROM chat_enabled')).n,1)
 assert.ok(!el('linkout').hidden&&el('address').value.startsWith('https://self.example.test/s/'))
 const card=el('profiles').firstElementChild
 const editor=w.document.createElement('textarea')
 editor.value='保留中的草稿';card.append(editor)
 await x.admin('/people',{action:'create',note:'第二份'})
 el('refreshProfiles').click()
 await wait(t,()=>!el('refreshProfiles').disabled)
 assert.equal(el('profiles').lastElementChild,card)
 assert.equal(editor.isConnected,true)
 assert.equal(editor.value,'保留中的草稿')
 await x.query('UPDATE login_sessions SET expires=0 RETURNING expires')
 el('refreshProfiles').click()
 await wait(t,()=>!el('refreshProfiles').disabled)
 assert.match(el('profileStatus').textContent,/登录已失效/)
 assert.equal(el('expiredLogin').hidden,false)
 assert.equal(el('expiredLogin').querySelector('a').getAttribute('href'),'/')
 assert.equal(editor.value,'保留中的草稿')
 assert.equal(editor.isConnected,true)
})
test('quota edit distinguishes saved thresholds from failed usage sync without resetting newer input',async t=>{
 const opts={syncFails:true},x=await dashboard(t,opts)
 const {el,w}=x
 assert.match(el('summary').textContent,/先设置额度/)
 const set=(id,value)=>{el(id).value=value;el(id).dispatchEvent(new w.Event('input'))}
 set('cap','38');set('flow','20')
 el('quotaSave').click();el('quotaSave').click()
 set('cap','41')
 await wait(t,()=>!el('quotaSave').disabled)
 assert.match(el('quotaStatus').textContent,/额度已保存.*同步失败/)
 assert.equal(el('cap').value,'41')
 assert.equal(x.events.filter(([p])=>p==='/save').length,1)
 assert.equal((await x.query('SELECT capacity FROM quota')).capacity,38)
 assert.match(el('summary').textContent,/前台额度检查 已暂停/)
 el('refresh').click()
 await wait(t,()=>!el('refresh').disabled)
 assert.match(el('quotaStatus').textContent,/同步失败/)
 opts.syncFails=false
 el('refresh').click()
 await wait(t,()=>!el('refresh').disabled)
 assert.equal(el('cap').value,'41')
 assert.match(el('summary').textContent,/总容量 38 GiB.*已用 2\.0+/)
 assert.match(el('summary').textContent,/前台额度检查 通过/)
 set('flow','')
 el('quotaForm').dispatchEvent(new w.Event('submit',{cancelable:true}))
 assert.match(el('quotaStatus').textContent,/完整填写/)
 assert.equal(x.events.filter(([p])=>p==='/save').length,1)
})
test('review only offers speakers with a name and real content, then confirms a valid speaker',async t=>{
 const x=await dashboard(t)
 await x.admin('/people',{action:'create',note:'历史发言'})
 const text='未知：内容\n空白：    \n甲：有效内容\n乙:另一句'
 const answers=JSON.stringify({_chat:{text,target:'未知'},name:'小林'})
 await x.query("INSERT INTO revisions(person,stamp,answers) SELECT id,1000,'"+answers+"' FROM people RETURNING seq")
 x.el('refreshProfiles').click()
 await wait(t,()=>!x.el('refreshProfiles').disabled)
 const card=x.el('profiles').firstElementChild
 const button=s=>[...card.querySelectorAll('button')].find(x=>x.textContent===s)
 button('查看答卷').click()
 const select=()=>card.querySelector('select[aria-label="聊天中的本人"]')
 await wait(t,()=>select())
 assert.deepEqual(Array.from(select().options,s=>s.value),['','甲','乙'])
 assert.ok(button('确认本人').disabled)
 select().value='甲';select().onchange()
 button('确认本人').click()
 await wait(t,()=>button('已确认本人'))
 assert.equal((await x.query('SELECT target FROM speaker_review')).target,'甲')
})

// Keep both form sizes open while the owner stays in a cookie-free dashboard.
// Only synthetic answers and the delivery of the first receipt are simulated.
test('one owner page can issue both questionnaires, inspect lost receipts and read only the intended revisions after an edit',async t=>{
 const x=await dashboard(t)
 assert.ok((await x.admin('/save',{capacity:50,traffic:30})).ok)
 const {el}=x
 const profiles=[]
 const refresh=async()=>{
  el('refreshProfiles').click()
  await wait(t,()=>!el('refreshProfiles').disabled)
 }
 for(const [mode,size] of [['quick',52],['deep',204]]){
  const note='内部测试备注'+size
  el('nickname').value=note
  el('edition').value=mode
  el('create').click()
  await wait(t,()=>!el('create').disabled)
  const card=el('profiles').firstElementChild
  assert.ok(card.querySelector('strong').textContent.includes(note))
  const url=el('address').value
  const attempts=[]
  const dispatch=async(target,opts)=>{
   const r=await x.dispatch(target,opts)
   if(!r.ok||opts.method!=='POST')return r
   const data=JSON.parse(opts.body)
   if(data.action==='start'){
    const body=await r.json()
    if(body.checkDevice)return Response.json(body,{headers:r.headers})
    assert.equal(body.items.length,size)
    assert.ok(!JSON.stringify(body).includes(note))
    body.answers=Object.fromEntries(body.items.filter(q=>q.id!=='name').map(q=>[
     q.id,q.type==='textarea'?'模拟回答':q.type==='scale'?3:q.type==='single'?q.options[0]:[q.options[0]]
    ]))
    return Response.json(body,{headers:r.headers})
   }
   if(data.action==='submit'){
    assert.deepEqual(await r.json(),{ok:true})
    attempts.push(data.request)
    if(attempts.length===1)throw new TypeError('答卷已保存，模拟丢回执')
    return Response.json({ok:true})
   }
   return r
  }
  const page=await invite(t,{dispatch},url)
  assert.equal(page.el('#msg').textContent,'')
  const issue=name=>{
   const field=page.el('#input-name')
   field.value=name
   field.dispatchEvent(new page.w.Event('input',{bubbles:true}))
   assert.equal(page.el('#progress-pct').textContent,'100%')
   page.el('[data-index="6"]').click()
   page.el('.nav-next').click()
  }
  const verifyHistory=async names=>{
   await refresh()
   assert.ok(card.isConnected)
   assert.ok(card.querySelector('strong').textContent.includes(note+' · 已绑定 · '+names.length+' 次提交'))
   const button=Array.from(card.querySelectorAll('button')).find(b=>b.textContent==='查看答卷')
   button.click()
   await wait(t,()=>!button.disabled)
   const history=card.querySelectorAll(':scope > div > details')
   assert.equal(history.length,names.length)
   for(const [i,name] of names.entries()){
    assert.equal(history[i].querySelectorAll('p').length,size)
    assert.ok(history[i].textContent.includes(name))
    assert.ok(!history[i].textContent.includes(note))
   }
  }
  const first='初次填写'+size
  issue(first)
  await wait(t,()=>page.el('dialog[open] button'))
  assert.match(page.el('#msg').textContent,/未收到提交确认/)
  await verifyHistory([first])
  const job=()=>x.query("SELECT jobs.token,state,lease FROM jobs JOIN people ON jobs.person=people.id WHERE note='"+note+"'")
  const before=await job()
  assert.equal(before.state,'等待生成')
  page.el('dialog[open] button').click()
  await wait(t,()=>!page.w.history.state?.paperDialog)
  page.el('.nav-next').click()
  await wait(t,()=>page.el('#again'))
  assert.equal(page.el('#msg').textContent,'')
  assert.ok(attempts[0])
  assert.deepEqual(attempts,[attempts[0],attempts[0]])
  assert.deepEqual(await job(),before)
  await verifyHistory([first])
  profiles.push({page,issue,verifyHistory,first,attempts})
 }
 const [short,long]=profiles
 long.page.el('#again').click()
 long.issue('第二次填写204')
 await wait(t,()=>long.page.el('#again'))
 assert.equal(long.attempts.length,3)
 assert.notEqual(long.attempts[1],long.attempts[2])
 await long.verifyHistory(['第二次填写204',long.first])
 await short.verifyHistory([short.first])
 assert.equal((await x.query('SELECT count(*) n FROM revisions')).n,3)
 assert.equal((await x.query('SELECT count(*) n FROM jobs')).n,2)
 assert.equal((await x.query('SELECT count(*) n FROM usage_log')).n,0)
 assert.equal((await x.w.fetch('/login/logout',{method:'POST'})).status,200)
 assert.equal((await x.query('SELECT count(*) n FROM login_sessions')).n,0)
})
