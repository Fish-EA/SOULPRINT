// Run on the device with Node 24. This file is not imported by the Worker.
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {manage,respond} from './people.mjs'
import {drain} from './fusion.mjs'
import {survey} from './survey.mjs'

const quick=process.argv.includes('--quick')
const drop=!process.argv.includes('--no-drop')
const prepareReview=process.argv.includes('--prepare-review')
const lateFollow=process.argv.includes('--late-follow')
if(lateFollow&&(!drop||prepareReview))throw Error('--late-follow requires a dropped receipt and automated checks')
const check=process.argv.includes('--browser-check')||prepareReview||lateFollow
const releaseFollow=Promise.withResolvers()
const sql=new DatabaseSync(':memory:')
sql.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'))
function prepare(statement,args=[]){
 const p=sql.prepare(statement)
 return {
  bind:(...values)=>prepare(statement,values),
  first:()=>p.get(...args),all:()=>({results:p.all(...args)}),run:()=>({meta:p.run(...args)})
 }
}
const env={DB:{prepare}}
const {url}=await (await manage(env.DB,'qa.invalid',{action:'create',note:'本机虚构档案',quick})).json()
const path=new URL(url).pathname
if(lateFollow)sql.exec('INSERT INTO limits(person,cap) SELECT id,1 FROM people')
const log=(event,info)=>console.log(new Date().toISOString(),event,JSON.stringify(info))
const prefill=items=>Object.fromEntries(items.filter(q=>q.id!==(quick?'topicsAvoid':'assistantAbility')).map(q=>[
 q.id,q.type==='textarea'?(q.id==='name'?'小岚演练':'本机虚构样例'):q.type==='scale'?3:q.type==='single'?q.options[0]:[q.options[0]]
]))

// The HTTP loopback page never sees the simulated HTTPS client's Secure cookie.
let cookie='',attempts=0,first,modelCalls=0,images=0
const mockModel=async(_,task)=>{
 if(task!=='fusion')throw Error('Unexpected task')
 modelCalls++
 return JSON.stringify(Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,'模拟'+k])))
}
async function handle(data){
 if(data.action==='follow'){
  // Preload an isolated cached question so this path never calls a live model.
  const digest=createHash('sha256').update(JSON.stringify(data.value)).digest('hex')
  sql.prepare('INSERT INTO followups(id,person,qid,digest,label) SELECT ?,id,?,?,? FROM people')
   .run('qa-follow',data.key,digest,'本机模拟追问，请补充一句。')
 }
 const reply=await respond(env.DB,new Request(url,{method:'POST',headers:{origin:'https://qa.invalid',cookie},body:JSON.stringify(data)}),env)
 const result=await reply.json()
 if(!reply.ok){
  log('rejected',{status:reply.status})
  return {status:reply.status,result}
 }
 if(data.action==='start'){
  cookie=reply.headers.get('set-cookie').split(';')[0]
  if(result.checkDevice)return {result}
  if(!Object.keys(result.answers).length)result.answers=prefill(result.items)
  log('start',{items:result.items.length,answers:Object.keys(result.answers).length})
  return {result}
 }
 if(data.action==='follow'){
  await releaseFollow.promise
  log('follow-released',{attempts})
  return {result}
 }
 const rows=sql.prepare('SELECT seq,stamp,answers FROM revisions ORDER BY seq').all()
 const job=sql.prepare('SELECT token,state FROM jobs').get()
 const saved=rows.find(row=>JSON.parse(row.answers)._request===data.request)
 if(!result.ok||!job||!saved||!data.request||JSON.parse(saved.answers)._request!==data.request)throw Error('Missing receipt')
 attempts++
 first??={row:rows[0],request:data.request,token:job.token}
 const original=JSON.parse(first.row.answers),latest=JSON.parse(saved.answers)
 const changed=Object.keys({...original,...latest}).filter(k=>!k.startsWith('_')&&JSON.stringify(original[k])!==JSON.stringify(latest[k]))
 const details={attempts,answers:Object.keys(data.answers).length,history:rows.length,
  sameRequest:data.request===first.request,sameTask:job.token===first.token,state:job.state,
  firstIntact:JSON.stringify(rows[0])===JSON.stringify(first.row),changed:changed.length,images}
 if(lateFollow)details.followAnswers=latest._follow?.length||0
 log('committed',details)
 await drain(env,mockModel)
 const versions=sql.prepare('SELECT revision FROM skills ORDER BY seq').all().map(row=>row.revision)
 const state=sql.prepare('SELECT state FROM jobs').get().state
 log('processed',{attempts,state,versions,modelCalls,realCalls:sql.prepare('SELECT count(*) n FROM usage_log').get().n})
 if(check&&!prepareReview){
  const expected=attempts<=(drop?2:1)?1:2
  if(images||details.answers!==(quick?52:204)||details.history!==expected||!details.firstIntact||
    details.sameRequest!==(expected===1)||details.sameTask!==(expected===1)||changed.length!==(lateFollow?0:expected-1)||
    (lateFollow&&(details.followAnswers!==expected-1||data.follow.length!==expected-1||
      (expected===2&&latest._follow[0].answer!=='虚构追问答复')))||
    modelCalls!==expected||versions.length!==expected||versions.at(-1)!==saved.seq)throw Error('Unexpected history')
 }
 return {result,disconnect:drop&&attempts===1}
}

// Optional in-page checks use only this temporary origin and synthetic inputs.
// No operating-system controls, album, saved site data or external network.
async function browserCheck(quick,drop,prepareReview,lateFollow){
 const find=s=>document.querySelector(s)
 const delay=ms=>new Promise(done=>setTimeout(done,ms))
 const report=(event,n=0)=>fetch(location.pathname+'/check',{method:'POST',body:JSON.stringify({event,n})})
 async function until(test,stage){
  for(let i=0;i<160;i++){
   if(test())return
   await delay(50)
  }
  throw Error(stage)
 }
 async function click(selector){
  const b=find(selector)
  if(!b||b.disabled)throw Error('missing-button')
  b.scrollIntoView({block:'center',inline:'center',behavior:'instant'})
  await delay(100)
  const rect=b.getBoundingClientRect()
  if(!b.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))){
   await report('covered-top',Math.round(rect.top))
   await report('covered-x',Math.round(rect.x))
   await report('covered-chapter',Number(find('.rail-item.current')?.dataset.index??-1))
   throw Error('covered-button')
  }
  b.click()
 }
 try{
  await report('width',innerWidth)
  await report('uuid-available',Number(typeof crypto.randomUUID==='function'))
  await click('#begin')
  await until(()=>find('.nav-next')&&!find('#app').inert,'start-timeout')
  const item=quick?'topicsAvoid':'assistantAbility'
  const total=quick?52:204
  if(find('#progress-pct').textContent!==(quick?'98%':'99%'))throw Error('premature-completion')
  await report('prefilled-count',total-1)
  for(let chapter=1;chapter<7;chapter++){
   await delay(350)
   await until(()=>scrollY<1,'chapter-scroll')
   await click('.nav-next')
  }
  await delay(350)
  await until(()=>scrollY<1,'final-scroll')
  if(!find('.nav-next').textContent.includes('提交答卷'))throw Error('missing-final')
  await click('#q-'+item+' button')
  if(!find('#progress-text').textContent.includes(total+' / '+total)||find('#progress-pct').textContent!=='100%')throw Error('wrong-progress')
  await report('final-chapter',total)
  const input=find('.assist input[multiple]')
  const transfer=new DataTransfer()
  transfer.items.add(new File(['synthetic'],'QA.png',{type:'image/png'}))
  input.files=transfer.files
  input.dispatchEvent(new Event('change',{bubbles:true}))
  const dialog='dialog[open][aria-label="截图尚未确认"]'
  if(prepareReview){
   find('.nav-next').scrollIntoView({block:'center',behavior:'instant'})
   await report('ready-for-touch')
   return
  }
  const submit=async choice=>{
   await click('.nav-next')
   await until(()=>find(dialog),'missing-prompt')
   await click(dialog+' button:'+choice+'-of-type')
   await until(()=>!find(dialog)&&!history.state?.paperDialog,'prompt-not-closed')
  }
  await submit('first')
  await until(()=>input.closest('details').open&&input.files.length===1,'review-failed')
  await until(()=>input.getBoundingClientRect().top>=0&&input.getBoundingClientRect().bottom<=innerHeight,'review-offscreen')
  await delay(300)
  await report('review-kept-file')
  await click('#back-to-submit')
  const nav=find('.nav-next').getBoundingClientRect()
  if(nav.top<0||nav.bottom>innerHeight||find(dialog)||find('#app').inert)throw Error('jump-failed')
  await report('jump-without-post')
  if(lateFollow){
   await click('#follow-area button')
   if(!find('#follow-area button').disabled||find('#follow-area textarea'))throw Error('follow-not-pending')
  }
  await submit('last')
  if(drop){
   await until(()=>find('#app').inert&&find('.nav-next')?.disabled&&find('progress[aria-label="答卷及材料上传进度"]'),'missing-lock')
   await report('locked-while-saving')
   await until(()=>find('dialog[open]')?.textContent.includes('未收到提交确认'),'missing-warning')
   await click('dialog[open] button')
   await until(()=>!history.state?.paperDialog,'warning-not-closed')
   if(!find('.nav-next').textContent.includes('重试提交'))throw Error('missing-retry')
   await report('retry-ready')
   if(lateFollow){
    await until(()=>find('#follow-area textarea'),'missing-late-follow')
    const text=find('#follow-area textarea')
    if(quick){
     text.value='   '
     text.dispatchEvent(new Event('input',{bubbles:true}))
    }
    await report('blank-follow',text.value.length)
   }
   await submit('last')
  }
  await until(()=>find('#again'),'missing-success')
  const stale=Boolean(find('#msg').textContent.trim())
  await report('saved-old-warning',Number(stale))
  await click('#again')
  if(!find('#progress-text').textContent.includes(total+' / '+total)||input.files.length)throw Error('edit-lost-data')
  await click('[data-index="6"]')
  await delay(350)
  if(!find('#q-'+item+' button.selected'))throw Error('edit-lost-choice')
  if(lateFollow){
   const text=find('#follow-area textarea')
   if(!text)throw Error('follow-not-retained')
   text.value='虚构追问答复'
   text.dispatchEvent(new Event('input',{bubbles:true}))
  }else await click('#q-'+item+' button:nth-child(2)')
  await click('.nav-next')
  await until(()=>find('#again'),'edit-submit-failed')
  if(stale)throw Error('stale-warning')
  await report('browser-pass',total)
 }catch(e){
  await report(/^[a-z-]{2,36}$/.test(e.message)?e.message:'browser-error',-1)
 }
}

const page=survey.replace('专属问卷 · 人格拓印机','本机隔离验收 · 专属问卷')
 .replace(/<p>请用昵称填写。[\s\S]*?<button id="begin"/,
  '<p>本机隔离验收 · '+(quick?'52':'204')+' 题。虚构答案已预填，末章留一题。'+(drop?'首次交卷保存后将断开回执。':'正常回执。')+'仅用测试数据，请勿选择私人照片。</p><button id="begin"')
 .replace('</html>',check?'<script>('+browserCheck+')('+quick+','+drop+','+prepareReview+','+lateFollow+')</script></html>':'</html>')
const server=createServer(async(req,res)=>{
 const send=(status,result,type='application/json')=>{
  res.writeHead(status,{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Type':type})
  res.end(typeof result==='string'?result:JSON.stringify(result))
 }
 try{
  const host='127.0.0.1:'+server.address().port
  const probe=check&&req.url===path+'/check'
  if(req.headers.host!==host||(!probe&&req.url!==path))return send(404,{})
  if(req.method==='GET'&&!probe)return send(200,page,'text/html;charset=utf-8')
  if(req.method!=='POST'||req.headers.origin!=='http://'+host)return send(403,{})
  if(req.headers['x-shot']){
   log('image-rejected',{images:++images})
   return send(400,{error:'本机仅检查待传提醒，不接受上传'})
  }
  let bytes=0
  const chunks=[]
  for await(const b of req){
   if((bytes+=b.length)>600000)return send(413,{})
   chunks.push(b)
  }
  const data=JSON.parse(Buffer.concat(chunks))
  if(probe){
   if(!/^[a-z-]{2,36}$/.test(data.event)||!Number.isInteger(data.n))return send(400,{})
   if(lateFollow&&data.event==='retry-ready')releaseFollow.resolve()
   if(data.event==='browser-pass'&&(images||attempts!==(drop?3:2)||modelCalls!==2))throw Error('Unexpected totals')
   log('browser',{event:data.event,n:data.n,attempts,images})
   return send(200,{})
  }
  if(!['start','submit'].includes(data?.action)&&!(lateFollow&&data?.action==='follow')||data.chat!=null)return send(400,{})
  const {status=200,result,disconnect}=await handle(data)
  if(disconnect){
   // A bare close can make mobile browsers transparently replay the POST.
   // Truncate the response after its first byte so no valid receipt reaches the UI.
   res.writeHead(200,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(JSON.stringify(result)),'Cache-Control':'no-store'})
   res.write('{')
   return setTimeout(()=>{
    log('drop-first-response',{attempts})
    res.destroy()
   },2000)
  }
  send(status,result)
 }catch(err){log('error',{type:err.name});send(500,{error:'本机验收服务异常，请核对日志'})}
})
server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+path))
function stop(){
 server.close(()=>sql.close())
 server.closeAllConnections()
}
process.once('SIGINT',stop)
process.once('SIGTERM',stop)
setTimeout(stop,30*60*1000).unref()
