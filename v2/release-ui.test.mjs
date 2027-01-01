import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM,VirtualConsole} from 'jsdom'
import bank from './bank.mjs'
import engine from './public/engine.js'
import {survey} from './survey.mjs'
import {aiUI} from './ai-ui.mjs'
import {review} from './review.mjs'
import {studioUI} from './studio-ui.mjs'
import {skillUI} from './skill-ui.mjs'
import {vaultUI} from './vault-ui.mjs'

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const answers=Object.fromEntries(engine.getQuestions('deep').map(q=>[
 q.id,q.type==='textarea'?(q.id==='name'?'小岚':'仅深描可见的虚构补充'):q.type==='scale'?3:q.type==='single'?q.options[0]:[q.options[0]]
]))
const complete=JSON.stringify({name:'小岚',system_prompt:'模拟生成',compact_prompt:'示例',voice_samples:['嗯']})
function page(t,html,init=()=>{},runScripts='outside-only',url='https://local.invalid/'){
 const errors=[]
 const console=new VirtualConsole().on('jsdomError',e=>errors.push(e.message))
 const dom=new JSDOM(html,{url,runScripts,virtualConsole:console,beforeParse(w){
  w.scrollTo=()=>{}
  w.TextDecoder=TextDecoder
  w.HTMLElement.prototype.scrollIntoView=function(){}
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  w.HTMLDialogElement.prototype.close=function(value=''){
   this.open=false;this.returnValue=value;this.dispatchEvent(new w.Event('close'))
  }
  w.fetch=async()=>{errors.push('unexpected network');throw Error('unexpected network')}
  init(w)
 }})
 const w=dom.window,d=w.document
 const el=s=>d.querySelector(s)
 const list=s=>[...d.querySelectorAll(s)]
 const click=s=>{const b=typeof s==='string'?el(s):s;assert.ok(b,String(s));b.click()}
 const type=(s,value,event='input')=>{
  const x=typeof s==='string'?el(s):s
  x.value=value;x.dispatchEvent(new w.Event(event,{bubbles:true}))
 }
 const until=fn=>t.waitFor(()=>assert.ok(fn()),{interval:5,timeout:3000})
 const byText=(tag,label)=>list(tag).find(x=>x.textContent===label)
 t.after(()=>{w.close();assert.deepEqual(errors,[])})
 return {w,d,el,list,click,type,until,byText}
}
async function self(t,{site={},saved,boot,request}={}){
 const sent=[]
 const p=page(t,read('public/index.html'),w=>{
  w.localStorage.setItem('soulprint.consent.v1','yes')
  if(saved)w.localStorage.setItem('soulprint.survey.v1',JSON.stringify({version:1,chapterIndex:6,answers,mode:'quick',...saved}))
  w.fetch=async(url,options)=>{
   if(url==='/availability')return Response.json({paused:false,site})
   const payload=JSON.parse(options.body)
   sent.push({url,payload})
   if(request)return request(url,payload,options)
   return Response.json(url==='/api/self'?{ok:true,text:complete}:{choices:[{message:{content:complete}}]})
  }
  boot?.(w)
 })
 const scripts=p.list('script[src]').map(s=>read('public/'+s.getAttribute('src').slice(2)))
 p.w.eval(scripts.join('\n;'))
 await p.until(()=>p.el('[data-action=start]'))
 return {...p,sent}
}

test('landing and single-file preview open the public project, with no link during a survey',async t=>{
 const {el,click}=await self(t)
 const link=el('.site-footer a')
 assert.equal(link.textContent,'网站代码')
 assert.equal(link.href,'https://github.com/Fish-EA/SOULPRINT')
 assert.equal(link.target,'_blank')
 assert.ok(link.relList.contains('noopener')&&link.relList.contains('noreferrer'))
 const preview=read('../SOULPRINT-前台预览版.html')
 assert.ok(preview.includes(read('public/app.js').replaceAll('</script>','<\\/script>')))
 click('[data-mode=quick]')
 click('[data-action=start]')
 assert.equal(el('.site-footer'),null)
})

test('self-service and invitation banks have the same seven chapters and answer controls',()=>{
 assert.deepEqual(bank,engine.CHAPTERS)
 for(const [mode,count] of [['quick',52],['deep',204]]){
  const qs=engine.getQuestions(mode)
  assert.equal(engine.getChapters(mode).length,7)
  assert.equal(new Set(qs.map(q=>q.id)).size,count)
  assert.deepEqual(qs.filter(q=>q.required).map(q=>q.id),['name'])
  for(const q of qs){
   assert.ok(q.label)
   if(q.options)assert.equal(new Set(q.options).size,q.options.length)
   if(q.type==='multi')assert.ok(q.maxSelect>0&&q.maxSelect<=q.options.length)
   if(q.type==='scale')assert.ok(q.left&&q.right)
  }
 }
})
test('quick export and hosted generation include only the visible 52 answers while the 204-answer device draft survives',async t=>{
 const {w,click,el,until,sent}=await self(t,{site:{hosted:true,own:false},saved:{mode:'deep'}})
 let file
 w.URL.createObjectURL=blob=>{file=blob;return 'blob:fixture'}
 w.HTMLAnchorElement.prototype.click=function(){}
 click('[data-mode=quick]');click('[data-action=start]');click('.nav-next')
 click('[data-action=export-answers]')
 const text=await new Promise(resolve=>{const r=new w.FileReader();r.onload=()=>resolve(r.result);r.readAsText(file)})
 const snapshot=JSON.parse(text)
 const expected=Object.fromEntries(engine.getQuestions('quick').map(q=>[q.id,answers[q.id]]))
 assert.deepEqual(snapshot.answers,expected)
 click('[data-action=generate]')
 await until(()=>el('.result-page'))
 assert.equal(sent.length,1)
 assert.deepEqual(sent[0].payload.answers,expected)
 assert.deepEqual(JSON.parse(w.localStorage.getItem('soulprint.survey.v1')).answers,answers)
})
test('pagehide writes the latest input before debounce, storage failure is visible and recoverable',async t=>{
 const {w,click,el,type}=await self(t)
 click('[data-action=start]')
 type('#input-name','末次输入')
 w.dispatchEvent(new w.Event('pagehide'))
 assert.equal(JSON.parse(w.localStorage.getItem('soulprint.survey.v1')).answers.name,'末次输入')
 const save=w.Storage.prototype.setItem
 w.Storage.prototype.setItem=function(){throw new w.DOMException('full','QuotaExceededError')}
 type('#input-name','仅保留本页')
 w.dispatchEvent(new w.Event('pagehide'))
 assert.match(el('#save-status').textContent,/未保存/)
 assert.equal(el('#input-name').value,'仅保留本页')
 w.Storage.prototype.setItem=save
 type('#input-name','恢复后')
 w.dispatchEvent(new w.Event('pagehide'))
 assert.match(el('#save-status').textContent,/已自动保存/)
 assert.equal(JSON.parse(w.localStorage.getItem('soulprint.survey.v1')).answers.name,'恢复后')
})
test('AI connection test and unsaved edits leave the saved settings alone, changing provider clears the old value',async t=>{
 const {w,click,el,type,until,sent}=await self(t)
 click('[data-action=open-engine]')
 type('#ai-key','fixture-only')
 el('#remember-key').checked=true
 click('#ai-test')
 await until(()=>el('#engine-test-status').classList.contains('success'))
 assert.equal(sent.length,1)
 assert.equal(w.sessionStorage.getItem('soulprint.key.v1'),null)
 assert.equal(w.localStorage.getItem('soulprint.key.v1'),null)
 assert.equal(w.localStorage.getItem('soulprint.ai.v1'),null)
 click('#ai-save')
 await until(()=>!w.history.state?.overlay)
 assert.equal(w.localStorage.getItem('soulprint.key.v1'),'fixture-only')
 click('[data-action=open-engine]')
 type('#ai-preset','gemini','change')
 assert.equal(el('#ai-key').value,'')
 type('#ai-key','unsaved-fixture')
 click('#engine-close')
 await until(()=>!w.history.state?.overlay)
 click('[data-action=open-engine]')
 assert.equal(el('#ai-key').value,'fixture-only')
 assert.equal(w.sessionStorage.getItem('soulprint.key.v1'),'fixture-only')
 assert.equal(el('#ai-preset').value,'deepseek')
})
test('a cancelled source change does not alter generation or silently enable the hosted service',async t=>{
 const {w,el,click,type,until,sent}=await self(t,{site:{hosted:true,own:true},saved:{}})
 click('[data-action=start]');click('.nav-next');click('[data-action=open-engine]')
 type('#ai-base','http://localhost:1234/v1')
 type('#ai-model','local-fixture')
 click('#source-switch')
 assert.equal(el('#engine-fields').hidden,true)
 click('#source-switch')
 assert.equal(el('#ai-model').value,'local-fixture')
 click('#ai-save');await until(()=>!w.history.state?.overlay)
 click('[data-action=open-engine]');click('#source-switch');click('#engine-close')
 await until(()=>!w.history.state?.overlay)
 click('[data-action=generate]');await until(()=>el('.result-page'))
 assert.equal(sent.length,1)
 assert.equal(sent[0].url,'http://localhost:1234/v1/chat/completions')
 assert.ok(!JSON.stringify(sent[0].payload).includes('仅深描可见'))
})
test('a blank budget cannot silently turn off the monthly cap, explicit zero is supported',async t=>{
 const writes=[]
 const {w,el,list,until,byText}=page(t,'<main></main>')
 const usage={calls:0,inp:0,outp:0,cost:0,missing:0}
 w.fetch=async(url,opt)=>{
  const data=JSON.parse(opt.body)
  if(data.action!=='load')writes.push(data)
  return Response.json({providers:[],current:{routes:{},prompts:{},limit:2},month:usage,day:usage,logs:[],history:[],breakdown:[]})
 }
 w.eval('('+aiUI+')(document.querySelector("main"))')
 await until(()=>byText('button','保存任务设置与预算'))
 const field=list('input[type=number]').at(-1)
 field.value=''
 await byText('button','保存任务设置与预算').onclick()
 assert.equal(writes.length,0)
 assert.match(el('[role=status]').textContent,/预算/)
 field.value='0'
 await byText('button','保存任务设置与预算').onclick()
 assert.equal(writes.length,1)
 assert.equal(writes[0].settings.limit,0)
})

function txtFile(input,readFile){
 const file={name:'聊天.txt',size:64,arrayBuffer:readFile}
 Object.defineProperty(input,'files',{value:[file],configurable:true})
 return input.onchange()
}
const bytes=text=>new TextEncoder().encode(text).buffer
test('a failed or pending TXT cannot silently submit previous messages with screenshots enabled',async t=>{
 const sent=[]
 const items=bank.flatMap(c=>c.questions.filter(q=>q.id==='name').map(q=>({...q,chapter:c.title})))
 const {w,el,click,byText,until}=page(t,survey,w=>{
  w.fetch=async(_,o)=>{
   const data=JSON.parse(o.body)
   if(data.action==='start')return Response.json({items,enabled:true,photos:true,answers:{name:'小岚'},chat:{target:'原',text:'原：上次'}})
   sent.push(data);return Response.json({ok:true})
  }
 },'dangerously','https://local.invalid/s/form')
 const warnings=[]
 w.paperMessage=text=>warnings.push(text)
 click('#begin')
 await until(()=>el('.nav-next'))
 const file=el('input[accept*=".txt"]'),chat=el('.assist textarea'),who=el('.assist select')
 let resolve,attempts=0
 const pending=txtFile(file,async()=>++attempts===1?new Promise(done=>{resolve=done}):bytes('新：本次'))
 click('.nav-next')
 assert.equal(sent.length,0)
 assert.equal(chat.disabled,true)
 resolve(new Uint8Array([255]).buffer)
 await pending
 assert.ok(warnings.some(text=>text.includes('读取失败')))
 assert.equal(chat.value,'原：上次')
 assert.equal(who.value,'原')
 click('.nav-next');assert.equal(sent.length,0)
 await byText('button','重试读取 TXT').onclick()
 assert.equal(chat.value,'新：本次')
 assert.equal(who.value,'')
 click('.nav-next');assert.equal(sent.length,0)
 who.value='新';click('.nav-next')
 await until(()=>el('#again'))
 assert.equal(sent.length,1)
 assert.deepEqual(sent[0].chat,{target:'新',text:'新：本次'})
})
test('self-service preserves the previous draft on empty TXT and requires explicit discard before continuing',async t=>{
 const {w,el,click,type,byText,sent}=await self(t,{saved:{}})
 w.paperMessage=()=>{}
 click('[data-action=start]')
 const chat=el('#app .assist textarea')
 type(chat,'小岚：上次')
 el('#app .assist select').value='小岚'
 await txtFile(el('#app input[type=file]'),async()=>bytes('  '))
 click('.nav-next')
 assert.ok(el('.nav-next'))
 assert.equal(sent.length,0)
 assert.equal(chat.value,'小岚：上次')
 click(byText('button','放弃本次导入'));click('.nav-next')
 assert.ok(el('[data-action=export-answers]'))
})
test('interrupted provider output is not marked complete and a service outage is not retried as a parameter error',async t=>{
 let first=true
 const {w,el,click,type,until,sent}=await self(t,{saved:{},request:()=>{
  if(!first)return Response.json({error:{message:'unsupported region'}},{status:503})
  first=false
  return Response.json({choices:[{finish_reason:'length',message:{content:complete}}]})
 }})
 click('[data-action=start]');click('.nav-next');click('[data-action=open-engine]')
 type('#ai-base','http://localhost:1234/v1');type('#ai-model','local-fixture')
 click('#ai-save');await until(()=>!w.history.state?.overlay)
 click('[data-action=generate]')
 await until(()=>el('.notice.error')||el('.result-page'))
 assert.match(el('.notice.error')?.textContent||'',/输出达到上限/)
 click('[data-action=generate]')
 await until(()=>el('.notice.error')?.textContent.includes('HTTP 503'))
 assert.equal(sent.length,2)
})

function admin(t){
 const view=page(t,'<main></main>')
 const messages=[]
 view.w.paperMessage=text=>messages.push(text)
 view.w.paperConfirm=async()=>true
 const show=(render,api)=>{
  view.w.mock=api
  view.w.eval('('+render+')(document.querySelector("main"),"person",window.mock)')
 }
 return {...view,show,messages}
}

test('switching trial versions removes old send controls immediately, ignores superseded history and permits retry',async t=>{
 const {show,byText,el,until,type,messages}=admin(t)
 const sent=[]
 let resolve,attempts=0
 show(studioUI,async(action,data)=>{
  if(action==='list')return {rows:[{seq:1,kind:'旧'},{seq:2,kind:'新'}]}
  if(action==='talk')sent.push(data)
  if(action==='history'&&data.seq===2){
   if(++attempts===1)return new Promise(done=>{resolve=done})
   if(attempts===2)throw Error('未读到')
  }
  return []
 })
 el('details').open=true
 const send=()=>byText('button','发送试聊')
 await until(send)
 type('textarea','旧场景')
 const oldButton=send()
 const version=el('select')
 type(version,version.options[1].value,'change')
 assert.equal(send(),undefined)
 await oldButton.onclick()
 assert.equal(sent.length,0)
 type(version,version.options[0].value,'change')
 await until(send)
 type('textarea','新草稿')
 resolve([])
 await delay(5)
 assert.equal(el('textarea').value,'新草稿')
 type(version,version.options[1].value,'change')
 await until(()=>messages.includes('未读到'))
 assert.equal(send(),undefined)
 await byText('button','重试读取试聊记录').onclick()
 type('textarea','新场景')
 await send().onclick()
 assert.deepEqual(sent.map(x=>[x.seq,x.edition,x.message]),[[2,'标准版','新场景']])
})
test('refresh preserves unconfirmed material edits and invalid question counts never trigger a model request',async t=>{
 const {w,show,el,list,byText,until,type,messages}=admin(t)
 const sent=[]
 w.fetch=async(url,options)=>{
  const data=JSON.parse(options.body)
  if(data.action==='pool')return Response.json({rows:[]})
  if(data.action==='list')return Response.json([{id:'material',source:'text',body:'原：内容',target:'原'}])
  if(data.action==='report')return Response.json(null)
  sent.push(data)
  return Response.json({ok:true})
 }
 show(review)
 el('details').open=true
 const transcript=()=>el('textarea[rows="9"]'),target=()=>el('input[placeholder*="本人昵称"]')
 await until(transcript)
 type(transcript(),'改：补充');type(target(),'改')
 await byText('button','刷新列表').onclick()
 assert.equal(transcript().value,'改：补充');assert.equal(target().value,'改')
 const counts=list('input[type=number]'),generate=list('button').filter(x=>x.textContent==='分析并生成候选题')
 assert.equal(counts.length,2)
 for(const [i,button] of generate.entries()){
  for(const n of ['0','1.5','9']){
   counts[i].value=n
   await button.onclick()
   assert.match(messages.at(-1),/题数/)
  }
 }
 assert.equal(sent.length,0)
 await byText('button','确认文字与本人').onclick()
 assert.deepEqual(sent[0],{id:'person',action:'confirm',key:'material',body:'改：补充',target:'改'})
 counts[0].value='8';counts[1].value=''
 for(const btn of generate)await btn.onclick()
 assert.deepEqual(sent.slice(1).map(x=>[x.action,x.count]),[['questions',8],['joint',0]])
})
test('Skill drafts survive progress refresh and only the four named editions can be edited even with reordered fields',async t=>{
 const {show,el,list,type,until,byText}=admin(t)
 const result={语感样例:'例',重大冲突:'无',标准版:'标准',精简版:'精简',轻量版:'轻量',详细版:'详细',语言指纹:'指纹',人格分析:'分析'}
 const writes=[]
 show(skillUI,async data=>{
  if(data.action==='list')return {rows:[{seq:1,stamp:0,kind:'生成',revision:1}],latest:1,note:'已存'}
  if(data.action==='view')return {result,pending:0}
  writes.push(data)
 })
 el('details').open=true
 const save=()=>byText('button','保存编辑为新版')
 await until(save)
 assert.deepEqual(list('textarea').map(t=>t.value),['已存','标准','精简','轻量','详细'])
 type(el('textarea'),'待保存的补充')
 type(list('textarea')[1],'修改标准')
 await byText('button','刷新进度').onclick()
 assert.deepEqual(list('textarea').map(t=>t.value),['待保存的补充','修改标准','精简','轻量','详细'])
 await save().onclick()
 assert.deepEqual(JSON.parse(JSON.stringify(writes[0].result)),{标准版:'修改标准',精简版:'精简',轻量版:'轻量',详细版:'详细'})
 assert.equal(el('textarea').value,'待保存的补充')
})
test('retention accepts explicit zero but refuses an empty, negative, fractional or out-of-range value',async t=>{
 const {show,el,until,byText}=admin(t)
 const writes=[]
 show(vaultUI,async(action,data)=>{
  if(action==='preview')return {policy:{images:90,text:90,evidence:90,reports:90},rows:[]}
  writes.push(data)
 })
 el('details').open=true
 const save=()=>byText('button','保存并预览')
 await until(save)
 for(const n of ['','-1','1.5','36501']){
  el('input').value=n;await save().onclick()
  assert.match(el('[role=status]').textContent,/期限/)
 }
 assert.equal(writes.length,0)
 el('input').value='0';await save().onclick()
 assert.equal(writes.length,1)
 assert.equal(writes[0].policy.images,0)
})
test('all five admin panels show an expired login as a sign-in request, without trying to parse the notice as JSON',async t=>{
 for(const render of [aiUI,skillUI,review,studioUI,vaultUI]){
  const {w,el,until,messages}=admin(t)
  w.fetch=async()=>new Response('登录已失效，请重新登录',{status:403,headers:{'X-Soulprint-Login':'required'}})
  w.eval('('+render+')(document.querySelector("main")'+(render===aiUI?'':',"person"')+')')
  if(render!==aiUI)el('details').open=true
  const status=()=>messages.at(-1)||el('[role=status]')?.textContent
  await until(status)
  assert.match(status(),/登录已失效，请重新登录/,render.name)
 }
})

async function generate(p){
 p.click('[data-action=generate]')
 await p.until(()=>p.el('.result-page'))
}
async function checkReview(p){
 const before=p.sent.length
 p.click('[data-action=regenerate]')
 await p.until(()=>p.el('.review-page')||p.sent.length!==before)
 assert.equal(p.sent.length,before,'no model call before confirmation')
 assert.ok(p.el('.review-page'))
}
test('opening a quick result after selecting deep reviews the 204 answers before sending, unchanged inputs still repeat directly',async t=>{
 const p=await self(t,{site:{hosted:true,own:false},saved:{}})
 const {el,click,until,sent}=p
 click('[data-action=start]');click('.nav-next');await generate(p)
 assert.equal(Object.keys(sent[0].payload.answers).length,52)
 click('[data-action=home]');click('[data-mode=deep]');click('[data-action=view-result]')
 assert.match(el('.result-heading').textContent,/速写/)
 await checkReview(p)
 assert.match(el('.review-head').textContent,/深描/)
 assert.match(el('.review-page').textContent,/站主 AI/)
 await generate(p)
 assert.equal(Object.keys(sent[1].payload.answers).length,204)
 click('[data-action=regenerate]')
 await until(()=>sent.length===3&&el('.result-page'))
 assert.deepEqual(sent[2].payload.answers,sent[1].payload.answers)
})
test('changed answers and style each require review even when the mode and answer count stay the same',async t=>{
 const p=await self(t,{site:{hosted:true,own:false},saved:{}})
 const {el,click,type,sent}=p
 click('[data-action=start]');click('.nav-next');await generate(p)
 click('[data-action=home]');click('[data-action=start]');click('[data-index="0"]')
 type('#input-name','已改称呼');click('[data-action=home]');click('[data-action=view-result]')
 await checkReview(p);await generate(p)
 assert.equal(sent[1].payload.answers.name,'已改称呼')
 click('[data-action=edit-brief]');click('[data-portrait=soft]')
 click('[data-action=home]');click('[data-action=view-result]')
 await checkReview(p)
 assert.equal(el('.portrait-card.active').dataset.portrait,'soft')
 await generate(p)
 assert.equal(sent[2].payload.portrait,'soft')
})
test('new chat text and a different speaker are reviewed before any chat analysis',async t=>{
 const p=await self(t,{site:{hosted:true,own:false},saved:{}})
 const {el,click,type,sent,w}=p
 click('[data-action=start]');click('.nav-next');await generate(p)
 for(const speaker of ['甲','乙']){
  click('[data-action=home]');click('[data-action=start]')
  if(speaker==='甲')type('#app .assist textarea','甲：虚构原话一\n乙：虚构原话二')
  type('#app .assist select',speaker,'change')
  click('[data-action=home]');click('[data-action=view-result]')
  await checkReview(p)
  assert.ok(el('.review-head').textContent.includes(speaker))
  await generate(p)
  assert.equal(sent.at(-2).payload.task,'segment')
  assert.equal(sent.at(-2).payload.group[speaker==='甲'?0:1][0],'本人')
 }
 assert.equal(sent.length,5)
 assert.doesNotMatch(JSON.stringify([w.sessionStorage,w.localStorage,w.history.state]),/虚构原话/)
})
test('switching a previous direct result to hosted asks before forwarding the answers',async t=>{
 const p=await self(t,{site:{hosted:true,own:true},saved:{},boot:w=>{
  w.localStorage.setItem('soulprint.ai.v1',JSON.stringify({baseUrl:'http://localhost:1234/v1',model:'local-fixture'}))
 }})
 const {el,click,w,until,sent}=p
 click('[data-action=start]');click('.nav-next');await generate(p)
 assert.equal(sent[0].url,'http://localhost:1234/v1/chat/completions')
 click('[data-action=open-engine]');click('#source-switch');click('#ai-save')
 await until(()=>!w.history.state?.overlay)
 assert.match(el('[data-action=regenerate]').textContent,/核对/)
 await checkReview(p)
 assert.match(el('.review-page').textContent,/站主 AI/)
 await generate(p)
 assert.equal(sent[1].url,'/api/self')
})
test('the offline preview reviews changed provider settings and a restored result without persisting comparison data',async t=>{
 const sent=[],local=new Map(),session=new Map()
 local.set('soulprint.consent.v1','yes')
 local.set('soulprint.survey.v1',JSON.stringify({version:1,mode:'quick',chapterIndex:6,answers}))
 local.set('soulprint.ai.v1',JSON.stringify({baseUrl:'http://localhost:1234/v1',model:'mock'}))
 const open=async()=>{
  const p=page(t,read('../SOULPRINT-前台预览版.html'),w=>{
   for(const [name,data] of [['localStorage',local],['sessionStorage',session]]){
    Object.defineProperty(w,name,{value:{getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)}})
   }
   w.fetch=async url=>{sent.push(url);return Response.json({choices:[{message:{content:complete}}]})}
  },'dangerously','file:///preview.html')
  await p.until(()=>p.el('[data-action=start]'))
  return {...p,sent}
 }
 const p=await open()
 p.click('[data-action=start]');p.click('.nav-next');await generate(p)
 for(const [field,value] of [['#ai-base','http://localhost:2345/v1'],['#ai-key','test-only-fixture']]){
  p.click('[data-action=open-engine]');p.type(field,value);p.click('#ai-save')
  await p.until(()=>!p.w.history.state?.overlay)
  await checkReview(p)
  assert.match(p.el('.engine-summary').textContent,/localhost:2345/)
  await generate(p)
 }
 assert.deepEqual(sent,['http://localhost:1234/v1/chat/completions',...Array(2).fill('http://localhost:2345/v1/chat/completions')])
 assert.deepEqual([...local.keys()].sort(),['soulprint.ai.v1','soulprint.consent.v1','soulprint.survey.v1'])
 assert.deepEqual([...session.keys()].sort(),['soulprint.key.v1','soulprint.key.v1.origin','soulprint.result.v1'])
 assert.doesNotMatch(session.get('soulprint.result.v1'),/test-only-fixture|id_threeWords/)
 const restored=await open()
 restored.click('[data-action=view-result]')
 await checkReview(restored)
})
