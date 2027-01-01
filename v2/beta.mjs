import {convertV4MiniflareOptions,Miniflare,Response as LocalResponse} from 'miniflare'
import {generateKeyPair,exportJWK,SignJWT} from 'jose'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
const {privateKey,publicKey}=await generateKeyPair('RS256')
const issuer='https://localtest.cloudflareaccess.com'
const local=process.argv.includes('--local-domains')
if(local)process.loadEnvFile('.env.cloud')
const owner=local?process.env.OWNER:'owner@example.test'
const publicHost=local?process.env.PUBLIC_HOST:'example.test'
const adminHost=local?process.env.ADMIN_HOST:'admin.example.test'
assert.ok(owner&&publicHost&&adminHost&&publicHost!==adminHost)
const token=await new SignJWT({email:owner}).setProtectedHeader({alg:'RS256',kid:'demo'}).setIssuer(issuer).setAudience('local').setExpirationTime('5m').sign(privateKey)
const admin='https://'+adminHost,front='https://'+publicHost
const storage=local?{BUCKET:process.env.BUCKET,REGION:process.env.REGION,S3_HOST:process.env.S3_HOST}:{BUCKET:'local',REGION:'test',S3_HOST:'storage.test'}
const objects=new Map()
let modelCalls=0
const email=local&&process.env.AUTH_MODE==='email'
let pin
const mf=new Miniflare(convertV4MiniflareOptions({
 modules:true,scriptPath:process.argv.includes('--rollback-check')?'.wrangler/rollback/worker.js':'.wrangler/beta/worker.js',compatibilityDate:'2026-06-01',d1Databases:['DB'],
 bindings:{AUTH_MODE:email?'email':'access',LOGIN_SECRET:'x'.repeat(48),RESEND_API_KEY:'test',PUBLIC_HOST:publicHost,ADMIN_HOST:adminHost,OWNER:owner,ACCESS_TEAM:'localtest',ACCESS_AUD:'local',BACKUP_KEY:btoa('b'.repeat(32)),MODEL_URL:'https://model.test/chat',TEXT_MODEL:'demo',MODEL_KEY:'demo',...storage,S3_KEY:'demo',S3_SECRET:'demo',VISION_MODEL:'demo'},
 serviceBindings:{ASSETS:()=>new LocalResponse(readFileSync('public/index.html','utf8'))},
 outboundService:async request=>{
 if(request.url==='https://api.resend.com/emails'){
 assert.equal(request.headers.get('authorization'),'Bearer test')
 const mail=await request.json()
 assert.equal(mail.from,'SOULPRINT <onboarding@resend.dev>')
 assert.deepEqual(mail.to,[owner])
 pin=mail.text.match(/[0-9]{8}/)[0]
 return LocalResponse.json({id:'simulated'})
 }
 if(request.url===issuer+'/cdn-cgi/access/certs')return LocalResponse.json({keys:[{...await exportJWK(publicKey),kid:'demo'}]})
 if(request.url==='https://api.bitiful.com/s4/data/'+storage.BUCKET+'/usage')return LocalResponse.json({total_bytes:1073741824})
 if(request.url.startsWith('https://'+storage.BUCKET+'.'+storage.S3_HOST+'/private/')){
 if(!request.headers.has('authorization'))return new LocalResponse(null,{status:403})
 if(request.method==='GET'&&!objects.has(request.url))return new LocalResponse(null,{status:404})
 assert.ok(request.headers.get('authorization')?.includes('/'+storage.REGION+'/s3/aws4_request'))
 if(request.method==='PUT')objects.set(request.url,await request.arrayBuffer())
 if(request.method==='DELETE')objects.delete(request.url)
 return new LocalResponse(request.method==='GET'?objects.get(request.url):null)
 }
 if(request.url==='https://model.test/chat'){
 modelCalls++
 const result=Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,'示例'+k]))
 result.system_prompt='模拟人格测试'
 return LocalResponse.json({choices:[{message:{content:JSON.stringify(result)}}]})
 }
 throw Error('Unexpected outbound request')
 }
}))
const get=(url,options)=>mf.dispatchFetch(url,options)
const post=(url,data,headers={})=>get(url,{method:'POST',headers:{origin:new URL(url).origin,'content-type':'application/json',...headers},body:JSON.stringify(data)})
const auth={'Cf-Access-Jwt-Assertion':token}
async function api(path,data){
 const r=await post(admin+path,data,auth)
 const raw=await r.text()
 assert.equal(r.status,200,path+' '+raw.slice(0,100))
 return path==='/save'?raw:JSON.parse(raw)
}
try{
 const db=await mf.getD1Database('DB')
 const statements=readFileSync('schema.sql','utf8').trim().split(/\n(?=CREATE |INSERT OR IGNORE INTO shot_time)/)
 for(let i=0;i<2;i++)await db.batch(statements.map(s=>db.prepare(s)))
 console.log('PASS D1 schema x2',statements.length)
 if(email){
 assert.match(await (await get(admin)).text(),/发送验证码/)
 assert.equal((await post(admin+'/people',{action:'list'},auth)).status,403)
 const challenge=await post(admin+'/login/send',{email:owner})
 const headers={cookie:challenge.headers.get('set-cookie').split(';')[0]}
 const verify=()=>post(admin+'/login/verify',{email:owner,code:pin},headers)
 const login=await verify()
 assert.equal(login.status,200)
 auth.cookie=login.headers.get('set-cookie').split(';')[0]
 assert.equal((await verify()).status,403)
 assert.equal((await post(admin+'/login/send',{email:owner})).status,429)
 const limited=()=>post(admin+'/login/verify',{}, {'CF-Connecting-IP':'192.0.2.11'})
 for(let i=0;i<12;i++)assert.equal((await limited()).status,403)
 assert.equal((await limited()).status,429)
 console.log('PASS simulated owner email, single-use verification')
 }else assert.equal((await get(admin)).status,403)
 const dashboard=await (await get(admin,{headers:auth})).text()
 assert.match(dashboard,/人物档案/)
 const {JSDOM,VirtualConsole}=await import('jsdom')
 const errors=[],vc=new VirtualConsole()
 vc.on('jsdomError',err=>errors.push(err.message))
 const dom=new JSDOM(dashboard,{url:admin,runScripts:'dangerously',virtualConsole:vc,beforeParse(w){
 w.fetch=async()=>({ok:true,json:async()=>null})
 }})
 const doc=dom.window.document
 assert.equal(typeof dom.window.paperConfirm,'function')
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 dom.window.HTMLDialogElement.prototype.close=function(value){this.returnValue=value;this.open=false;this.dispatchEvent(new dom.window.Event("close"))}
 const decision=dom.window.paperConfirm('采用反馈','生成新版','仅测试','采用并生成')
 const confirmBox=doc.querySelector('dialog.paper-confirm')
 assert.equal(confirmBox.querySelector('pre').textContent,'仅测试')
 confirmBox.querySelector('button:last-child').click()
 assert.equal(await decision,true)
 assert.deepEqual(errors,[])
 assert.equal(doc.querySelector('#restore-vault summary')?.textContent,'从备份恢复人物')
 assert.ok(doc.querySelector('#create').onclick)
 assert.equal(doc.querySelector('#freePlan').parentElement.open,false)
 assert.equal(!!doc.querySelector('.mast .logout svg'),email)
 await delay(20)
 dom.window.close()
 for(const label of ['50 GiB','内置 CDN 回源 S4','中国大陆和海外','每日每项','单域名自动证书','手填剩余流量'])assert.ok(dashboard.includes(label))
 assert.equal((await get(front)).status,503)
 assert.equal((await post(admin+'/sync',{},auth)).status,200)
 const initial=await (await get(admin+'/quota',{headers:auth})).json()
 assert.equal(initial.used,1)
 assert.equal(initial.capacity,null)
 assert.equal((await get(front)).status,503)
 assert.equal((await post(admin+'/storage-check',{},auth)).status,200)
 assert.equal(objects.size,0)
 assert.equal((await post(admin+'/storage-check',{},auth)).status,429)
 await api('/save',{capacity:30,traffic:40})
 assert.match(await (await get(front)).text(),/人格拓印机/)
 console.log('PASS local admin gate, quota and front')
 const {url}=await api('/people',{action:'create',note:'模拟档案',quick:true})
 const [{id}]=await api('/people',{action:'list'})
 assert.equal(new URL(url).origin,front)
 assert.match(await (await get(url)).text(),/专属问卷/)
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
 const adminUploadHeaders={...auth,origin:admin,'X-Person':id,'X-Upload-Id':crypto.randomUUID(),'Content-Type':'image/png'}
 const adminUpload=()=>get(admin+'/materials',{method:'POST',headers:adminUploadHeaders,body:png})
 const uploaded=await adminUpload()
 assert.equal(uploaded.status,200,await uploaded.text())
 if(!process.argv.includes('--rollback-check')){
 assert.deepEqual(await (await adminUpload()).json(),{ok:true,duplicate:true})
 assert.equal(objects.size,1)
 const textHeaders={...auth,'X-Upload-Id':crypto.randomUUID()}
 const textUpload=()=>post(admin+'/materials',{id,action:'text',body:'小岚：晚点聊。'},textHeaders)
 assert.deepEqual(await (await textUpload()).json(),{ok:true})
 assert.deepEqual(await (await textUpload()).json(),{ok:true,duplicate:true})
 assert.equal((await api('/materials',{id,action:'list'})).length,2)
 console.log('PASS admin image and text acknowledgement retries')
 }
 const [shot]=await api('/materials',{id,action:'list'})
 const image=await post(admin+'/materials',{id,action:'image',key:shot.id},auth)
 assert.deepEqual(Buffer.from(await image.arrayBuffer()),png)
 console.log('PASS screenshot PUT and GET via simulated private bucket')
 const start=await post(url,{action:'start'})
 const cookie=start.headers.get('set-cookie').split(';')[0]
 const {items}=await start.json()
 assert.equal(items.length,52)
 const fill=qs=>Object.fromEntries(qs.map(q=>[q.id,q.type==='textarea'?'小林':q.type==='scale'?3:q.type==='single'?q.options[0]:[q.options[0]]]))
 // Exercise the rendered invitation, including the chapter navigation and upload control.
 let answers,uploadedFile
 const invite=new JSDOM(await (await get(url)).text(),{url,runScripts:'dangerously',beforeParse(w){
 w.scrollTo=()=>{}
 w.fetch=async(_,opts)=>{
 if(opts.headers?.['X-Shot']){uploadedFile=opts.body;return Response.json({ok:true})}
 const data=JSON.parse(opts.body)
 if(data.action==='submit'){answers=data.answers;return Response.json({ok:true})}
 return Response.json({items,answers:{},photos:true})
 }
 }})
 const page=invite.window.document
 const find=selector=>page.querySelector(selector)
 find('#begin').click()
 await delay(30)
 find('.assist input[type=checkbox]').click()
 const selected=new invite.window.File([png],'qa.png',{type:'image/png'})
 Object.defineProperty(find('.assist input[type=file]'),'files',{configurable:true,value:[selected]})
 find('.assist button').click()
 await delay(10)
 assert.equal(uploadedFile,selected)
 if(!process.argv.includes('--rollback-check')){
 const files=[1,2,3].map(i=>new invite.window.File([png,String(i)],i+'.png',{type:'image/png'}))
 const invalid=new invite.window.File(['bad'],'bad.txt',{type:'text/plain'})
 const attempts=[]
 const disk=find('label.disk-mode')
 assert.equal(disk.firstElementChild.type,'checkbox')
 assert.equal(invite.window.getComputedStyle(disk).display,'flex')
 const bar=find('.assist progress')
 const original=invite.window.fetch
 invite.window.fetch=async(path,opts)=>{
 assert.equal(bar.hidden,false)
 const index=files.indexOf(opts.body)
 attempts.push(index)
 const res=await get(url,{method:'POST',headers:{origin:front,cookie,'Content-Type':'image/png','X-Shot':'1'},body:Buffer.concat([png,Buffer.from([index])])})
 if(attempts.length===2&&res.ok)throw Error('lost response')
 return res
 }
 const input=find('.assist input[type=file]'),button=find('.assist button')
 const send=async()=>{
 button.click()
 for(let i=0;i<150&&button.disabled;i++)await delay(20)
 assert.equal(button.disabled,false)
 }
 Object.defineProperty(input,'files',{value:[...files,invalid]})
 input.dispatchEvent(new invite.window.Event('change'))
 assert.ok(bar.hidden)
 await send()
 assert.deepEqual(attempts,[0,1])
 assert.equal(bar.value,1)
 assert.match(button.textContent,/重试/)
 assert.match(find('.assist [role=status]').textContent,/结果未知/)
 await send()
 assert.deepEqual(attempts,[0,1,1,2])
 assert.equal(bar.value,bar.max)
 assert.equal((await api('/materials',{id,action:'list'})).filter(x=>x.source==='guest').length,3)
 assert.match(find('.assist [role=status]').textContent,/重复/)
 invite.window.fetch=original
 console.log('PASS guest batch retry after lost acknowledgement, three unique files')
 }
 find('#input-name').value='小林'
 find('#input-name').dispatchEvent(new invite.window.Event('input',{bubbles:true}))
 for(let ch=0;ch<7;ch++){
 const seen=new Set()
 for(const button of page.querySelectorAll('button[data-action^=choose-]')){
 if(seen.has(button.dataset.qid))continue
 seen.add(button.dataset.qid)
 button.click()
 }
 find('.nav-next').click()
 }
 await delay(20)
 assert.equal(Object.keys(answers).length,52)
 assert.match(page.body.textContent,/答卷已提交/)
 invite.window.close()
 const submission={action:'submit',answers,request:crypto.randomUUID()}
 const submit=await post(url,submission,{cookie})
 assert.equal(submit.status,200)
 if(!process.argv.includes('--rollback-check')){
 const beforeRetry=await db.prepare('SELECT token FROM jobs WHERE person=?').bind(id).first()
 assert.ok(beforeRetry)
 assert.deepEqual(await (await post(url,submission,{cookie})).json(),{ok:true})
 assert.equal((await api('/people',{id,action:'history'})).length,1)
 assert.deepEqual(await db.prepare('SELECT token FROM jobs WHERE person=?').bind(id).first(),beforeRetry)
 console.log('PASS interrupted submit does not create another revision or replace the queued job')
 }
 assert.deepEqual((await (await post(url,{action:'start'},{cookie})).json()).answers,answers)
 assert.equal((await post(url,{action:'start'})).status,403)
 const runner=await mf.getWorker()
 assert.equal((await api('/skills',{id,action:'list'})).state,'等待生成')
 await runner.scheduled({cron:'* * * * *'})
 let info
 for(let i=0;i<30;i++){
 info=await api('/skills',{id,action:'list'})
 if(info.rows.length)break
 await delay(100)
 }
 assert.equal(info.rows.length,1,info.state)
 const skill=await api('/skills',{id,action:'view',seq:info.rows[0].seq})
 assert.equal(skill.result.标准版,'示例标准版')
 console.log('PASS invitation, submission, background fusion')
 const {file}=await api('/vault',{id,action:'backup'})
 const restore={action:'restore',file,request:crypto.randomUUID()}
 const {person}=await api('/vault',restore)
 if(!process.argv.includes('--rollback-check')){
 assert.deepEqual(await api('/vault',restore),{person,duplicate:true})
 assert.equal((await api('/people',{action:'list'})).length,2)
 const archiveHeaders={...auth,origin:admin,'X-Upload-Id':crypto.randomUUID()}
 const archive=body=>get(admin+'/archive',{method:'POST',headers:archiveHeaders,body})
 const size=objects.size
 const stored=await archive('模拟归档内容')
 assert.equal(stored.status,200)
 assert.equal(await (await archive('模拟归档内容')).text(),await stored.text())
 assert.equal(objects.size,size+1)
 assert.equal((await archive(new Uint8Array([255]))).status,400)
 assert.equal(objects.size,size+1)
 console.log('PASS restore and TXT archive retries keep one profile and one object')
 }
 assert.notEqual(person,id)
 assert.equal((await api('/skills',{id:person,action:'list'})).rows.length,1)
 assert.equal((await api('/people',{action:'list'}))[0].active,0)
 console.log('PASS encrypted backup, isolated restore')
 if(!process.argv.includes('--rollback-check')){
 // Lose one receipt and truncate the next. Retry both before and after fusion.
 const {url:longUrl}=await api('/people',{action:'create',note:'本机长答卷',quick:false})
 const [{id:longId}]=await api('/people',{action:'list'})
 const longPage=await (await get(longUrl)).text()
 assert.doesNotMatch(longPage,/demoLostReceipt|browserCheck|本机隔离验收/)
 const beforeCalls=modelCalls
 const attempts=[],lostReplies=[]
 let device
 const long=new JSDOM(longPage,{url:longUrl,runScripts:'dangerously',beforeParse(w){
 w.scrollTo=()=>{}
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))}
 w.fetch=async(path,options)=>{
 const data=JSON.parse(options.body)
 const result=await post(longUrl,data,device?{cookie:device}:{})
 if(data.action==='start'){
 device=result.headers.get('set-cookie').split(';')[0]
 const body=await result.json()
 if(body.checkDevice){
 assert.deepEqual(body,{checkDevice:true})
 assert.equal((await db.prepare('SELECT device FROM people WHERE id=?').bind(longId).first()).device,null)
 return Response.json(body)
 }
 body.answers=fill(body.items)
 delete body.answers.extraNote
 return Response.json(body)
 }
 attempts.push(data)
 if(attempts.length<=2&&result.ok){
 const ack=await result.json()
 if(ack?.ok!==true)return Response.json(ack)
 lostReplies.push(attempts.length===1?'disconnected':'truncated')
 if(attempts.length===1)throw new TypeError('lost response')
 return new Response('{',{headers:{'Content-Type':'application/json'}})
 }
 return result
 }
 }})
 try{
 const el=s=>long.window.document.querySelector(s)
 const waitFor=async s=>{
 for(let i=0;i<150&&!el(s);i++)await delay(20)
 assert.ok(el(s),s)
 }
 const history=()=>api('/people',{id:longId,action:'history'})
 const job=()=>db.prepare('SELECT token,state,lease FROM jobs WHERE person=?').bind(longId).first()
 const usage=async()=>(await db.prepare('SELECT seq,task,cost FROM usage_log WHERE person=? ORDER BY seq').bind(longId).all()).results
 const saved=async seq=>JSON.parse((await db.prepare('SELECT answers FROM revisions WHERE seq=? AND person=?').bind(seq,longId).first()).answers)
 el('#begin').click()
 await waitFor('[data-index="6"]')
 assert.equal(el('#progress-pct').textContent,'99%')
 el('[data-index="6"]').click()
 const writeNote=text=>{
 el('#input-extraNote').value=text
 el('#input-extraNote').dispatchEvent(new long.window.Event('input',{bubbles:true}))
 assert.equal(el('#progress-pct').textContent,'100%')
 el('.nav-next').click()
 }
 const dismissLostReceipt=async()=>{
 await waitFor('dialog[open] button')
 assert.match(el('#msg').textContent,/未收到提交确认/)
 assert.equal(el('.nav-next').textContent,'重试提交')
 el('dialog[open] button').click()
 for(let i=0;i<150&&long.window.history.state?.paperDialog;i++)await delay(20)
 assert.ok(!long.window.history.state?.paperDialog)
 }
 writeNote('末章初稿')
 await dismissLostReceipt()
 assert.deepEqual(lostReplies,['disconnected'])
 const first=await history()
 assert.equal(first.length,1)
 assert.equal(Object.keys(JSON.parse(first[0].answers)).length,204)
 const queued=await job()
 assert.equal(queued.state,'等待生成')
 assert.ok(queued.token)
 assert.ok(attempts[0].request)
 assert.deepEqual(await saved(first[0].seq),{...attempts[0].answers,_request:attempts[0].request})
 el('.nav-next').click()
 await dismissLostReceipt()
 assert.deepEqual(lostReplies,['disconnected','truncated'])
 assert.deepEqual(attempts[1],attempts[0])
 assert.deepEqual(await history(),first)
 assert.deepEqual(await job(),queued)
 assert.equal(modelCalls,beforeCalls)
 assert.deepEqual(await usage(),[])
 await runner.scheduled({cron:'* * * * *'})
 for(let i=0;i<60&&(await job()).state!=='已生成';i++)await delay(50)
 const finished=await job()
 assert.equal(finished.state,'已生成')
 assert.equal(finished.token,queued.token)
 assert.equal(modelCalls-beforeCalls,1)
 const ledger=await usage()
 assert.deepEqual(ledger.map(row=>row.task),['fusion'])
 el('.nav-next').click()
 await waitFor('#again')
 assert.equal(el('#msg').textContent,'')
 assert.deepEqual(attempts[2],attempts[0])
 assert.deepEqual(await history(),first)
 assert.deepEqual(await job(),finished)
 await runner.scheduled({cron:'* * * * *'})
 assert.equal(modelCalls-beforeCalls,1)
 assert.deepEqual(await usage(),ledger)
 el('#again').click()
 el('[data-index="6"]').click()
 assert.equal(el('#input-extraNote').value,'末章初稿')
 writeNote('末章改答')
 await waitFor('#again')
 const revised=await history()
 assert.equal(attempts.length,4)
 assert.ok(attempts[3].request)
 assert.notEqual(attempts[3].request,attempts[0].request)
 assert.equal(revised.length,2)
 assert.deepEqual(revised[1],first[0])
 assert.deepEqual(await saved(revised[0].seq),{...attempts[0].answers,extraNote:'末章改答',_request:attempts[3].request})
 const nextJob=await job()
 assert.ok(nextJob.token)
 assert.notEqual(nextJob.token,finished.token)
 assert.equal(nextJob.state,'等待生成')
 assert.equal(modelCalls-beforeCalls,1)
 assert.deepEqual(await usage(),ledger)
 assert.equal((await (await post(longUrl,{action:'start'},{cookie:device})).json()).answers.extraNote,'末章改答')
 console.log('PASS bundled 204 answers, two lost receipts, same job before and after fusion, separate edit')
 }finally{long.window.close()}
 }
 const {current}=await api('/site',{action:'list'})
 await api('/site',{action:'save',settings:{...current,hosted:true,calls:3}})
 const engine=(await import('./public/engine.js')).default
 for(const mode of ['quick','deep']){
 const all=fill(engine.getQuestions(mode))
 assert.equal(Object.keys(all).length,mode==='quick'?52:204)
 assert.ok(engine.validateForGeneration(mode,all).ok)
 const response=await post(front+'/api/self',{task:'generate',request:crypto.randomUUID(),mode,answers:all,portrait:'faithful',notes:''})
 assert.equal(response.status,200)
 assert.equal(engine.parseModelOutput((await response.json()).text,all).result.system_prompt,'模拟人格测试')
 console.log('PASS full answers and simulated generation',mode)
 }
 const probe={task:'probe',request:crypto.randomUUID()}
 assert.equal((await post(front+'/api/self',probe)).status,200)
 assert.equal((await post(front+'/api/self',{...probe,request:crypto.randomUUID()})).status,429)
 console.log('PASS hosted AI, monthly quota')
 await api('/site',{action:'save',settings:{...current,maintenance:true}})
 assert.equal((await get(url)).status,503)
 assert.equal((await get(admin,{headers:auth})).status,200)
 console.log('PASS maintenance, admin remains available')
 if(email){
 assert.equal((await post(admin+'/login/logout',{},auth)).status,200)
 assert.equal((await post(admin+'/people',{action:'list'},auth)).status,403)
 console.log('PASS logout and session revocation')
 }
}finally{await mf.dispose()}
