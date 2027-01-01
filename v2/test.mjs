import {test} from 'node:test'
import assert from 'node:assert/strict'
import {hash} from 'node:crypto'
import worker,{status} from './worker.mjs'
import {JSDOM} from 'jsdom'
import {readFileSync} from 'node:fs'
test('thresholds and privacy',()=>{
 for(const [capacity,traffic,paused] of [[6,11,true],[7,10,true],[7,11,false],[1,1,true]]){
 const q=status({capacity,traffic,used:1,synced:1})
 assert.equal(q.paused,paused);assert.equal('traffic' in q,false)
 }
 assert(status(null).paused)
})
test('public paused, admin protected',async()=>{
 const e={PUBLIC_HOST:'p',ADMIN_HOST:'a',DB:{prepare:()=>({first:()=>null})}}
 for(const [url,code] of [['p/s/x',503],['p/',503],['a/',403],['b/',404]]){
 assert.equal((await worker.fetch(new Request('https://'+url),e)).status,code)
 }
})
test('survey consent, text attribution and segmentation',async()=>{
 const read=x=>readFileSync('public/'+x,'utf8')
 const d=new JSDOM(read('index.html'),{url:'https://p/',runScripts:'outside-only'})
 const w=d.window
 try{
 w.fetch=async()=>({ok:true,json:async()=>({paused:false})})
 w.scrollTo=()=>{}
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false}
 w.eval(['questions','engine','zip','assist','app'].map(x=>read(x+'.js')).join('\n;')+';window.inspectChat=evidence')
 await new Promise(resolve=>setTimeout(resolve,30))
 const el=s=>w.document.querySelector(s)
 el('[data-action=start]').click()
 assert(el('#notice').open);assert(el('#accept').disabled)
 el('#agree').click();el('#accept').click()
 const t=el('.assist textarea')
 t.value='甲：你好\n乙：哈哈\n丙：嗯\n甲：'+'好'.repeat(2000)+'\n甲：'+'呀'.repeat(1800)
 t.oninput();el('.assist select').value='甲'
 let calls=0
 await w.inspectChat(async m=>{if(!calls++)assert.equal(JSON.parse(m[1].content)[1][0],'背景');return 'ok'})
 assert.equal(calls,2)
 }finally{w.close()}
})
test('bucket byte conversion and scheduled sync',async()=>{
 const old=global.fetch
 try{
 global.fetch=async url=>{assert.equal(url,'https://api.bitiful.com/s4/data/demo/usage');return Response.json({total_bytes:2147483648})}
 let used
 await worker.scheduled(null,{BUCKET:'demo',DB:{prepare:()=>({bind:n=>({run:()=>{used=n}})})}})
 assert.equal(used,2)
 }finally{global.fetch=old}
})
test('mobile controls preserve DOM, consent position and provider wiring',async()=>{
 const read=x=>readFileSync('public/'+x,'utf8')
 const d=new JSDOM(read('index.html'),{url:'https://p/',runScripts:'outside-only'})
 const w=d.window
 try{
 w.fetch=async()=>({ok:true,json:async()=>({paused:false})})
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false}
 for(const x of ['questions','engine','zip','assist','app'])w.eval(read(x+'.js'))
 await new Promise(resolve=>setTimeout(resolve,30))
 const el=s=>w.document.querySelector(s)
 const card=el('[data-mode=quick]')
 el('.brand').click();card.click()
 assert(card.isConnected && card.classList.contains('active'))
 el('#notice').scrollTop=150
 el('[data-action=open-engine]').click()
 assert.equal(el('#notice').scrollTop,0)
 el('#agree').click();el('#accept').click()
 el('#ai-preset-trigger').click()
 const opts=[...w.document.querySelectorAll('.picker-choice')]
 opts.find(o=>o.textContent.includes('Gemini')).click()
 assert.equal(el('#ai-format').value,'gemini')
 assert.match(el('#ai-format-trigger').textContent,/Gemini/)
 assert(el('#ai-base').value && el('#ai-model').value)
 el('#ai-format-trigger').click();el('.picker-choice').click()
 assert.equal(el('#ai-format').value,'openai')
 }finally{w.close()}
})
import {DatabaseSync} from 'node:sqlite'
import {manage,respond} from './people.mjs'
test('private invitations, revision isolation, reset and revocation',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec(readFileSync('schema.sql','utf8'))
 const db={prepare:s=>({bind:(...a)=>stmt(s,a),...stmt(s,[])})}
 function stmt(s,a){
 const p=sql.prepare(s)
 return {first:()=>p.get(...a),all:()=>({results:p.all(...a)}),run:()=>({meta:p.run(...a)})}
 }
 const admin=async(action,id)=> (await manage(db,'p',{action,id,note:'私有备注',quick:true})).json()
 const req=(url,cookie='',answers)=>respond(db,new Request(url,{method:'POST',headers:{origin:'https://p',cookie},body:JSON.stringify({action:answers?'submit':'start',answers})}))
 const {url}=await admin('create')
 const [{id}]=await admin('list')
 const first=await req(url),cookie=first.headers.get('set-cookie').split(';')[0]
 const content=await first.json()
 assert.equal(content.items.length,52)
 assert(!JSON.stringify(content).includes('私有备注'))
 assert.equal((await req(url)).status,403)
 assert.equal((await req(url,cookie,{name:'A',bad:1})).status,400)
 for(const name of ['小林','小夏'])assert.equal((await req(url,cookie,{name})).status,200)
 assert.equal((await admin('history',id)).length,2)
 const fresh=await admin('reset',id)
 assert.equal((await req(url,cookie)).status,403)
 assert.equal((await (await req(fresh.url)).json()).answers.name,'小夏')
 await admin('revoke',id)
 assert.equal((await req(fresh.url)).status,403)
 sql.close()
})
import {survey} from './survey.mjs'
import chapters from './bank.mjs'
test('invite page seven chapters and submit',async()=>{
 let sent
 const items=chapters.flatMap(c=>c.questions.map(q=>({...q,chapter:c.title})))
 const d=new JSDOM(survey,{url:'https://p/s/demo',runScripts:'dangerously',beforeParse(w){
 w.scrollTo=()=>{}
 w.fetch=async(_,opts)=>{sent=JSON.parse(opts.body);return Response.json(sent.action==='submit'?{ok:true}:{items,answers:{},photos:true})}
 }})
 const el=s=>d.window.document.querySelector(s)
 el('#begin').click()
 await new Promise(r=>setTimeout(r,10))
 const mode=el('.assist input[type=checkbox]'),file=el('.assist input[type=file]')
 assert.equal(file.accept,'image/png,image/jpeg')
 mode.click();assert.equal(file.accept,'')
 Object.defineProperty(file,'files',{value:[{type:'text/plain',size:30}]})
 el('.assist button').click()
 assert.match(el('.assist [role=status]').textContent,/格式/)
 mode.click();assert.equal(file.accept,'image/png,image/jpeg')
 el('#input-name').value='小林';el('#input-name').dispatchEvent(new d.window.Event('input',{bubbles:true}))
 for(let i=0;i<7;i++)el('.nav-next').click()
 assert.equal(sent.answers.name,'小林');assert.equal(sent.action,'submit')
 await new Promise(r=>setTimeout(r,10));assert.equal(el('h2').textContent,'答卷已提交')
 d.window.close()
})
test('chat default off, enabled, confirmed independently, disabled',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec(readFileSync('schema.sql','utf8'))
 function stmt(s,a=[]){
 const p=sql.prepare(s)
 return {bind:(...x)=>stmt(s,x),first:()=>p.get(...a),all:()=>({results:p.all(...a)}),run:()=>({meta:p.run(...a)})}
 }
 const db={prepare:s=>stmt(s)}
 let id,cookie=''
 const call=async(action,extra={})=>(await manage(db,'p',{action,id,...extra})).json()
 const {url}=await call('create',{note:'abc'})
 id=(await call('list'))[0].id
 const req=(payload={action:'start'})=>respond(db,new Request(url,{method:'POST',headers:{origin:'https://p',cookie},body:JSON.stringify(payload)}))
 const first=await req()
 cookie=first.headers.get('set-cookie').split(';')[0]
 assert.equal((await first.json()).enabled,false)
 const body={action:'submit',answers:{name:'夏'},chat:{target:'A',text:'A：好\nB：好的'}}
 assert.equal((await req(body)).status,403)
 await call('enable')
 assert.equal((await req(body)).status,200)
 const [row]=await call('history')
 await call('review',{seq:row.seq,target:'B'})
 assert.equal((await call('history'))[0].confirmed,'B')
 assert.equal((await (await req()).json()).chat.target,'A')
 await call('disable')
 assert.equal((await (await req()).json()).chat,undefined)
 assert.equal((await req(body)).status,403)
 sql.close()
})
import {material,upload} from './shots.mjs'
import {panel} from './panel.mjs'
test('admin script parses and review control exists',()=>{
 for(const m of panel.matchAll(/<script>([^]*?)<\/script>/g))new Function(m[1])
 assert.match(panel,/联合分析/)
})
test('photo controls, OCR review, speaker isolation and link-specific adoption',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec(readFileSync('schema.sql','utf8'))
 function stmt(s,a=[]){
 const p=sql.prepare(s)
 return {bind:(...x)=>stmt(s,x),first:()=>p.get(...a),all:()=>({results:p.all(...a)}),run:()=>({meta:p.run(...a)})}
 }
 const db={prepare:s=>stmt(s)}
 const env={DB:db,S3_KEY:'mock',S3_SECRET:'mock',REGION:'cn-east-1',BUCKET:'example',S3_HOST:'example.org',MODEL_KEY:'mock',MODEL_URL:'https://model.example/api',VISION_MODEL:'vision'}
 const previous=global.fetch
 let n=0
 const calls=[]
 global.fetch=async(url,opt)=>{
 if(opt?.headers?.Authorization){
 calls.push(JSON.parse(opt.body))
 return Response.json({choices:[{message:{content:['甲：好的\n乙：朋友的原话','简短','["通常如何表达赞同？"]'][n++]}}]})
 }
 return new Response('mock')
 }
 try{
 const {url}=await (await manage(db,'p',{action:'create',note:'a'})).json()
 const [{id,photos}]=await (await manage(db,'p',{action:'list'})).json()
 assert.equal(photos,1)
 const file=()=>new Request('https://p/',{method:'POST',headers:{'content-length':'8','content-type':'image/png'},body:new Uint8Array([137,80,78,71,13,10,26,10])})
 await manage(db,'p',{action:'photoOff',id})
 assert.equal((await upload(env,file(),id,'guest')).status,400)
 assert.equal((await upload(env,file(),id,'admin')).status,200)
 const api=(action,data={})=>material(env,new Request('https://p/',{method:'POST',body:JSON.stringify({action,id,...data})}))
 const [{id:key}]=await (await api('list')).json()
 const {text:body}=await (await api('ocr',{key})).json()
 const input={key,body,target:'甲'}
 assert.equal((await api('questions',input)).status,400)
 assert.equal((await api('confirm',input)).status,200)
 const data=await (await api('questions',input)).json()
 assert(!JSON.stringify(calls[1]).includes('朋友的原话'))
 const pool=async()=> (await (await api('pool')).json()).rows
 const [draft]=await pool()
 assert.equal(draft.label,data.questions[0])
 assert.equal(draft.draft,true)
 const q={chapter:'关系',label:'你如何回应朋友？',key:draft.id}
 assert.equal((await api('adopt',q)).status,200)
 assert.equal((await api('adopt',q)).status,400)
 assert.equal((await pool())[0].draft,false)
 assert.equal((await api('return',q)).status,200)
 assert.deepEqual((await pool())[0],{...draft,chapter:q.chapter,label:q.label})
 const opened=await respond(db,new Request(url,{method:'POST',headers:{origin:'https://p'},body:JSON.stringify({action:'start'})}))
 assert(!(await opened.json()).items.some(x=>x.id===draft.id))
 assert.equal((await api('adopt',q)).status,400)
 }finally{global.fetch=previous;sql.close()}
})
test('combined chat control and chapter navigation',async()=>{
 const items=chapters.flatMap(c=>c.questions.map(q=>({...q,chapter:c.title})))
 for(const [photos,enabled] of [[true,true],[true,false],[false,true],[false,false]]){
 const d=new JSDOM(survey,{runScripts:'dangerously',url:'https://p/s/demo',beforeParse(w){
 w.scrollTo=()=>{};w.fetch=async()=>Response.json({items,photos,enabled,answers:{}})
 }})
 const el=s=>d.window.document.querySelector(s)
 el('#begin').click()
 await new Promise(resolve=>setTimeout(resolve,15))
 assert.equal(d.window.document.querySelectorAll('.assist').length,Number(photos||enabled))
 assert.equal(!!el('.assist textarea'),enabled)
 assert.equal(!!el('.assist input[multiple]'),photos)
 if(enabled&&photos){
 const c=el('.assist');c.open=true
 el('.assist textarea').value='小林：嗯'
 el('.nav-next').click()
 assert.equal(el('.assist textarea').value,'小林：嗯')
 assert(el('.assist').open)
 }
 d.window.close()
 }
})
import {analyse,splitEvidence} from './analysis.mjs'
test('joint analysis separates speakers, preserves long messages and validates exact quotes',async()=>{
 const sources=[{target:'甲',body:'甲：早安\n乙：朋友\n甲：'+'哈'.repeat(7200)+'晚安'},{target:'乙',body:'乙：早安\n甲：朋友\n乙：来啦'},{target:'',body:'甲：秘密'}]
 const {chunks,excluded,duplicates}=splitEvidence(sources)
 assert.equal(excluded,1);assert.equal(duplicates,1)
 assert(chunks.length>1)
 assert.equal(chunks.flat().map(x=>x.raw).join(''),'早安'+'哈'.repeat(7200)+'晚安来啦')
 const result=await analyse(sources,async p=>{
 assert(!p.includes('朋友')&&!p.includes('秘密'))
 if(!p.includes('仅返回 JSON'))return '汇总'
 const x=JSON.parse(p.slice(p.indexOf('[{')))[0]
 return JSON.stringify([{ref:x.ref,quote:x.raw.slice(0,2),note:'有据'},{ref:x.ref,quote:'虚构',note:'无依据'}])
 })
 assert(result.sections.every(s=>s.length===1&&s[0].note==='有据'))
 await assert.rejects(analyse(sources,async()=> '[]'),/没有可核验/)
})
test('admin text and saved joint report are scoped to person',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec(readFileSync('schema.sql','utf8'))
 function stmt(s,a=[]){
 const p=sql.prepare(s)
 return {bind:(...x)=>stmt(s,x),first:()=>p.get(...a),all:()=>({results:p.all(...a)}),run:()=>({meta:p.run(...a)})}
 }
 const db={prepare:s=>stmt(s)}
 const env={DB:db,MODEL_KEY:'mock',MODEL_URL:'https://model.example/api',TEXT_MODEL:'mock'}
 const old=global.fetch
 global.fetch=async(_,o)=>Response.json({choices:[{message:{content:o.body.includes('仅返回 JSON')?'[{"ref":"1.1.1","quote":"你好","note":"打招呼"}]':'摘要'}}]})
 try{
 for(const note of ['甲','乙'])await manage(db,'p',{action:'create',note})
 const [a,b]=await (await manage(db,'p',{action:'list'})).json()
 const api=async(action,data={})=>(await material(env,new Request('https://p/',{method:'POST',body:JSON.stringify({id:a.id,action,...data})}))).json()
 const body='甲：你好\n乙：好呀'
 await api('text',{body})
 const [{id:key}]=await api('list')
 assert((await api('analyse')).error)
 await api('confirm',{key,body,target:'甲'})
 assert.equal((await api('analyse')).summary,'摘要')
 assert.equal((await api('report')).sections[0][0].quote,'你好')
 assert.equal(await api('report',{id:b.id}),null)
 }finally{global.fetch=old;sql.close()}
})
import {control,run,prompts} from './ai.mjs'
test('encrypted providers, task routing, prompt history and metering',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec(readFileSync('schema.sql','utf8'))
 function stmt(s,a=[]){
 const p=sql.prepare(s)
 return {bind:(...x)=>stmt(s,x),first:()=>p.get(...a),all:()=>({results:p.all(...a)}),run:()=>({meta:p.run(...a)})}
 }
 const e={DB:{prepare:s=>stmt(s)},AI_MASTER_KEY:btoa('x'.repeat(32))}
 const call=(action,data={})=>control(e,{action,...data})
 const old=global.fetch
 try{
 for(const format of ['openai','anthropic','gemini'])await call('provider',{format,model:'mock',name:format,key:'private-key',baseUrl:'https://example.org',priceIn:2,priceOut:8})
 const initial=await call('load')
 assert(!JSON.stringify(initial).includes('private-key'))
 assert(!sql.prepare('SELECT secret FROM providers').get().secret.includes('private-key'))
 const [a,b,c]=initial.providers
 const settings={prompts:{...prompts,analysis:'我的要求'},routes:{default:a.id,analysis:b.id,ocr:c.id},limit:1}
 await call('save',{settings})
 global.fetch=async(url,o)=>{
 const body=JSON.parse(o.body)
 if(url.endsWith('messages')){
 assert(body.system.includes('我的要求'))
 return Response.json({content:[{type:'text',text:'分析'}],usage:{input_tokens:1000,output_tokens:1000}})
 }
 if(url.includes('generateContent')){
 assert.equal(body.contents[0].parts[1].inlineData.mimeType,'image/png')
 return Response.json({candidates:[{content:{parts:[{text:'截图'}]}}]})
 }
 return Response.json({choices:[{message:{content:'OK'}}],usage:{prompt_tokens:500000,completion_tokens:1}})
 }
 assert.equal(await run(e,'analysis','内容'),'分析')
 assert.equal(await run(e,'ocr','读取','data:image/png;base64,AA=='),'截图')
 await call('test',{id:a.id})
 await assert.rejects(run(e,'questions','题目'),{code:'MONTH_LIMIT'})
 await call('reset')
 await call('restore',{seq:1})
 const result=await call('load')
 assert.deepEqual(result.current,settings)
 assert.equal(result.day.calls,3);assert.equal(result.month.missing,1)
 assert.equal(result.logs[2].cost,.01)
 }finally{global.fetch=old;sql.close()}
})

import {drain,skills} from './fusion.mjs'
test('fusion snapshots, review, retry, late completion, edit and restore',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec(readFileSync('schema.sql','utf8'))
 function stmt(s,a=[]){
 const p=sql.prepare(s)
 return {bind:(...x)=>stmt(s,x),first:()=>p.get(...a),all:()=>({results:p.all(...a)}),run:()=>({meta:p.run(...a)})}
 }
 const e={DB:{prepare:s=>stmt(s)}}
 const api=async(action,d={})=>(await skills(e,{id:'a',action,...d})).json()
 stmt('INSERT INTO people(id,note,items) VALUES(?,?,?)',['a','私有备注',JSON.stringify([{id:'extra_1',label:'专属题',options:['未选选项']},{id:'x',draft:true,label:'未采用'}])]).run()
 await api('save',{note:'补充说明'})
 const submit=v=>stmt('INSERT INTO revisions(person,answers) VALUES(?,?)',['a',JSON.stringify({extra_1:v,_chat:{text:'甲：本人短句\n乙：朋友话'}})]).run()
 submit('第一答')
 let calls=[]
 const result=Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,k]))
 const ask=async(_,task,t)=>{
 calls.push(t)
 return task==='fusion'?JSON.stringify(result):JSON.stringify([{ref:'1.1.1',quote:'本人短句',note:'短句'}])
 }
 await drain(e,ask)
 assert.equal(calls.length,1)
 assert.match(calls[0],/专属题.*第一答.*补充说明/)
 assert.doesNotMatch(calls[0],/私有备注|未采用|未选选项|本人短句|朋友话/)
 submit('第一答');await drain(e,ask);assert.equal(calls.length,1)
 sql.exec("INSERT INTO speaker_review VALUES(2,'甲')")
 await drain(e,ask)
 assert.match(calls.at(-1),/本人短句/)
 assert.doesNotMatch(calls.join(''),/朋友话/)
 await api('edit',{seq:3,result:{...result,详细版:'手动'}})
 await api('restore',{seq:3})
 assert.equal((await api('view',{seq:4})).result.详细版,'手动')
 assert.equal((await api('view',{seq:5})).result.详细版,'详细版')
 submit('新回答')
 await drain(e,async()=>{throw Object.assign(Error(),{code:'FUSION_TRUNCATED'})})
 assert.match((await api('list')).state,/输出达到上限/)
 await api('retry')
 await drain(e,async()=>{throw Error()})
 assert.match((await api('list')).state,/失败/)
 await api('retry')
 await drain(e,async()=>{submit('更晚');return JSON.stringify(result)})
 assert.equal((await api('list')).rows.length,5)
 await drain(e,ask)
 assert.equal((await api('list')).rows[0].revision,4)
 sql.close()
})
test('offline skill editor',async()=>{
 const dom=new JSDOM(readFileSync('../SOULPRINT-人格融合演示.html','utf8'),{runScripts:'dangerously'})
 const w=dom.window
 try{
 w.document.querySelector('details').open=true
 await new Promise(r=>setTimeout(r,60))
 assert.equal(w.document.querySelectorAll('textarea').length,5)
 const click=label=>Array.from(w.document.querySelectorAll('button')).find(b=>b.textContent===label).onclick()
 w.document.querySelector('textarea').value='先倾听'
 await click('保存补充并自动融合')
 assert.match(w.document.querySelectorAll('h3')[1].textContent,/^#2 /)
 await click('对比已保存版本')
 assert.match(w.document.body.textContent,/对照 #1 → 当前 #2.*融合补充 · 有变化.*先倾听.*重大冲突 · 相同/s)
 }finally{w.close()}
})

import {studio} from './studio.mjs'
function studioDB(){
 const sql=new DatabaseSync(':memory:')
 sql.exec(readFileSync('schema.sql','utf8'))
 function stmt(s,a=[]){
 const p=sql.prepare(s)
 return {bind:(...x)=>stmt(s,x),first:()=>p.get(...a),all:()=>({results:p.all(...a)}),run:()=>({meta:p.run(...a)})}
 }
 return {DB:{prepare:s=>stmt(s),batch:xs=>{sql.exec('BEGIN');try{const result=xs.map(x=>x.run());sql.exec('COMMIT');return result}catch(err){sql.exec('ROLLBACK');throw err}}},sql}
}
test('trial isolation and one-time feedback append',async()=>{
 const e=studioDB()
 e.sql.exec(`INSERT INTO people(id,note,items) VALUES('a','private','[]'),('b','private','[]');
 INSERT INTO revisions(person,answers) VALUES('a','{}');
 INSERT INTO supplements VALUES('a','保留');
 INSERT INTO skills(person,payload) VALUES('a','{"result":{"标准版":"温和"}}');
 DELETE FROM jobs;`)
 const call=(action,id='a')=>studio(e,{action,id,edition:'标准版',seq:1,key:1,message:'你好',feedback:'更自然'},async(_,task,prompt)=>{assert.match(prompt,/温和/);return '你好呀'})
 assert.equal((await call('talk','b')).status,400)
 assert.equal((await call('talk')).status,200)
 assert.equal((await (await call('history')).json())[0].reply,'你好呀')
 assert.equal((await call('feedback')).status,200)
 assert.equal((await call('feedback')).status,400)
 assert.match(e.sql.prepare('SELECT note FROM supplements').get().note,/保留[\s\S]*更自然/)
 assert.equal(e.sql.prepare('SELECT state FROM jobs').get().state,'等待生成')
 e.sql.close()
})
test('library, locking, opt-in followups and stale answers',async()=>{
 const e=studioDB(),db=e.DB
 const create=async note=>(await manage(db,'p',{action:'create',note,quick:true})).json()
 const {url}=await create('a');await create('b')
 const [b,a]=(await (await manage(db,'p',{action:'list'})).json())
 const call=async(action,d={})=>studio(e,{id:a.id,action,...d})
 const open=async()=> (await call('open')).json()
 const chapter=(await open()).titles[0]
 assert.ok((await call('add',{chapter,label:'专属'})).ok)
 const key=(await open()).items.at(-1).id
 await call('collect',{chapter,key,label:'通用'})
 const lib=(await open()).library[0]
 assert.deepEqual(Object.keys(lib).sort(),['chapter','id','label','stamp'])
 await call('import',{id:b.id,key:lib.id})
 assert.ok((await call('recycle',{key:lib.id})).ok)
 assert.equal((await call('import',{key:lib.id})).status,400)
 assert.ok((await (await call('open',{id:b.id})).json()).items.some(x=>x.id===lib.id))
 assert.ok((await call('restore',{key:lib.id})).ok)
 assert.ok((await call('import',{key:lib.id})).ok)
 await call('limit',{cap:1})
 let cookie=''
 const request=d=>respond(db,new Request(url,{method:'POST',headers:{origin:'https://p',cookie},body:JSON.stringify(d)}),e)
 const start=await request({action:'start'})
 cookie=start.headers.get('set-cookie').split(';')[0]
 assert.equal((await start.json()).cap,1)
 assert.equal((await call('select',{selected:['name']})).status,400)
 const old=global.fetch
 try{
 Object.assign(e,{MODEL_URL:'https://example.org',MODEL_KEY:'mock',TEXT_MODEL:'demo'})
 global.fetch=async()=>Response.json({choices:[{message:{content:'还有什么呢？'}}]})
 const f=await (await request({action:'follow',key,value:'散步'})).json()
 assert.equal(f.label,'还有什么呢？')
 assert.equal((await request({action:'follow',key,value:'阅读'})).status,400)
 for(const v of ['散步','阅读']){
 const r=await request({action:'submit',answers:{name:'A',[key]:v},follow:[{id:f.id,answer:'听歌'}]})
 assert.ok(r.ok)
 const row=e.sql.prepare('SELECT answers FROM revisions ORDER BY seq DESC LIMIT 1').get()
 assert.equal(JSON.parse(row.answers)._follow?.[0].answer,v==='散步'?'听歌':undefined)
 }
 }finally{global.fetch=old;e.sql.close()}
})
test('offline chapter followup and trial form',async()=>{
 for(const file of ['专属问卷','测试室与题库']){
 const dom=new JSDOM(readFileSync('../SOULPRINT-'+file+'演示.html','utf8'),{url:'https://p/s/demo',runScripts:'dangerously',beforeParse(w){w.scrollTo=()=>{};w.alert=()=>{}}})
 const w=dom.window,doc=w.document
 try{
 if(file==='专属问卷'){
 doc.querySelector('#begin').click()
 doc.querySelector("[data-action=choose-single]").click()
 doc.querySelector('#follow-area button').click()
 assert.ok(doc.querySelector('#follow-area textarea'))
 doc.querySelectorAll('[data-action=choose-single]')[1].click()
 assert.equal(doc.querySelector('#follow-area textarea'),null)
 }else{
 doc.querySelector('details').open=true
 await new Promise(r=>setTimeout(r,50))
 assert.ok(doc.querySelector('textarea'))
 }
 }finally{w.close()}
 }
})

import {defaults,configure,current} from './site.mjs'
test('site settings isolate self and invitation, maintenance and history',async()=>{
 const e=studioDB()
 e.PUBLIC_HOST='p';e.ADMIN_HOST='a'
 e.sql.exec('INSERT INTO quota(id,capacity,used,traffic,synced) VALUES(1,100,1,50,1)')
 const save=changes=>configure(e.DB,{action:'save',settings:{...defaults,...changes}})
 const get=path=>worker.fetch(new Request('https://p'+path),e)
 const path='/s/'+crypto.randomUUID()
 await save({self:false,notice:'<b>公告</b>'})
 assert.equal((await get('/')).status,503)
 assert.match(await (await get(path)).text(),/&lt;b&gt;公告/)
 await save({invite:false})
 assert.equal((await get(path)).status,503)
 assert.equal((await (await get('/availability')).json()).paused,false)
 await save({maintenance:true})
 assert.equal((await get(path)).status,503)
 assert.equal((await get('/')).status,503)
 assert.equal((await save({name:''})).status,400)
 assert.equal((await current(e.DB)).maintenance,true)
 assert.equal((await (await configure(e.DB,{action:'list'})).json()).rows.length,3)
 e.sql.close()
})
test('mobile library dialog cancellation, recycle and restore',async()=>{
 const dom=new JSDOM(readFileSync('../SOULPRINT-测试室与题库演示.html','utf8'),{runScripts:'dangerously',beforeParse(w){
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(v){this.returnValue=v;this.onclose()}
 }})
 const doc=dom.window.document
 const wait=()=>new Promise(r=>setTimeout(r,25))
 const find=t=>[...doc.querySelectorAll('button')].find(x=>x.textContent===t)
 try{
 doc.querySelectorAll('details')[1].open=true;await wait()
 find('移回候选池').click()
 assert.match(doc.querySelector('dialog.paper-confirm pre').textContent,/商量/)
 doc.querySelector('dialog button').click();await wait()
 find('移回候选池').click()
 doc.querySelector('dialog button:last-child').click();await wait()
 find('恢复到题库').click();await wait()
 assert.ok(find('移回候选池'))
 }finally{dom.window.close()}
})

import {publicAI} from './public-ai.mjs'
test('hosted AI quotas, fixed tasks, retries and content-free records',async()=>{
 const e=studioDB()
 const site={...defaults,hosted:true,calls:2}
 const d={task:'generate',mode:'quick',answers:{name:'仅作测试'},notes:'',request:crypto.randomUUID()}
 const req=async(data,config=site)=>publicAI(e,new Request('https://p/api/self',{method:'POST',headers:{origin:'https://p','content-type':'application/json'},body:JSON.stringify(data)}),config,async(_,task,prompt,im,person)=>{
 assert.equal(task,'public');assert.equal(person,null);assert.ok(prompt.length);return 'sample'
 })
 assert.equal((await req(d,defaults)).status,403)
 assert.equal((await req({...d,task:'trial'})).status,400)
 assert.equal((await req(d)).status,200)
 assert.equal((await req(d)).status,429)
 assert.equal((await req({task:'segment',group:[['本人','仅作测试']],request:crypto.randomUUID()})).status,200)
 assert.equal((await req({...d,request:crypto.randomUUID()})).status,429)
 assert.doesNotMatch(JSON.stringify(e.sql.prepare('SELECT * FROM public_calls').all()),/仅作测试|sample/)
 e.sql.close()
})
test('site migration and audit log do not expose private settings',async()=>{
 const e=studioDB()
 e.sql.prepare('INSERT INTO site_versions(settings) VALUES(?)').run('{"name":"旧网站"}')
 const site=await current(e.DB)
 assert.equal(site.own,true);assert.equal(site.hosted,false)
 assert.equal((await configure(e.DB,{action:'save',settings:{...site,logo:'javascript:bad'}})).status,400)
 assert.equal((await configure(e.DB,{action:'save',settings:site})).status,200)
 const {logs}=await (await configure(e.DB,{action:'list'})).json()
 assert.equal(logs.length,2);assert.doesNotMatch(JSON.stringify(logs),/旧网站/)
 e.sql.close()
})
test('hosted model switch sends only probe metadata',async()=>{
 const read=x=>readFileSync('public/'+x,'utf8')
 const dom=new JSDOM(read('index.html'),{url:'https://p/',runScripts:'outside-only'})
 const w=dom.window
 try{
 let sent
 w.fetch=async(url,opts)=>{
 if(url==='/availability')return Response.json({paused:false,site:{...defaults,hosted:true,calls:5}})
 sent=JSON.parse(opts.body);return Response.json({ok:true,text:'OK'})
 }
 w.scrollTo=()=>{}
 w.eval(['questions','engine','zip','assist','app'].map(x=>read(x+'.js')).join('\n;'))
 await new Promise(r=>setTimeout(r,40))
 const el=s=>w.document.querySelector(s)
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false}
 el('[data-action=open-engine]').click()
 el('#agree').click();el('#accept').click()
 el('#ai-key').value='private'
 el('#source-switch').click()
 assert.ok(el('#engine-fields').hidden)
 el('#ai-test').click()
 await new Promise(r=>setTimeout(r,40))
 assert.deepEqual(Object.keys(sent).sort(),['request','task'])
 assert.equal(sent.task,'probe')
 }finally{w.close()}
})

import {vault} from './vault.mjs'
function vaultDB(){
 const e=studioDB()
 e.BACKUP_KEY=btoa('a'.repeat(32))
 e.sql.exec(`INSERT INTO people(id,note,token,items) VALUES('a','私密备注','old','[]');
 INSERT INTO revisions(person,stamp,answers) VALUES('a',1000,'{"name":"测试","_chat":{"text":"甲：原话"}}');
 INSERT INTO speaker_review VALUES(1,'甲');
 INSERT INTO skills(person,stamp,revision,kind,payload) VALUES('a',1000,1,'编辑','{"result":{"详细版":"温和"},"evidence":{"quote":"原话"}}');
 INSERT INTO trials(skill,edition,message,reply) VALUES(1,'详细版','hello','你好');
 INSERT INTO shots(id,person,source,mime,body,target,ready) VALUES('pic','a','guest','image/png','甲：转写','甲',1);
 UPDATE shot_time SET stamp=1000;
 DELETE FROM jobs;`)
 return e
}
test('encrypted archive restores a detached profile with versions and transcripts',async()=>{
 const e=vaultDB()
 const {file}=await (await vault(e,{action:'backup',id:'a'})).json()
 assert.ok(file&&!file.includes('私密备注'))
 assert.equal((await vault(e,{action:'restore',file:'invalid'})).status,400)
 const {person}=await (await vault(e,{action:'restore',file})).json()
 const get=s=>e.sql.prepare(s).get(person)
 assert.equal(get('SELECT token FROM people WHERE id=?').token,null)
 assert.equal(get('SELECT count(*) n FROM jobs WHERE person=?').n,0)
 assert.equal(get('SELECT source FROM shots WHERE person=?').source,'text')
 assert.equal(get('SELECT body FROM shots WHERE person=?').body,'甲：转写')
 assert.equal(get('SELECT reply FROM trials t JOIN skills s ON s.seq=t.skill JOIN revisions r ON s.revision=r.seq AND s.person=r.person WHERE s.person=?').reply,'你好')
 assert.equal(get('SELECT target FROM revisions JOIN speaker_review ON revision=seq WHERE person=?').target,'甲')
 e.sql.close()
})
test('retention preview, stale plan, bucket failure and scoped cleanup',async()=>{
 const e=vaultDB()
 const call=(action,d={},store)=>vault(e,{action,id:'a',...d},store)
 const preview=async()=> (await call('preview')).json()
 assert.equal((await preview()).rows.length,0)
 await call('policy',{policy:{images:1,text:0,evidence:1,reports:0}})
 const p=await preview()
 assert.equal(p.rows.length,2)
 assert.equal((await call('clean',{digest:'old'})).status,400)
 assert.equal((await call('clean',p,async()=>({status:500}))).status,400)
 assert.equal(e.sql.prepare('SELECT source FROM shots').get().source,'guest')
 assert.ok((await call('clean',p,async(_,k,m)=>{assert.equal(k,'pic');assert.equal(m,'DELETE');return {ok:true}})).ok)
 assert.equal(e.sql.prepare('SELECT body FROM shots').get().body,'甲：转写')
 assert.equal(JSON.parse(e.sql.prepare('SELECT payload FROM skills').get().payload).evidence,null)
 await call('policy',{policy:{images:0,text:1,evidence:0,reports:1}})
 const next=await preview()
 assert.equal(next.rows.length,3)
 await call('clean',next)
 for(const t of ['skills','shots','trials','speaker_review'])assert.equal(e.sql.prepare('SELECT count(*) n FROM '+t).get().n,0)
 assert.deepEqual(JSON.parse(e.sql.prepare('SELECT answers FROM revisions').get().answers),{name:'测试'})
 e.sql.close()
})
test('public rate limit before model dispatch',async()=>{
 const e=studioDB()
 const now=Date.now
 const frozen=now();Date.now=()=>frozen
 try{
 let calls=0
 for(let i=0;i<31;i++){
 const r=new Request('https://p/api/self',{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.7',origin:'https://p','Content-Type':'application/json'},body:JSON.stringify({task:'probe',request:crypto.randomUUID()})})
 const res=await publicAI(e,r,{hosted:true,calls:100},async()=>{calls++;return 'OK'})
 assert.equal(res.status,i<30?200:429)
 }
 assert.equal(calls,30)
 assert.ok(!e.sql.prepare('SELECT bucket FROM burst').get().bucket.includes('192.0.2.7'))
 }finally{Date.now=now;e.sql.close()}
})
test('offline retention demo previews before confirmation',async()=>{
 const dom=new JSDOM(readFileSync('../SOULPRINT-档案管理演示.html','utf8'),{runScripts:'dangerously',beforeParse(w){
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(v){this.returnValue=v;this.onclose()}
 }})
 const doc=dom.window.document,wait=()=>new Promise(r=>setTimeout(r,40))
 try{
 doc.querySelector('details').open=true;await wait()
 assert.match(doc.querySelector('h3').textContent,/2 项/)
 const clean=()=>[...doc.querySelectorAll('button')].find(x=>x.textContent==='核对并清理').click()
 clean();doc.querySelector('dialog button').click();await wait()
 assert.match(doc.querySelector('h3').textContent,/2 项/)
 clean();doc.querySelector('dialog button:last-child').click();await wait()
 assert.match(doc.querySelector('h3').textContent,/0 项/)
 }finally{dom.window.close()}
})
import {cloudConfig} from './cloud-config.mjs'
test('cloud configuration requires separate domains and excludes secret variables',()=>{
 const env={PUBLIC_HOST:'front.example.test',ADMIN_HOST:'admin.example.test',OWNER:'owner@example.test',ACCESS_TEAM:'test',ACCESS_AUD:'local-demo',BUCKET:'demo',REGION:'test',S3_HOST:'bucket.example.test',D1_ID:crypto.randomUUID(),S3_SECRET:'sensitive-value'}
 assert.throws(()=>cloudConfig({}))
 assert.throws(()=>cloudConfig({...env,ADMIN_HOST:env.PUBLIC_HOST}))
 const config=cloudConfig(env)
 assert.doesNotMatch(config,/sensitive-value|S3_SECRET|REPLACE/)
 assert.equal(config.match(/custom_domain=true/g).length,2)
})

import {emailAuth} from './auth.mjs'
test('owner mailbox only, cooldown, attempts, timeout and missing configuration',async()=>{
 const e=studioDB(),old=global.fetch
 Object.assign(e,{OWNER:'admin@example.test',RESEND_API_KEY:'demo',LOGIN_SECRET:'z'.repeat(48)})
 const request=(path,data,cookie='')=>{
 const u=new URL('https://admin.example.test/login/'+path)
 return emailAuth(new Request(u,{method:'POST',headers:{origin:u.origin,cookie},body:JSON.stringify(data)}),e,u)
 }
 let code,calls=0
 global.fetch=async(url,opts)=>{
 const mail=JSON.parse(opts.body)
 assert.deepEqual(mail.to,[e.OWNER]);calls++;code=mail.text.match(/[0-9]{8}/)[0]
 return Response.json({id:'test'})
 }
 try{
 await request('send',{email:'other@example.test'})
 assert.equal(calls,0)
 const data={email:e.OWNER}
 const c=(await request('send',data)).headers.get('set-cookie')
 assert.match(c,/HttpOnly; Secure; SameSite=Strict/)
 assert.equal((await request('send',data)).status,429)
 const verify=value=>request('verify',{...data,code:value},c.split(';')[0])
 const wrong=code==='00000000'?'00000001':'00000000'
 for(let i=0;i<5;i++)assert.equal((await verify(wrong)).status,403)
 assert.equal((await verify(code)).status,403)
 e.sql.exec('UPDATE login_codes SET tries=0,stamp=1')
 assert.equal((await verify(code)).status,403)
 e.LOGIN_SECRET=''
 assert.equal((await request('send',data)).status,503)
 }finally{global.fetch=old;e.sql.close()}
})
test('offline owner login demo uses local code',async()=>{
 const dom=new JSDOM(readFileSync('../SOULPRINT-邮箱登录演示.html','utf8'),{runScripts:'dangerously'})
 try{
 const doc=dom.window.document
 doc.querySelector('button').click()
 await new Promise(r=>setTimeout(r,10))
 doc.querySelector('input[inputmode]').value=doc.querySelector('[role=status]').textContent.match(/[0-9]{8}/)[0]
 doc.querySelectorAll('button')[1].click()
 await new Promise(r=>setTimeout(r,10))
 assert.match(doc.querySelector('h1').textContent,/验证成功/)
 }finally{dom.window.close()}
})
test('storage meter, browser back, saved consent and cleared site data',async()=>{
 const read=x=>readFileSync('public/'+x,'utf8')
 const d=new JSDOM(read('index.html'),{url:'https://p/',runScripts:'outside-only'})
 const w=d.window,el=s=>w.document.querySelector(s),wait=()=>new Promise(r=>setTimeout(r,40))
 try{
 w.fetch=async()=>({ok:true,json:async()=>({paused:false,remaining:70,storage:'35 GB 以上'})})
 w.scrollTo=()=>{}
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false}
 w.eval(['questions','engine','zip','assist','app'].map(x=>read(x+'.js')).join('\n;'))
 await wait()
 const bar=el('.storage-scale')
 assert.equal(bar.getAttribute('aria-valuenow'),'30')
 assert.equal(bar.style.getPropertyValue('--used'),'30%')
 assert.equal(bar.textContent,'')
 const style=w.document.createElement('style')
 style.textContent=read('styles.css')
 w.document.head.append(style)
 assert.notEqual(w.getComputedStyle(bar).display,'none')
 el('[data-action=start]').click();el('#agree').click();el('#accept').click()
 assert.equal(w.localStorage.getItem('soulprint.consent.v1'),'yes')
 assert(el('.survey-layout'))
 assert.equal(w.getComputedStyle(bar).display,'none')
 w.history.back();await wait()
 assert.notEqual(w.getComputedStyle(bar).display,'none')
 assert(el('[data-action=start]'))
 el('[data-action=open-engine]').click()
 assert(w.history.state.overlay)
 el('#ai-key').value='test-only'
 el('#remember-key').checked=true
 el('#ai-save').click();await wait()
 assert.equal(w.localStorage.getItem('soulprint.key.v1'),'test-only')
 assert(!w.history.state.overlay)
 w.localStorage.clear();w.sessionStorage.clear()
 assert.equal(w.localStorage.length,0)
 }finally{w.close()}
})
test('picker consumes system Back and right swipe without closing or resetting AI form',async()=>{
 const read=n=>readFileSync('public/'+n,'utf8')
 const d=new JSDOM(read('index.html'),{url:'https://p/',runScripts:'outside-only'})
 const w=d.window,el=s=>w.document.querySelector(s),wait=()=>new Promise(r=>setTimeout(r,65))
 try{
 w.fetch=async()=>({ok:true,json:async()=>({paused:false})})
 w.scrollTo=()=>{}
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))}
 w.eval(['questions','engine','zip','assist','app','ui'].map(n=>read(n+'.js')).join('\n;'))
 await wait()
 el('[data-action=open-engine]').click()
 el('#agree').click();el('#accept').click();await wait()
 el('#ai-model').value='unfinished'
 for(const mode of ['back','swipe','close']){
 el('#ai-preset-trigger').click()
 assert(el('#picker').open)
 if(mode==='back')w.history.back()
 else if(mode==='close')el('#picker button').click()
 else for(const [type,x] of [['touchstart',52],['touchend',199]]){
 const pts=[{clientX:x,clientY:95}]
 el('.picker-choice').dispatchEvent(Object.assign(new w.Event(type,{bubbles:true}),{touches:type==='touchstart'?pts:[],changedTouches:pts}))
 }
 await wait()
 assert(!el('#picker').open)
 assert(w.history.state.overlay)
 assert(el('#engine-drawer').classList.contains('open'))
 assert.equal(el('#ai-model').value,'unfinished')
 }
 w.history.back();await wait()
 assert(!el('#engine-drawer').classList.contains('open'))
 assert(el('[data-action=start]'))
 }finally{w.close()}
})
test('shared dialogs unwind one at a time and Back cancels destructive actions',async()=>{
 const d=new JSDOM('<select><option>A</option><option>B</option></select><input value="draft">',{url:'https://p/',runScripts:'outside-only'})
 const w=d.window,el=s=>w.document.querySelector(s),wait=()=>new Promise(r=>setTimeout(r,55))
 try{
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(v){this.returnValue=v;this.open=false;this.dispatchEvent(new w.Event('close'))}
 w.eval(readFileSync('public/ui.js','utf8'))
 el('.paper-toggle').click()
 const lower=el('dialog[open]')
 const confirm=w.paperMessage('清除测试',true)
 const message=w.paperMessage('提示')
 assert.equal(w.document.querySelectorAll('dialog[open]').length,3)
 w.history.back();await wait()
 assert.equal(await message,false)
 assert.equal(w.document.querySelectorAll('dialog[open]').length,2)
 w.history.back();await wait()
 assert.equal(await confirm,false)
 assert(lower.open)
 w.history.back();await wait()
 assert(!lower.open)
 assert.equal(el('input').value,'draft')
 assert.equal(el('select').value,'A')
 }finally{w.close()}
})

test('feedback regenerates once and isolates same-scenario trials across versions',async()=>{
 const e=studioDB()
 e.sql.exec(`INSERT INTO people(id,note,items) VALUES('a','秘密备注','[]');
 INSERT INTO revisions(person,answers) VALUES('a','{"_chat":{"text":"甲：本人短句\\n乙：朋友话"}}');
 INSERT INTO speaker_review VALUES(1,'甲')`)
 const prompts=[]
 const ask=async(_,task,t)=>{
 prompts.push(t)
 if(task==='analysis')return JSON.stringify([{ref:'1.1.1',quote:'本人短句',note:'短句'}])
 if(task==='trial'){
 const {persona,history,message}=JSON.parse(t.slice(t.indexOf('{')))
 assert.deepEqual(history,[])
 assert.equal(message,'替我决定好吗')
 return persona.includes('先共情')?'听起来很难。决定还是你来做。':'决定还是你来做。'
 }
 const style=t.includes('先共情')?'先共情，':''
 return JSON.stringify(Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,k==='重大冲突'?'无':style+'不替人决定'])))
 }
 const view=async seq=>(await skills(e,{action:'view',id:'a',seq})).json()
 const call=(seq,action,edition='标准版')=>studio(e,{id:'a',seq,action,edition,key:1,message:'替我决定好吗',feedback:'先共情'},ask)
 await drain(e,ask)
 const old=await view(1)
 assert.equal((await call(1,'talk')).status,200)
 assert.equal((await call(1,'feedback')).status,200)
 await drain(e,ask)
 assert.equal((await call(1,'feedback')).status,400)
 await drain(e,ask)
 assert.equal(e.sql.prepare('SELECT count(*) n FROM skills').get().n,2)
 assert.deepEqual(await view(1),old)
 const next=await view(2)
 assert.equal(next.note.split('先共情').length,2)
 for(const edition of ['详细版','标准版','精简版']){
 assert.equal(old.result[edition],'不替人决定')
 assert.equal(next.result[edition],'先共情，不替人决定')
 assert.equal((await call(2,'talk',edition)).status,200)
 assert.equal((await (await call(2,'history',edition)).json())[0].reply,'听起来很难。决定还是你来做。')
 }
 assert.equal((await (await call(1,'history')).json())[0].reply,'决定还是你来做。')
 assert.doesNotMatch(prompts.join(''),/秘密备注|朋友话/)
 e.sql.close()
})

test('expired fusion is reclaimed once and late completion cannot overwrite the new version',async()=>{
 const e=studioDB()
 e.sql.exec(`INSERT INTO people(id,note,items) VALUES('qa','QA','[]');
 INSERT INTO revisions(person,answers) VALUES('qa','{}')`)
 const output=value=>JSON.stringify(Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,value])))
 let calls=0
 const recover=async()=>{calls++;return output('恢复完成')}
 try{
 await drain(e,async()=>{
 await drain(e,recover)
 assert.equal(calls,0)
 e.sql.exec("UPDATE jobs SET lease=1 WHERE person='qa'")
 await new Promise(r=>setTimeout(r,5))
 await drain(e,recover)
 assert.equal(calls,1)
 return output('迟到结果')
 })
 await drain(e,recover)
 assert.equal(calls,1)
 assert.equal(e.sql.prepare('SELECT state FROM jobs').get().state,'已生成')
 assert.deepEqual(e.sql.prepare('SELECT payload FROM skills').all().map(x=>JSON.parse(x.payload).result.标准版),['恢复完成'])
 }finally{e.sql.close()}
})

test('resume reuses verified analysis, rejects duplicate retries and clears temporary data',async()=>{
 const e=studioDB(),sql=e.sql
 sql.exec(`INSERT INTO people(id,note,items) VALUES('qa','QA','[]');
 INSERT INTO revisions(person,answers) VALUES('qa','{"_chat":{"text":"甲：先等等"}}');
 INSERT INTO speaker_review VALUES(1,'甲')`)
 let analysed=0,generated=0
 const count=()=>sql.prepare('SELECT count(*) n FROM fusion_steps').get().n
 const ask=async(_,task,t)=>{
 if(task==='analysis'){
 analysed++
 return t.includes('JSON 数组')?'[{"ref":"1.1.1","quote":"先等等","note":"等待"}]':'短句'
 }
 generated++
 if(generated===1){
 assert.equal(count(),3)
 const token=sql.prepare('SELECT token FROM jobs').get().token
 await skills(e,{action:'retry',id:'qa'})
 assert.equal(sql.prepare('SELECT token FROM jobs').get().token,token)
 sql.exec('UPDATE jobs SET lease=1')
 await drain(e,ask)
 }
 return JSON.stringify(Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,k])))
 }
 try{
 await drain(e,ask)
 assert.equal(analysed,2)
 assert.equal(generated,2)
 assert.equal(count(),0)
 assert.equal(sql.prepare('SELECT count(*) n FROM skills').get().n,1)
 sql.exec("INSERT INTO supplements VALUES('qa','温和')")
 await drain(e,async(_,task,t)=>{
 if(task==='fusion'){
 assert.equal(count(),3)
 sql.exec("UPDATE supplements SET note='已修改'")
 assert.equal(count(),0)
 }
 return ask(_,task,t)
 })
 assert.equal(sql.prepare('SELECT count(*) n FROM skills').get().n,1)
 assert.equal(sql.prepare('SELECT state FROM jobs').get().state,'等待生成')
 }finally{sql.close()}
})

test('minute cron does not sync storage or reissue a fourth interrupted attempt',async()=>{
 const e=studioDB()
 try{
 e.sql.exec(`INSERT INTO people(id,note,items) VALUES('qa','QA','[]');
 INSERT INTO revisions(person,answers) VALUES('qa','{}');
 UPDATE jobs SET state='生成中',lease=1;
 INSERT INTO fusion_steps SELECT person,token,'attempt','3',9999999999999 FROM jobs;`)
 await worker.scheduled({cron:'* * * * *'},e,{})
 assert.match(e.sql.prepare('SELECT state FROM jobs').get().state,/已暂停/)
 assert.equal(e.sql.prepare('SELECT count(*) n FROM fusion_steps').get().n,0)
 assert.equal(e.sql.prepare('SELECT count(*) n FROM usage_log').get().n,0)
 await worker.scheduled({cron:'* * * * *'},e,{})
 assert.equal(e.sql.prepare('SELECT count(*) n FROM skills').get().n,0)
 }finally{e.sql.close()}
})

test('overlapping queue ticks take separate profiles and preserve answers on reverse completion',async()=>{
 const e=studioDB()
 const entered=Promise.withResolvers(),release=Promise.withResolvers()
 const order=[]
 const ask=async(_,task,prompt,image,id)=>{
 order.push(id)
 if(id==='first'){
 entered.resolve()
 await release.promise
 }
 const label=prompt.includes('松果样例')?'松果':'小岚'
 return JSON.stringify(Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,label])))
 }
 try{
 e.sql.exec(`INSERT INTO people(id,note,items) VALUES
 ('first','私有甲','[{"id":"q","label":"称呼"}]'),
 ('second','私有乙','[{"id":"q","label":"称呼"}]');
 INSERT INTO revisions(person,answers) VALUES('first','{"q":"小岚"}'),('second','{"q":"松果样例"}');`)
 const first=drain(e,ask)
 await entered.promise
 await drain(e,ask)
 await drain(e,ask)
 assert.deepEqual(order,['first','second'])
 assert.equal(e.sql.prepare('SELECT person FROM skills').get().person,'second')
 release.resolve()
 await first
 const rows=e.sql.prepare('SELECT person,payload FROM skills ORDER BY seq').all()
 assert.deepEqual(rows.map(r=>[r.person,JSON.parse(r.payload).result.标准版]),[['second','松果'],['first','小岚']])
 assert.equal(e.sql.prepare('SELECT count(*) n FROM fusion_steps').get().n,0)
 }finally{release.resolve();e.sql.close()}
})

test('analysis errors hide raw output and a manual retry waits behind pending profiles',async()=>{
 const e=studioDB()
 try{
 e.sql.exec(`INSERT INTO people(id,note,items) VALUES ('a','甲','[]'),('b','乙','[]');
 INSERT INTO revisions(person,answers) VALUES('a','{"_chat":{"text":"甲：先等等"}}');
 INSERT INTO speaker_review VALUES(1,'甲');
 INSERT INTO revisions(person,answers) VALUES('b','{}');`)
 const state=()=>e.sql.prepare("SELECT state FROM jobs WHERE person='a'").get().state
 await drain(e,async()=>'{私人内容}')
 assert.match(state(),/聊天分析.*证据列表/)
 assert.doesNotMatch(state(),/私人内容/)
 await skills(e,{action:'retry',id:'a'})
 const order=[]
 await drain(e,async(_,task,t,img,id)=>{order.push(id);throw Error()})
 assert.deepEqual(order,['b'])
 await drain(e,async()=>JSON.stringify([{ref:'1.1.1',quote:'别人的话',note:'错误'}]))
 assert.match(state(),/聊天分析.*本人原话/)
 assert.equal(e.sql.prepare('SELECT count(*) n FROM skills').get().n,0)
 }finally{e.sql.close()}
})

test('chat evidence rejection categories keep exact speaker and quote checks',async()=>{
 const sources=[{target:'甲',body:'乙：其他内容\n甲：先等等'}]
 for(const [data,code] of [
 [[], 'EMPTY_EVIDENCE'],
 [[{ref:'1.1.1',quote:'其他内容',note:'内容'}],'BAD_REF'],
 [[{ref:'1.2.1',quote:'先等等。',note:'内容'}],'NO_QUOTES'],
 [[{ref:'1.2.1',quote:'先等等',note:' '}],'NO_NOTE']
 ])await assert.rejects(analyse(sources,async()=>JSON.stringify(data)),{code})
})
test('analysis truncation across providers is metered and never parsed as evidence',async()=>{
 const e=studioDB(),old=global.fetch
 e.AI_MASTER_KEY=btoa('x'.repeat(32))
 try{
 for(const [format,response] of Object.entries({
 openai:{choices:[{finish_reason:'length'}]},
 anthropic:{stop_reason:'max_tokens'},
 gemini:{candidates:[{finishReason:'MAX_TOKENS'}]}
 })){
 await control(e,{action:'provider',format,model:'mock',name:format,key:'mock',baseUrl:'https://example.org',priceIn:2,priceOut:8})
 const {id}=e.sql.prepare('select id from providers where format=?').get(format)
 global.fetch=async()=>Response.json(response)
 await assert.rejects(run(e,'analysis','内容',null,null,id),{code:'ANALYSIS_TRUNCATED'})
 }
 assert.equal(e.sql.prepare('select count(*) n from usage_log').get().n,3)
 }finally{global.fetch=old;e.sql.close()}
})

test('analysis service failure omits provider response and private data',async()=>{
 const e={...studioDB(),MODEL_URL:'https://example.org',MODEL_KEY:'mock',TEXT_MODEL:'mock'}
 const old=global.fetch
 try{
 global.fetch=async()=>new Response('private',{status:503})
 await assert.rejects(run(e,'analysis','test'),{code:'MODEL_SERVICE',message:'模型请求失败，请检查地址、权限及余额'})
 }finally{global.fetch=old;e.sql.close()}
})

test('diagnostic hints are visible to the owner without exposing rejected text',async()=>{
 const e=studioDB()
 try{
 e.sql.exec(`INSERT INTO people(id,note,items) VALUES ('a','甲','[]');
 INSERT INTO revisions(person,answers) VALUES('a','{"_chat":{"text":"甲：先等等"}}');
 INSERT INTO speaker_review VALUES(1,'甲');`)
 for(const [response,hint] of [
 [[],/空列表/],
 [[{ref:'2.1.1',quote:'私人内容',note:'说明'}],/编号/],
 [[{ref:'1.1.1',quote:'私人内容',note:'说明'}],/引文/],
 [[{ref:'1.1.1',quote:'先等等',note:''}],/缺少分析说明/],
 ['ANALYSIS_TRUNCATED',/聊天分析输出达到上限/],
 ['MODEL_SERVICE',/模型请求失败/],
 ['MONTH_LIMIT',/预算已用完/]
 ]){
 await skills(e,{id:'a',action:'retry'})
 await drain(e,async()=>{
 if(typeof response==='string')throw Object.assign(Error('私人内容'),{code:response})
 return JSON.stringify(response)
 })
 const {state,rows}=await (await skills(e,{id:'a',action:'list'})).json()
 assert.match(state,hint)
 assert.doesNotMatch(state,/私人内容/)
 assert.equal(rows.length,0)
 assert.equal(e.sql.prepare('select count(*) n from fusion_steps').get().n,0)
 }
 }finally{e.sql.close()}
})

test('guest screenshot before submission enters fusion only as confirmed speaker evidence',async()=>{
 const e=Object.assign(studioDB(),{S3_KEY:'mock',S3_SECRET:'mock',REGION:'cn-east-1',BUCKET:'example',S3_HOST:'example.org'})
 const old=global.fetch
 try{
 const {url}=await (await manage(e.DB,'p',{action:'create',note:'私有验收备注',quick:true})).json()
 const {id}=e.sql.prepare('SELECT id FROM people').get()
 const post=(data,cookie='')=>respond(e.DB,new Request(url,{method:'POST',headers:{origin:'https://p',cookie},body:JSON.stringify(data)}),e)
 const start=await post({action:'start'})
 const cookie=start.headers.get('set-cookie').split(';')[0]
 assert.equal((await start.json()).items.length,52)
 global.fetch=async()=>new Response('mock')
 const uploaded=await respond(e.DB,new Request(url,{method:'POST',headers:{origin:'https://p',cookie,'X-Shot':'1','content-type':'image/png','content-length':'8'},body:Uint8Array.of(137,80,78,71,13,10,26,10)}),e)
 assert.deepEqual(await uploaded.json(),{ok:true})
 const {id:key,source,target}=e.sql.prepare('SELECT * FROM shots WHERE ready=1').get()
 assert.equal(source,'guest')
 assert.equal(target,'')
 const body='甲：周末想去看展吗？\n小岚：我先看看时间，晚上告诉你。'
 const confirm=await material(e,new Request('https://p/materials',{method:'POST',body:JSON.stringify({id,key,action:'confirm',target:'小岚',body})}))
 assert.ok(confirm.ok)
 assert.equal(e.sql.prepare('SELECT count(*) n FROM jobs').get().n,0)
 assert.deepEqual(await (await post({action:'submit',answers:{name:'小岚'}},cookie)).json(),{ok:true})
 const prompts=[]
 await drain(e,async(_,task,p)=>{
 prompts.push(p)
 if(task==='fusion')return JSON.stringify(Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,k])))
 return JSON.stringify([{ref:'1.2.1',quote:'我先看看时间',note:'先确认时间'}])
 })
 assert.doesNotMatch(prompts.join(''),/私有验收备注|周末想去看展吗/)
 const saved=JSON.parse(e.sql.prepare('SELECT payload FROM skills').get().payload)
 assert.equal(saved.evidence.sources[0].source,'guest')
 assert.equal(saved.evidence.sections[0][0].quote,'我先看看时间')
 assert.equal(Object.keys(saved.result).length,8)
 }finally{global.fetch=old;e.sql.close()}
})

test('overlapping screenshots keep the first verified speaker line and original source indexes',async()=>{
 const shot=(id,target,body)=>({id,source:'guest',target,body})
 const first=shot('a','小岚','甲：对方问句\r\n小岚：晚点聊。\r\n小岚：收到\r\n小岚：收到')
 const sources=[
 first,
 shot('b','未知','甲：未确认内容\n甲：明天见'),
 shot('c','右方','左方：他人的话\n右方: 晚点聊。 \n右方：明天见'),
 {...first,id:'d'}
 ]
 const expected=[
 {ref:'1.2.1',raw:'晚点聊。'},
 {ref:'1.3.1',raw:'收到'},
 {ref:'1.4.1',raw:'收到'},
 {ref:'3.3.1',raw:'明天见'}
 ]
 assert.deepEqual(splitEvidence(sources),{chunks:[expected],excluded:1,duplicates:4})
 const report=await analyse(sources,async prompt=>{
 assert.doesNotMatch(prompt,/对方问句|未确认内容|他人的话/)
 if(!prompt.includes('仅返回 JSON'))return '已汇总'
 return JSON.stringify([
 {ref:'3.2.1',quote:'晚点聊。',note:'重复材料'},
 {ref:'3.1.1',quote:'他人的话',note:'他人'},
 {ref:'1.2.1',quote:'明天见',note:'错行'},
 {ref:'3.3.1',quote:'明天见',note:'道别'}
 ])
 })
 assert.deepEqual(report.sections,[[{ref:'3.3.1',quote:'明天见',note:'道别'}]])
 assert.equal(report.sources[2].id,'c')
 assert.equal(report.duplicates,4)
})

test('guest exact retry is scoped, respects photo closure and recovers an abandoned PUT',async()=>{
 const e=Object.assign(studioDB(),{S3_KEY:'mock',S3_SECRET:'mock',REGION:'cn-east-1',BUCKET:'example',S3_HOST:'example.org'})
 const old=global.fetch
 let puts=0
 global.fetch=async()=>{puts++;return new Response('mock')}
 try{
 e.sql.exec("INSERT INTO people(id,note,items) VALUES ('a','a','[]'),('b','b','[]')")
 const send=(id='a')=>upload(e,new Request('https://p/',{method:'POST',headers:{'content-type':'image/png','content-length':'8'},body:Uint8Array.of(137,80,78,71,13,10,26,10)}),id,'guest')
 assert.ok((await send()).ok)
 assert.deepEqual(await (await send()).json(),{ok:true,duplicate:true})
 assert.ok((await send('b')).ok)
 assert.equal(puts,2)
 e.sql.exec("INSERT INTO photo_off VALUES('a')")
 assert.equal((await send()).status,400)
 e.sql.exec("DELETE FROM photo_off")
 e.sql.prepare("UPDATE shots SET ready=? WHERE person='a'").run(-Date.now())
 assert.equal((await send()).status,400)
 e.sql.exec("UPDATE shots SET ready=-1 WHERE person='a'")
 assert.ok((await send()).ok)
 assert.equal(puts,3)
 e.sql.exec("UPDATE shots SET source='text' WHERE person='a'")
 assert.ok((await send()).ok)
 assert.equal((await send()).status,200)
 assert.equal(puts,4)
 assert.equal(e.sql.prepare('SELECT count(*) n FROM shots WHERE ready=1').get().n,3)
 }finally{global.fetch=old;e.sql.close()}
})

test('admin image and transcript controls show progress and retry the retained payload',async()=>{
 const {review}=await import('./review.mjs')
 const dom=new JSDOM('<main></main>',{runScripts:'outside-only'})
 const w=dom.window,d=w.document
 try{
 let failed=true
 const receipts=[]
 w.fetch=async(_,opts)=>{
 if(!opts.headers['X-Person']&&JSON.parse(opts.body).action!=='text')return Response.json([])
 receipts.push(opts.headers['X-Upload-Id'])
 if(failed)throw new TypeError('offline')
 return Response.json({ok:true})
 }
 w.eval('('+review.toString()+')(document.querySelector("main"),"mock")')
 assert.equal(d.querySelector('label.disk-mode').firstElementChild.type,'checkbox')
 const input=d.querySelector('input[type=file]')
 Object.defineProperty(input,'files',{value:[new w.File(['mock'],'a.png',{type:'image/png'})]})
 for(const label of ['管理员上传','添加并等待核对']){
 const button=[...d.querySelectorAll('button')].find(b=>b.textContent===label)
 const bar=button.nextElementSibling
 const txt=d.querySelector('textarea')
 txt.value='小岚：我先看看'
 failed=true
 const sending=button.onclick()
 assert.equal(bar.hidden,false)
 await sending
 assert.equal(button.textContent,'重试上传')
 assert.equal(bar.hidden,true)
 assert.equal(txt.value,'小岚：我先看看')
 failed=false
 await button.onclick()
 assert.equal(button.textContent,label)
 assert.equal(bar.value,1)
 assert.ok(receipts.at(-1))
 assert.equal(receipts.at(-1),receipts.at(-2))
 }
 assert.notEqual(receipts[0],receipts[2])
 }finally{w.close()}
})

test('lost answer acknowledgement and concurrent retries keep one revision and one fusion job',async()=>{
 const e=studioDB()
 try{
 const {url}=await (await manage(e.DB,'p',{action:'create',quick:true,note:'同批重试'})).json()
 const call=(payload,cookie='')=>respond(e.DB,new Request(url,{method:'POST',headers:{origin:'https://p',cookie},body:JSON.stringify(payload)}))
 const start=await call({action:'start'})
 const cookie=start.headers.get('set-cookie').split(';')[0]
 const submit={action:'submit',answers:{name:'小岚'},request:crypto.randomUUID()}
 const count=()=>e.sql.prepare('SELECT count(*) n FROM revisions').get().n
 const token=()=>e.sql.prepare('SELECT token FROM jobs').get().token
 const responses=await Promise.all([call(submit,cookie),call(submit,cookie)])
 assert.ok(responses.every(r=>r.ok))
 const job=token()
 assert.deepEqual(await (await call(submit,cookie)).json(),{ok:true})
 assert.equal(count(),1);assert.equal(token(),job)
 assert.equal((await call(submit)).status,403)
 assert.equal((await call({...submit,answers:{name:'新昵称'}},cookie)).status,409)
 assert.equal(count(),1)
 const opened=await (await call({action:'start'},cookie)).json()
 assert.deepEqual(opened.answers,{name:'小岚'})
 assert.ok((await call({...submit,request:crypto.randomUUID()},cookie)).ok)
 assert.equal(count(),2)
 assert.notEqual(token(),job)
 const {id}=e.sql.prepare('SELECT id FROM people').get()
 await manage(e.DB,'p',{action:'revoke',id})
 assert.equal((await call(submit,cookie)).status,403)
 }finally{e.sql.close()}
})

test('admin retry after lost receipt does not store another image or text or remove review',async()=>{
 const e=Object.assign(studioDB(),{S3_KEY:'mock',S3_SECRET:'mock',REGION:'cn-east-1',BUCKET:'example',S3_HOST:'example.org'})
 const old=global.fetch
 let puts=0
 global.fetch=async()=>{puts++;return new Response('mock')}
 try{
 e.sql.exec("INSERT INTO people(id,note,items) VALUES ('a','a','[]'),('b','b','[]')")
 const request=crypto.randomUUID()
 const imageUpload=(id,key=request)=>material(e,new Request('https://p/materials',{method:'POST',headers:{'X-Upload-Id':key,'X-Person':id,'content-type':'image/png','content-length':'8'},body:Uint8Array.of(137,80,78,71,13,10,26,10)}))
 const textUpload=(id,body='小岚：收到')=>material(e,new Request('https://p/materials',{method:'POST',headers:{'X-Upload-Id':request},body:JSON.stringify({id,action:'text',body})}))
 assert.deepEqual(await (await imageUpload('a')).json(),{ok:true})
 assert.deepEqual(await (await textUpload('a')).json(),{ok:true})
 e.sql.exec("UPDATE shots SET target='小岚',body='小岚：核对完毕' WHERE person='a'")
 for(const fn of [imageUpload,textUpload])assert.deepEqual(await (await fn('a')).json(),{ok:true,duplicate:true})
 assert.equal(puts,1)
 assert.equal(e.sql.prepare("select count(*) n from shots where body='小岚：核对完毕'").get().n,2)
 assert.ok((await imageUpload('b')).ok)
 assert.ok((await imageUpload('a',crypto.randomUUID())).ok)
 assert.ok((await textUpload('a','小岚：新内容')).ok)
 assert.equal(puts,3)
 assert.equal(e.sql.prepare("select count(*) n from shots").get().n,5)
 }finally{global.fetch=old;e.sql.close()}
})

function setupInviteWindow(w){
 w.scrollTo=()=>{}
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(value=''){
 this.returnValue=value;this.open=false;this.dispatchEvent(new w.Event('close'))
 }
}
function uploadPage(fetcher){
 const items=chapters.flatMap(c=>c.questions.filter(q=>q.depth===1).map(q=>({...q,chapter:c.title})))
 const dom=new JSDOM(survey,{runScripts:'dangerously',url:'https://p/s/demo',beforeParse(w){
 setupInviteWindow(w)
 w.fetch=async(_,opts)=>opts.headers?.['X-Shot']?fetcher('image',opts):JSON.parse(opts.body).action==='start'?Response.json({items,enabled:true,photos:true,answers:{name:'小岚'}}):fetcher('submit',opts)
 }})
 const w=dom.window
 const find=s=>w.document.querySelector(s)
 const files=(...names)=>{
 const input=find('.assist input[type=file]')
 const batch=names.map(name=>new w.File(['png'],name+'.png',{type:'image/png'}))
 Object.defineProperty(input,'files',{value:batch,configurable:true})
 input.dispatchEvent(new w.Event('change'))
 }
 const chapter=()=>{for(let i=0;i<6;i++)find('.nav-next').click()}
 const wait=()=>new Promise(resolve=>setTimeout(resolve,25))
 return {w,files,find,chapter,wait}
}
test('pending screenshots prompt before submission and never get included in an answer-only request',async()=>{
 const calls=[]
 const {w,find,files,chapter,wait}=uploadPage((type,opts)=>{
 calls.push({type,data:JSON.parse(opts.body)})
 return Response.json({ok:true})
 })
 try{
 find('#begin').click();await wait()
 files('a','b')
 chapter()
 find('.nav-next').click();await wait()
 const dialog='dialog[aria-label="截图尚未确认"]'
 assert.match(find(dialog).textContent,/2 张/)
 find(dialog+' button').click();await wait()
 assert.equal(calls.length,0)
 assert.ok(find('.assist').open)
 find('.nav-next').click();await wait()
 find(dialog+' button:last-child').click();await wait()
 assert.equal(calls.length,1)
 assert.equal(calls[0].type,'submit')
 assert.deepEqual(Object.keys(calls[0].data).sort(),['action','answers','follow','request'])
 assert.match(find('#app').textContent,/答卷已提交/)
 find('#again').click()
 assert.doesNotMatch(find('.assist [role=status]').textContent,/已选择/)
 }finally{w.close()}
})
test('guest timeout, rejected image and acknowledged retry keep the progress, skipped count and order',async()=>{
 const sent=[]
 const {w,find,files,wait}=uploadPage((type,opts)=>{
 sent.push(opts.body.name)
 if(sent.length===1)return Response.json({error:'格式无效',code:'INVALID_IMAGE'},{status:400})
 if(sent.length===2)return new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(new w.DOMException('timeout','AbortError'))))
 return Response.json({ok:true,duplicate:true})
 })
 try{
 find('#begin').click();await wait()
 const real=w.setTimeout
 w.setTimeout=(fn,ms,...args)=>real(fn,ms===60000?5:ms,...args)
 files('bad','good')
 const button=find('.assist button')
 button.click();await wait()
 assert.equal(find('.assist progress').value,1)
 assert.match(button.textContent,/重试剩余 1 张/)
 assert.match(find('.assist [role=status]').textContent,/无需重新选图/)
 button.click();await wait()
 assert.deepEqual(sent,['bad.png','good.png','good.png'])
 const result=find('.assist [role=status]').textContent
 assert.match(result,/已确认 1 张截图已保存/)
 assert.match(result,/跳过 1 张/)
 assert.doesNotMatch(result,/已上传 0 张/)
 }finally{w.close()}
})
test('same answers retry reuses request ID until acknowledgement then starts a fresh submission',async()=>{
 const sent=[]
 const {w,find,chapter,wait}=uploadPage((type,opts)=>{
 sent.push(JSON.parse(opts.body))
 if(sent.length===1)throw new TypeError('lost response')
 return Response.json({ok:true})
 })
 try{
 find('#begin').click();await wait()
 chapter();find('.nav-next').click();await wait()
 assert.match(find('.nav-next').textContent,/重试提交/)
 find('dialog[open] button').click();await wait()
 find('.nav-next').click();await wait()
 assert.equal(sent[0].request,sent[1].request)
 assert.ok(sent[0].request)
 find('#again').click();chapter();find('.nav-next').click();await wait()
 assert.notEqual(sent[2].request,sent[0].request)
 }finally{w.close()}
})

async function completeLongInvitation(t,{cap=0}={}){
 const e=studioDB()
 t.after(()=>e.sql.close())
 e.PUBLIC_HOST='p'
 e.sql.exec('INSERT INTO quota(id,capacity,used,traffic,synced) VALUES(1,100,1,50,1)')
 const {url}=await (await manage(e.DB,e.PUBLIC_HOST,{action:'create',quick:false,note:'长答卷重试'})).json()
 if(cap)e.sql.prepare('INSERT INTO limits(person,cap) SELECT id,? FROM people').run(cap)
 const page=await worker.fetch(new Request(url),e)
 assert.equal(page.status,200)
 const {window:w,cookieJar}=new JSDOM(await page.text(),{url,runScripts:'dangerously',beforeParse:setupInviteWindow})
 t.after(()=>w.close())
 const find=s=>w.document.querySelector(s)
 const waitFor=s=>t.waitFor(()=>assert.ok(find(s),s),{interval:10,timeout:3000})
 const type=(selector,value)=>{
  const input=find(selector)
  input.value=value
  input.dispatchEvent(new w.Event('input',{bubbles:true}))
 }
 const revisions=()=>e.sql.prepare('SELECT person,seq,stamp,answers FROM revisions ORDER BY seq').all()
 const job=()=>e.sql.prepare('SELECT person,token,state,lease FROM jobs').get()
 const attempts=[]
 let committed
 // Forward the page's requests and device cookie to the local Worker. Lose only the first successful reply.
 w.AbortController=AbortController
 w.fetch=async(path,opts)=>{
  const target=new URL(path,w.location.href)
  const headers={...opts.headers,origin:w.location.origin,cookie:cookieJar.getCookieStringSync(target.href)}
  const res=await worker.fetch(new Request(target,{...opts,headers}),e)
  const binding=res.headers.get('set-cookie')
  if(binding)cookieJar.setCookieSync(binding,target.href)
  const payload=JSON.parse(opts.body)
  if(payload.action==='submit'){
   attempts.push(payload)
   if(attempts.length===1&&res.ok){
    committed={receipt:await res.json(),rows:revisions(),job:job()}
    throw new TypeError('lost response')
   }
  }
  return res
 }
 find('#begin').click()
 await waitFor('#input-name')
 const expected={name:'小岚',extraNote:'第一份落款'}
 for(const [i,chapter] of chapters.entries()){
  if(i)find('.nav-next').click()
  assert.equal(find('.rail-item.current .rail-title').textContent,chapter.title)
  for(const q of chapter.questions){
   if(q.type==='textarea')type('#input-'+q.id,expected[q.id])
   else{
    find('#q-'+q.id+' button').click()
    expected[q.id]=q.type==='scale'?1:q.type==='multi'?[q.options[0]]:q.options[0]
   }
  }
 }
 assert.equal(w.document.querySelectorAll('.rail-item.done').length,7)
 assert.match(find('#progress-text').textContent,/204\s*\/\s*204/)
 assert.match(find('.nav-next').textContent,/提交答卷/)

 const loseReceipt=async()=>{
  find('.nav-next').click()
  await waitFor('dialog[open] button')
  assert.match(find('#msg').textContent,/未收到提交确认/)
  assert.match(find('.nav-next').textContent,/重试提交/)
  assert.equal(attempts.length,1)
  assert.ok(attempts[0].request)
  assert.equal(Object.keys(attempts[0].answers).length,204)
  assert.equal(committed?.receipt.ok,true)
  assert.equal(committed.rows.length,1)
  assert.deepEqual(JSON.parse(committed.rows[0].answers),{...expected,_request:attempts[0].request})
  assert.ok(committed.job?.token)
  assert.equal(committed.job.person,committed.rows[0].person)
  assert.equal(committed.job.state,'等待生成')
  find('dialog[open] button').click()
 }
 const retry=async()=>{
  find('.nav-next').click()
  await waitFor('#again')
  assert.equal(find('#app h2').textContent,'答卷已提交')
  assert.doesNotMatch(find('#msg').textContent,/未收到提交确认/)
  assert.equal(attempts.length,2)
  assert.equal(attempts[1].request,attempts[0].request,'Retry must keep the original request ID')
  assert.deepEqual(attempts[1],attempts[0],'Retry must send the original answers and follow-ups')
  assert.deepEqual(revisions(),committed.rows)
  assert.deepEqual(job(),committed.job)
 }
 const edit=()=>{
  find('#again').click()
  assert.equal(find('#input-name').value,expected.name)
  find('.rail-item[data-index="6"]').click()
  assert.equal(find('#input-extraNote').value,expected.extraNote)
 }
 const submitRevision=async changes=>{
  find('.nav-next').click()
  await waitFor('#again')
  assert.equal(attempts.length,3)
  assert.ok(attempts[2].request)
  assert.notEqual(attempts[2].request,attempts[0].request)
  const rows=revisions()
  assert.equal(rows.length,2)
  assert.deepEqual(rows[0],committed.rows[0])
  assert.equal(rows[1].person,rows[0].person)
  assert.deepEqual(JSON.parse(rows[1].answers),{...expected,...changes,_request:attempts[2].request})
  const nextJob=job()
  assert.ok(nextJob?.token)
  assert.notEqual(nextJob.token,committed.job.token)
  assert.equal(nextJob.state,'等待生成')
 }
 return {w,sql:e.sql,find,waitFor,type,loseReceipt,retry,edit,submitRevision}
}

test('204-question invitation retries a committed submission, clears the error and preserves both revisions after editing',async t=>{
 const page=await completeLongInvitation(t)
 await page.loseReceipt()
 await page.retry()
 page.edit()
 const extraNote='改答后的落款'
 page.type('#input-extraNote',extraNote)
 await page.submitRevision({extraNote})
})

test('late unanswered follow-up keeps the 204-question retry unchanged and a later answer is saved',async t=>{
 const page=await completeLongInvitation(t,{cap:1})
 const {w,sql,find}=page
 // Use the Worker's cached follow-up path. Hold only the response to the page.
 const question={id:crypto.randomUUID(),parent:'extraNote',label:'跟熟悉的朋友会怎么说？'}
 const digest=hash('sha256',JSON.stringify(find('#input-extraNote').value))
 sql.prepare('INSERT INTO followups(id,person,qid,digest,label) SELECT ?,id,?,?,? FROM people')
  .run(question.id,question.parent,digest,question.label)
 const send=w.fetch,release=Promise.withResolvers()
 let followStatus
 w.fetch=async(path,opts)=>{
  const res=await send(path,opts)
  if(JSON.parse(opts.body).action==='follow'){
   followStatus=res.status
   await release.promise
  }
  return res
 }
 find('#follow-area button').click()
 await t.waitFor(()=>assert.equal(followStatus,200),{interval:10,timeout:3000})
 assert.equal(find('#follow-area textarea'),null)
 await page.loseReceipt()
 assert.equal(find('#follow-area textarea'),null)
 release.resolve()
 await page.waitFor('#follow-area textarea')
 assert.equal(find('#follow-area textarea').value,'')
 assert.ok(find('#follow-area').textContent.includes(question.label))
 await page.retry()

 page.edit()
 const answer='我会先问一句，你还好吗？'
 page.type('#follow-area textarea',answer)
 await page.submitRevision({_follow:[{...question,answer}]})
})

test('backup retries restore one profile while deliberately importing again is independent',async()=>{
 const e=vaultDB()
 try{
 const {file}=await (await vault(e,{action:'backup',id:'a'})).json()
 const action={action:'restore',file,request:crypto.randomUUID()}
 const results=await Promise.all([vault(e,action),vault(e,action)])
 const [a,b]=await Promise.all(results.map(x=>x.json()))
 assert.ok(a.person)
 assert.equal(a.person,b.person)
 assert.equal([a,b].filter(x=>x.duplicate).length,1)
 assert.equal(e.sql.prepare("SELECT count(*) n FROM audit WHERE event='恢复文字档案'").get().n,1)
 assert.equal(e.sql.prepare("SELECT count(*) n FROM people").get().n,2)
 assert.equal(e.sql.prepare("SELECT count(*) n FROM revisions").get().n,2)
 assert.equal(e.sql.prepare("SELECT count(*) n FROM jobs").get().n,0)
 const later=await (await vault(e,{...action,request:crypto.randomUUID()})).json()
 assert.notEqual(later.person,a.person)
 assert.equal(e.sql.prepare("SELECT count(*) n FROM people").get().n,3)
 }finally{e.sql.close()}
})

test('guest understands rejected uploads and can keep answering without sharing the file',async()=>{
 const {w,find,files,wait}=uploadPage(()=>Response.json({error:'邀请人已关闭上传',code:'PHOTO_LIMIT'},{status:400}))
 try{
 find('#begin').click();await wait()
 files('a')
 find('.assist button').click();await wait()
 assert.match(find('.assist [role=status]').textContent,/关闭上传/)
 assert.doesNotMatch(find('.assist [role=status]').textContent,/直接重试/)
 assert.equal(find('.assist input[type=file]').disabled,false)
 assert.equal(find('.nav-next').disabled,false)
 }finally{w.close()}
})

test('offline demo pauses a multi-image transfer once and resumes without any network',async()=>{
 let networkCalls=0
 const demo=readFileSync('../SOULPRINT-专属问卷演示.html','utf8')
 const dom=new JSDOM(demo,{url:'file:///local-qa.html',runScripts:'dangerously',beforeParse(w){
 w.scrollTo=()=>{}
 w.fetch=()=>{networkCalls++;throw Error('unexpected network')}
 const real=w.setTimeout
 w.setTimeout=(fn,ms,...args)=>real(fn,ms===1100?5:ms,...args)
 }})
 try{
 const w=dom.window,find=s=>w.document.querySelector(s)
 assert.doesNotMatch(survey,/demoDisconnect|模拟中断，第/)
 find('#demoDisconnect').click()
 find('#demoChat').click()
 find('#begin').click()
 const input=find('.assist input[multiple]')
 const files=['a','b','c'].map(name=>new w.File(['fixture'],name+'.png',{type:'image/png'}))
 Object.defineProperty(input,'files',{value:files})
 input.dispatchEvent(new w.Event('change'))
 const button=find('.assist button'),bar=find('.assist progress')
 const sending=button.onclick()
 assert.equal(bar.hidden,false)
 assert.equal(button.disabled,true)
 await sending
 assert.match(button.textContent,/重试剩余 2 张/)
 assert.match(find('.assist [role=status]').textContent,/模拟中断/)
 assert.equal(bar.value,1)
 await button.onclick()
 assert.match(find('.assist [role=status]').textContent,/未发送 · 3 张/)
 assert.equal(bar.value,3)
 assert.equal(networkCalls,0)
 }finally{dom.window.close()}
})

test('admin unreadable TXT preserves the draft, prevents stale upload and allows a clean retry',async()=>{
 const {review}=await import('./review.mjs')
 const dom=new JSDOM('<main></main>',{runScripts:'outside-only'})
 const w=dom.window,d=w.document
 try{
 w.TextDecoder=TextDecoder
 const messages=[]
 w.paperMessage=text=>messages.push(text)
 w.eval('('+review.toString()+')(document.querySelector("main"),"mock")')
 const input=d.querySelector('input[accept=".txt"]')
 const text=d.querySelector('textarea')
 const retry=[...d.querySelectorAll('button')].find(b=>b.textContent==='重试读取 TXT')
 const send=[...d.querySelectorAll('button')].find(b=>b.textContent==='添加并等待核对')
 text.value='小岚：草稿'
 let once=true
 Object.defineProperty(input,'files',{value:[{size:10,arrayBuffer:async()=>{
 if(once){once=false;return new Uint8Array([255]).buffer}
 return new TextEncoder().encode('小岚：晚点聊。').buffer
 }}]})
 const reading=input.onchange()
 assert.ok(send.disabled)
 await reading
 assert.equal(text.value,'小岚：草稿')
 assert.ok(send.disabled&&!retry.hidden)
 assert.match(messages[0],/原有文字已保留/)
 await retry.onclick()
 assert.equal(text.value,'小岚：晚点聊。')
 assert.ok(!send.disabled&&retry.hidden)
 }finally{w.close()}
})

test('backup recovery retry reuses the selection identifier until a new file is chosen',async()=>{
 const {vaultUI}=await import('./vault-ui.mjs')
 const dom=new JSDOM('<main></main>',{runScripts:'outside-only'})
 const w=dom.window,d=w.document
 try{
 const calls=[]
 w.paperConfirm=async()=>true
 w.mock=async(action,opts)=>{
 calls.push(opts.request)
 if(calls.length===1)throw new TypeError('offline')
 return {person:'fixture',duplicate:calls.length===2}
 }
 w.eval('('+vaultUI.toString()+')(document.querySelector("main"),null,window.mock)')
 const input=d.querySelector('input'),button=d.querySelector('button')
 Object.defineProperty(input,'files',{value:[{name:'qa.soulprint',text:async()=>'local fixture'}]})
 input.onchange()
 await button.onclick()
 assert.equal(button.textContent,'重试恢复')
 assert.equal(input.disabled,false)
 await button.onclick()
 assert.match(d.querySelector('[role=status]').textContent,/未重复创建/)
 input.onchange()
 await button.onclick()
 assert.ok(calls[0])
 assert.equal(calls[0],calls[1])
 assert.notEqual(calls[1],calls[2])
 }finally{w.close()}
})

test('pending image dialog only scrolls on explicit review, after history restores the last chapter',async()=>{
 let calls=0
 const {w,files,find,chapter,wait}=uploadPage(()=>{calls++;return Response.json({ok:true})})
 try{
  find('#begin').click();await wait()
  files('qa')
  chapter()
  const input=find('.assist input[multiple]'),nav=find('.nav-next')
  const events=[]
  input.scrollIntoView=options=>events.push([!!w.history.state?.paperDialog,options.block,options.behavior,input.closest('details').open])
  const jump=find('#back-to-submit')
  assert.equal(jump.hidden,true)
  nav.click()
  assert.ok(nav.disabled)
  assert.ok(find('dialog[open]'))
  w.history.back();await wait()
  assert.deepEqual(events,[])
  assert.ok(!w.history.state?.paperDialog)
  assert.equal(nav.disabled,false)
  assert.equal(find('.assist').open,false)
  assert.equal(find('.rail-item.current').dataset.index,'6')
  assert.equal(input.files.length,1)
  nav.click()
  find('dialog[open] button').click();await wait()
  assert.deepEqual(events,[[false,'center','instant',true]])
  assert.equal(nav.disabled,false)
  assert.equal(jump.hidden,false)
  let jumped=0
  nav.scrollIntoView=()=>jumped++
  jump.click()
  assert.equal(jumped,1)
  assert.equal(w.document.activeElement,nav)
  assert.equal(calls,0)
  assert.equal(input.files.length,1)
  find('.nav-prev').click()
  assert.equal(jump.hidden,true)
 }finally{w.close()}
})

test('offline invitation lost receipt keeps one simulated copy even after a blank follow-up, with no network request',async t=>{
 const demo=readFileSync('../SOULPRINT-专属问卷演示.html','utf8')
 assert.doesNotMatch(survey,/demoLostReceipt|模拟一次交卷丢回执|demoSubmissions/)
 assert.doesNotMatch(demo,/\bfetch\s*\(|XMLHttpRequest|sendBeacon\s*\(|WebSocket|EventSource/)
 let requests=0
 const d=new JSDOM(demo,{url:'file:///demo.html',runScripts:'dangerously',beforeParse(w){
  setupInviteWindow(w)
  w.fetch=()=>{requests++;throw Error('unexpected network')}
 }})
 const w=d.window,el=s=>w.document.querySelector(s)
 try{
  assert.equal(el('#demoLostReceipt').checked,false)
  el('#offlineDemo').click()
  assert.ok(el('#demoDisconnect').disabled)
  assert.equal(el('#demoLostReceipt').disabled,false)
  el('#demoLostReceipt').click()
  el('#begin').click()
  const type=(selector,value)=>{
   el(selector).value=value
   el(selector).dispatchEvent(new w.Event('input',{bubbles:true}))
  }
  type('#input-name','小岚')
  el('[data-index="6"]').click()
  type('#input-extraNote','落款')
  el('.nav-next').click()
  assert.match(el('#msg').textContent,/未收到提交确认/)
  assert.equal(el('.nav-next').textContent,'重试提交')
  el('dialog[open] button').click()
  await t.waitFor(()=>assert.ok(!w.history.state?.paperDialog),{interval:10,timeout:3000})
  el('#follow-area button').click()
  type('#follow-area textarea','  \n ')
  el('.nav-next').click()
  assert.equal(el('#msg').textContent,'')
  assert.match(el('#app').textContent,/模拟收到 1 份答卷/)
  el('#again').click()
  assert.equal(el('#input-name').value,'小岚')
  el('[data-index="6"]').click()
  assert.equal(el('#input-extraNote').value,'落款')
  type('#follow-area textarea','只补追问')
  el('.nav-next').click()
  assert.match(el('#app').textContent,/模拟收到 2 份答卷/)
  assert.equal(requests,0)
 }finally{w.close()}
})

test('204 items show partial progress in both the self-service survey and its review until the last answer',async()=>{
 const read=name=>readFileSync('public/'+name,'utf8')
 const d=new JSDOM(read('index.html'),{url:'https://p/',runScripts:'outside-only'})
 const w=d.window,find=sel=>w.document.querySelector(sel)
 try{
  w.scrollTo=()=>{}
  w.fetch=async()=>Response.json({paused:false})
  w.localStorage.setItem('soulprint.consent.v1','yes')
  const qs=chapters.flatMap(c=>c.questions)
  const answers=Object.fromEntries(qs.filter(q=>q.id!=='extraNote').map(q=>[q.id,q.type==='textarea'?'小岚':q.type==='scale'?3:q.type==='single'?q.options[0]:[q.options[0]]]))
  w.localStorage.setItem('soulprint.survey.v1',JSON.stringify({version:1,mode:'deep',chapterIndex:6,answers}))
  w.eval(['questions','engine','zip','assist','ui','app'].map(name=>read(name+'.js')).join('\n;'))
  await new Promise(r=>setTimeout(r,30))
  find('[data-action=start]').click()
  const check=(count,pct)=>{
   assert.equal(find('#progress-text').textContent,'已完成 '+count+' / 204')
   assert.equal(find('#progress-pct').textContent,pct+'%')
   assert.equal(find('#progress-bar').getAttribute('aria-valuenow'),String(pct))
   assert.equal(find('#progress-fill').style.width,pct+'%')
  }
  check(203,99)
  const edit=text=>{
   const last=find('#input-extraNote')
   last.value=text
   last.dispatchEvent(new w.Event('input',{bubbles:true}))
  }
  edit('最后一题')
  check(204,100)
  edit('')
  check(203,99)
  find('.nav-next').click()
  assert.equal(find('.stat-card:last-child .stat-num').textContent,'99%')
  find('.review-page [data-action=goto-chapter][data-index="6"]').click()
  edit('补全')
  find('.nav-next').click()
  assert.equal(find('.stat-card:last-child .stat-num').textContent,'100%')
 }finally{w.close()}
})
