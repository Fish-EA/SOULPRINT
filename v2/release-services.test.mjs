import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {JSDOM} from 'jsdom'
import {manage,respond} from './people.mjs'
import {control,run} from './ai.mjs'
import {publicAI} from './public-ai.mjs'
import {drain,skills} from './fusion.mjs'
import {defaults,siteUI} from './site.mjs'

const schema=readFileSync(new URL('schema.sql',import.meta.url),'utf8')
const origin='https://local.invalid'
const person='qa'
const chat={text:'甲：早上好\n乙：晚上好\n未知：背景',target:'甲'}
const evidence=JSON.stringify([{ref:'1.1.1',quote:'早上好',note:'问候'}])
const output=JSON.stringify(Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,'虚构结果'])))
const post=(path,data)=>new Request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)})
const modelReply=(content,finish_reason='stop')=>Response.json({choices:[{message:{content},finish_reason}],usage:{prompt_tokens:100,completion_tokens:25}})

function fixture(t){
 const sql=new DatabaseSync(':memory:')
 t.after(()=>sql.close())
 sql.exec(schema)
 sql.prepare('INSERT INTO people(id,note,items) VALUES(?,?,?)').run(person,'测试档案','[{"id":"name","label":"昵称"}]')
 function statement(s,args=[]){
  const p=sql.prepare(s)
  return {
   bind:(...values)=>statement(s,values),
   first:()=>p.get(...args),all:()=>({results:p.all(...args)}),run:()=>({meta:p.run(...args)})
  }
 }
 const DB={prepare:statement}
 const env={DB,MODEL_URL:origin+'/model',MODEL_KEY:'fixture',TEXT_MODEL:'simulated'}
 const calls=[]
 let service
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(String(url),env.MODEL_URL)
  const request=JSON.parse(options.body)
  calls.push(request)
  if(!service)throw Error('Unexpected model request')
  return service(request,calls.length,options.signal)
 })
 const submit=(answers={name:'小岚',_chat:chat})=>sql.prepare('INSERT INTO revisions(person,stamp,answers) VALUES(?,?,?)').run(person,1000,JSON.stringify(answers)).lastInsertRowid
 const job=()=>sql.prepare('SELECT token,state,lease FROM jobs WHERE person=?').get(person)
 const review=(seq,target)=>manage(DB,'local.invalid',{action:'review',id:person,seq,target})
 const skill=(action,d={})=>skills(env,{action,id:person,...d})
 return {env,sql,calls,model:fn=>{service=fn},submit,job,review,skill}
}

test('review rejects unknown and blank speakers without disturbing the pending answer',async t=>{
 const f=fixture(t)
 const seq=f.submit({name:'小岚',_chat:{...chat,text:chat.text+'\n丙：　 '}})
 const initial=f.job()
 for(const target of ['未知',' 未知 ','丙','没有发言的人']){
  assert.equal((await f.review(seq,target)).status,400)
 }
 assert.deepEqual(f.job(),initial)
 assert.equal(f.sql.prepare('SELECT count(*) n FROM speaker_review').get().n,0)
 assert.ok((await f.review(seq,'乙')).ok)
 assert.equal(f.sql.prepare('SELECT target FROM speaker_review').get().target,'乙')
})

test('an interrupted or empty answer body returns a validation message without writing a revision',async t=>{
 const f=fixture(t)
 for(const body of ['{','null','[]']){
  const res=await respond(f.env.DB,new Request(origin+'/s/example',{method:'POST',headers:{origin},body}),f.env)
  assert.equal(res.status,400)
  assert.match((await res.json()).error,/格式/)
 }
 assert.equal(f.sql.prepare('SELECT count(*) n FROM revisions').get().n,0)
 assert.equal(f.job(),undefined)
})

test('review does not restore a speaker after the attached chat was removed',async t=>{
 const f=fixture(t)
 const seq=f.submit()
 const prepare=f.env.DB.prepare
 let removed=false
 f.env.DB.prepare=s=>{
  if(!removed&&s.includes('INTO speaker_review')){
   removed=true
   f.sql.exec("UPDATE revisions SET answers=json_remove(answers,'$._chat')")
  }
  return prepare(s)
 }
 assert.equal((await f.review(seq,'甲')).status,409)
 assert.ok(removed)
 assert.equal(f.sql.prepare('SELECT count(*) n FROM speaker_review').get().n,0)
})

test('repeating the same speaker confirmation or supplement does not restart active fusion',async t=>{
 const f=fixture(t)
 const seq=f.submit()
 await f.review(seq,'甲')
 await f.skill('save',{note:'说话简短'})
 const before=f.job()
 let repeated
 await drain(f.env,async(_,task,prompt)=>{
  if(task==='analysis')return prompt.includes('JSON 数组')?evidence:'问候'
  const running=f.job()
  await f.review(seq,'甲')
  const reviewed=f.job()
  await f.skill('save',{note:'说话简短'})
  repeated={running,reviewed,saved:f.job()}
  return output
 })
 assert.equal(repeated.running.token,before.token)
 assert.deepEqual(repeated.reviewed,repeated.running)
 assert.deepEqual(repeated.saved,repeated.running)
 assert.equal(f.job().state,'已生成')
 assert.equal(f.sql.prepare('SELECT count(*) n FROM skills').get().n,1)
 await f.review(seq,'乙')
 assert.notEqual(f.job().token,before.token)
})

test('empty first analysis stays metered, identifies missing text and does not start fusion',async t=>{
 const f=fixture(t)
 await f.review(f.submit(),'甲')
 f.model(()=>modelReply('   '))
 await drain(f.env)
 await drain(f.env)
 assert.match(f.job().state,/聊天分析.*未返回文字/)
 assert.doesNotMatch(f.job().state,/早上好|晚上好/)
 assert.equal(f.calls.length,1)
 assert.equal(f.sql.prepare('SELECT count(*) n FROM usage_log').get().n,1)
 assert.equal(f.sql.prepare('SELECT count(*) n FROM skills').get().n,0)
})

for(const stage of ['connection','response body']){
 test('model timeout during '+stage+' stops before lease expiry without reissuing the call',async t=>{
  const f=fixture(t)
  await f.review(f.submit(),'甲')
  const timer=new AbortController()
  let timeout
  t.mock.method(AbortSignal,'timeout',ms=>{timeout=ms;return timer.signal})
  let aborted=false
  f.model((_,n,signal)=>{
   const stall=()=>new Promise((resolve,reject)=>{
    if(!signal)return reject(Error('missing timeout'))
    signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason)},{once:true})
    timer.abort(new DOMException('simulated timeout','TimeoutError'))
   })
   return stage==='connection'?stall():{ok:true,json:stall}
  })
  await drain(f.env)
  await drain(f.env)
  assert.ok(timeout>0&&timeout<180000)
  assert.ok(aborted)
  assert.match(f.job().state,/聊天分析.*超时/)
  assert.equal(f.calls.length,1)
  assert.equal(f.sql.prepare('SELECT count(*) n FROM usage_log').get().n,0)
  assert.equal(f.sql.prepare('SELECT count(*) n FROM fusion_steps').get().n,0)
 })
}

test('truncated model outputs are metered exactly once and never returned as complete',async t=>{
 const f=fixture(t)
 f.model(()=>modelReply('未写完','length'))
 const tasks=['ocr','questions','trial','follow','public']
 for(const task of tasks)await assert.rejects(run(f.env,task,'虚构输入',null,task==='public'?null:person),{code:'MODEL_TRUNCATED'})
 const usage=await control(f.env,{action:'load'})
 assert.equal(usage.month.calls,tasks.length)
 assert.equal(usage.month.inp,100*tasks.length)
 assert.equal(usage.month.outp,25*tasks.length)
 assert.equal(usage.month.missing,tasks.length)
 assert.equal(usage.logs[0].task,'public')
 assert.equal(usage.logs[0].note,null)
 assert.equal(f.calls.length,tasks.length)
})

test('a metered truncated result counts towards the existing budget and blocks the next paid request',async t=>{
 const f=fixture(t)
 f.env.AI_MASTER_KEY=btoa('x'.repeat(32))
 f.env.MODEL_URL=origin+'/v1/chat/completions'
 await control(f.env,{action:'provider',format:'openai',name:'本地模拟',model:'fixture',key:'test-only',baseUrl:f.env.MODEL_URL,priceIn:2,priceOut:8})
 const {id}=f.sql.prepare('SELECT id FROM providers').get()
 await control(f.env,{action:'save',settings:{routes:{default:id},limit:0.0004}})
 f.model(()=>modelReply('截断的内容','length'))
 await assert.rejects(run(f.env,'trial','虚构试聊',null,person),{code:'MODEL_TRUNCATED'})
 await assert.rejects(run(f.env,'analysis','虚构聊天',null,person),{code:'MONTH_LIMIT'})
 const {day,month,breakdown,logs}=await control(f.env,{action:'load'})
 assert.equal(day.cost,0.0004)
 assert.equal(month.cost,day.cost)
 assert.equal(month.calls,1)
 assert.equal(month.missing,0)
 assert.equal(breakdown[0].person,person)
 assert.equal(breakdown[0].cost,day.cost)
 assert.equal(f.calls.length,1)
 assert.doesNotMatch(JSON.stringify(logs),/虚构试聊|截断的内容|test-only/)
})

test('empty hosted inputs never consume the public call allowance',async t=>{
 const f=fixture(t)
 const site={...defaults,hosted:true,calls:2}
 const call=data=>publicAI(f.env,post('/api/self',{...data,request:crypto.randomUUID()}),site)
 for(const data of [
  {task:'generate',mode:'deep',answers:{name:'  '},notes:''},
  {task:'generate',mode:'quick',answers:{name:[]},notes:''},
  {task:'segment',group:[['背景','朋友说话'],['本人','　 ']]}
 ])assert.equal((await call(data)).status,400)
 assert.equal(f.calls.length,0)
 assert.equal(f.sql.prepare('SELECT count(*) n FROM public_calls').get().n,0)
 f.model(()=>modelReply('模拟结果'))
 assert.equal((await call({task:'segment',group:[['本人','早上好']]})).status,200)
})

function sitePage(t,api){
 const dom=new JSDOM('<details></details>',{url:origin,runScripts:'outside-only'})
 const w=dom.window,root=w.document.querySelector('details')
 t.after(()=>w.close())
 w.paperConfirm=async()=>true
 w.fetch=async()=>new Response('请登录',{status:403,headers:{'X-Soulprint-Login':'required'}})
 w.eval('('+siteUI.toString()+')')(root,api)
 root.open=true
 const find=s=>root.querySelector(s)
 const button=label=>[...root.querySelectorAll('button')].find(b=>b.textContent===label)
 const until=fn=>t.waitFor(()=>assert.ok(fn()),{interval:5,timeout:2000})
 return {w,root,find,button,until,status:find('[role=status]')}
}

test('site settings explain a lost admin login instead of displaying a JSON error',async t=>{
 const p=sitePage(t)
 await p.until(()=>p.status.textContent)
 assert.match(p.status.textContent,/登录已失效，请重新登录/)
})

test('refreshing after a confirmed site save never posts the settings twice',async t=>{
 const actions=[]
 const p=sitePage(t,async d=>{
  actions.push(d.action)
  if(d.action==='save')return {ok:true}
  if(actions.length===3)throw Error('暂时离线')
  return {current:defaults,rows:[]}
 })
 await p.until(()=>p.button('保存并生效'))
 await p.button('保存并生效').onclick()
 assert.match(p.status.textContent,/已保存.*刷新.*暂时离线/)
 assert.equal(p.button('重试保存'),undefined)
 const retry=p.button('重新加载已保存设置')
 assert.ok(retry&&!retry.disabled)
 await retry.onclick()
 assert.deepEqual(actions,['list','save','list','list'])
 assert.ok(p.button('保存并生效'))
})

test('while site settings import is pending, neither another file nor save can overtake it',async t=>{
 const saved=[]
 const p=sitePage(t,async d=>{
  if(d.action==='save')saved.push(d.settings.name)
  return {current:defaults,rows:[]}
 })
 await p.until(()=>p.button('保存并生效'))
 const restore=p.find('input[accept=".json"]')
 const logo=p.find('input[accept^="image"]')
 const save=p.button('保存并生效')
 const file=Promise.withResolvers()
 Object.defineProperty(restore,'files',{value:[{size:30,text:()=>file.promise}]})
 const pending=restore.onchange()
 assert.ok(save.disabled&&restore.disabled&&logo.disabled)
 save.click()
 assert.equal(saved.length,0)
 file.resolve(JSON.stringify({...defaults,name:'导入设置'}))
 await pending
 assert.ok(!save.disabled&&!restore.disabled&&!logo.disabled)
 await save.onclick()
 assert.deepEqual(saved,['导入设置'])
})

test('failed settings import leaves the draft intact and requires successful retry or explicit discard',async t=>{
 const saved=[]
 const p=sitePage(t,async d=>{
  if(d.action==='save')saved.push(d.settings.name)
  return {current:defaults,rows:[]}
 })
 await p.until(()=>p.button('保存并生效'))
 const restore=p.find('input[accept=".json"]')
 const save=p.button('保存并生效')
 const name=p.find('input')
 name.value='保留的草稿'
 let data='bad JSON'
 Object.defineProperty(restore,'files',{value:[{size:30,text:async()=>data}]})
 await restore.onchange()
 assert.ok(save.disabled)
 assert.equal(name.value,'保留的草稿')
 await save.onclick()
 assert.equal(saved.length,0)
 const discard=[...p.root.querySelectorAll('button')].find(x=>x.textContent==='放弃本次导入'&&!x.hidden)
 discard.click()
 assert.equal(save.disabled,false)
 assert.equal(name.value,'保留的草稿')
 await restore.onchange()
 data=JSON.stringify({...defaults,name:'重试导入'})
 await p.button('重试读取设置').onclick()
 assert.equal(save.disabled,false)
 await save.onclick()
 assert.deepEqual(saved,['重试导入'])
})

test('an invalid site quota and a cancelled confirmation cannot send a save request',async t=>{
 const actions=[]
 const p=sitePage(t,async d=>{actions.push(d.action);return {current:defaults,rows:[]}})
 await p.until(()=>p.button('保存并生效'))
 const save=p.button('保存并生效')
 const quota=p.find('input[type=number]')
 for(const value of ['','-1','1.5']){
  quota.value=value
  await save.onclick()
  assert.match(p.status.textContent,/调用次数/)
  assert.equal(save.disabled,false)
 }
 quota.value='1'
 p.w.paperConfirm=async()=>false
 await save.onclick()
 assert.deepEqual(actions,['list'])
 assert.equal(save.disabled,false)
})

// Exercise each configured adapter with synthetic protocol responses only.
for(const format of ['openai','anthropic','gemini']){
 test(format+' respects task output limits, image inputs and metering for truncated results',async t=>{
  const f=fixture(t),e=f.env
  e.AI_MASTER_KEY=btoa('m'.repeat(32))
  await control(e,{action:'provider',name:'本地模拟',model:'fixture',baseUrl:'https://models.invalid',key:'local-fixture',format,priceIn:1,priceOut:2})
  const [{id}]=(await control(e,{action:'load'})).providers
  // Override the default service fixture so request and response formats match.
  const tasks=[['test',64],['public',64,'probe'],['public',600,'segment'],['public',6144,'generate'],['follow',4096],['questions',4096],['analysis',4096],['trial',4096],['ocr',4096],['fusion',16384]]
  const captured=[]
  let stop=false
  t.mock.method(globalThis,'fetch',async (url,o)=>{
   assert.equal(new URL(url).hostname,'models.invalid')
   captured.push(JSON.parse(o.body))
   const text=stop?'截断的回复':'本机模拟'
   if(format==='openai')return Response.json({choices:[{message:{content:text},finish_reason:stop?'length':'stop'}],usage:{prompt_tokens:16,completion_tokens:4}})
   if(format==='anthropic')return Response.json({content:[{type:'text',text}],stop_reason:stop?'max_tokens':'end_turn',usage:{input_tokens:16,output_tokens:4}})
   return Response.json({candidates:[{content:{parts:[{text}]},finishReason:stop?'MAX_TOKENS':'STOP'}],usageMetadata:{promptTokenCount:16,candidatesTokenCount:4}})
  })
  for(const [task,limit,kind] of tasks){
   const image=task==='ocr'?'data:image/png;base64,AA==':null
   const call=()=>run(e,task,'模拟输入',image,null,id,kind)
   assert.equal(await call(),'本机模拟')
   const request=captured.at(-1)
   assert.equal(request.max_tokens??request.generationConfig.maxOutputTokens,limit)
   if(image)assert.ok(JSON.stringify(request).includes('AA=='))
   stop=true
   const code=task==='analysis'?'ANALYSIS_TRUNCATED':task==='fusion'?'FUSION_TRUNCATED':'MODEL_TRUNCATED'
   await assert.rejects(call(),{code})
   stop=false
  }
  const usage=await control(e,{action:'load'})
  assert.equal(captured.length,tasks.length*2)
  assert.equal(usage.month.calls,captured.length)
  assert.equal(usage.month.missing,0)
  assert.equal(usage.month.inp,captured.length*16)
  assert.equal(usage.month.outp,captured.length*4)
  assert.ok(Math.abs(usage.month.cost-captured.length*24/1e6)<1e-10)
 })
}
