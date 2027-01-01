import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {vault} from './vault.mjs'
import {material} from './shots.mjs'
import {manage} from './people.mjs'

const schema=readFileSync(new URL('./schema.sql',import.meta.url),'utf8')
async function fixture(t){
 let DB
 if(process.env.SOULPRINT_TEST_BUNDLE==='1'){
  const {Miniflare,convertV4MiniflareOptions}=await import('miniflare')
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:'export default {fetch(){return new Response()}}',compatibilityDate:'2026-06-01',d1Databases:['DB']}))
  t.after(()=>mf.dispose())
  DB=await mf.getD1Database('DB')
  await DB.batch(schema.trim().split(/\n(?=CREATE |INSERT OR IGNORE INTO shot_time)/).map(s=>DB.prepare(s)))
 }else{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  sql.exec(schema)
  function statement(s,a=[]){
   const p=sql.prepare(s)
   return {bind:(...v)=>statement(s,v),first:()=>p.get(...a),all:()=>({results:p.all(...a)}),run:()=>({meta:p.run(...a)})}
  }
  DB={prepare:statement,batch(xs){
   sql.exec('BEGIN')
   try{const rows=xs.map(x=>x.run());sql.exec('COMMIT');return rows}
   catch(err){sql.exec('ROLLBACK');throw err}
  }}
 }
 const env={DB,BACKUP_KEY:btoa('z'.repeat(32)),MODEL_URL:'https://mock.invalid',MODEL_KEY:'mock',TEXT_MODEL:'test'}
 const q=(sql,...v)=>v.length?DB.prepare(sql).bind(...v):DB.prepare(sql)
 const run=(sql,...v)=>q(sql,...v).run()
 const row=(sql,...v)=>q(sql,...v).first()
 const archive=(action,d={},store)=>vault(env,{action,id:'p',...d},store)
 const api=(action,d={})=>material(env,new Request('https://test.invalid/materials',{method:'POST',body:JSON.stringify({id:'p',action,...d})}))
 const model=fn=>t.mock.method(globalThis,'fetch',async(...args)=>{
  const content=await fn(...args)
  return content instanceof Response?content:Response.json({choices:[{message:{content}}]})
 })
 const plan=async(opts={})=>{
  await run('UPDATE shot_time SET stamp=1')
  assert.ok((await archive('policy',{policy:{images:1,text:0,evidence:0,reports:0,...opts}})).ok)
  return (await archive('preview')).json()
 }
 const shot=(id='s',body='乙：我先说',target='乙')=>run("INSERT INTO shots(id,person,source,mime,body,target,ready) VALUES(?,'p','guest','image/png',?,?,1)",id,body,target)
 await run("INSERT INTO people(id,note,items) VALUES('p','示例','[]')")
 return {DB,row,run,archive,api,model,plan,shot}
}
const evidence=JSON.stringify([{ref:'1.1.1',quote:'我先说',note:'开场'}])

test('a new submission during object deletion retains its queued job and unapproved cleanup is stopped',async t=>{
 const {run,row,archive,plan,shot}=await fixture(t)
 await shot()
 await run("INSERT INTO skills(person,stamp,kind,payload) VALUES('p',1,'编辑','{}')")
 const preview=await plan({text:1,reports:1})
 let token
 const result=await archive('clean',preview,async()=>{
  await run("INSERT INTO revisions(person,stamp,answers) VALUES('p',?,'{}')",Date.now())
  token=(await row("SELECT token FROM jobs WHERE person='p'")).token
  return {ok:true}
 })
 assert.equal(result.status,400)
 assert.match((await result.json()).error,/重新预览/)
 const job=await row("SELECT state,token FROM jobs WHERE person='p'")
 assert.equal(job.state,'等待生成')
 assert.equal(job.token,token)
 const saved=await row("SELECT source,body FROM shots WHERE id='s'")
 assert.equal(saved.source,'text')
 assert.equal(saved.body,'乙：我先说')
 assert.equal((await row('SELECT count(*) n FROM skills')).n,1)
 assert.equal((await archive('clean',await (await archive('preview')).json())).status,400)
})

test('a corrected transcript during deletion is retained even when no generation job exists',async t=>{
 const {run,row,archive,plan,shot}=await fixture(t)
 await shot()
 const result=await archive('clean',await plan({text:1}),async()=>{
  await run("UPDATE shots SET target='甲',body='甲：我先说' WHERE id='s'")
  return {ok:true}
 })
 assert.equal(result.status,400)
 const saved=await row("SELECT source,target,body FROM shots WHERE id='s'")
 assert.equal(saved.source,'text')
 assert.equal(saved.target,'甲')
 assert.equal(saved.body,'甲：我先说')
})

test('partial object deletion reconciles confirmed removals, keeps uncertain items and supports a fresh preview',async t=>{
 const {row,archive,plan,shot}=await fixture(t)
 await shot('s1')
 await shot('s2','','')
 await shot('s3')
 const res=await archive('clean',await plan(),async(_,key)=>{
  if(key==='s1')return {ok:true}
  if(key==='s2')return {status:404}
  throw Error('storage unavailable')
 })
 assert.equal(res.status,400)
 assert.equal((await row("SELECT source FROM shots WHERE id='s1'")).source,'text')
 assert.equal((await row("SELECT count(*) n FROM shots WHERE id='s2'")).n,0)
 assert.equal((await row("SELECT source FROM shots WHERE id='s3'")).source,'guest')
 const fresh=await (await archive('preview')).json()
 assert.deepEqual(fresh.rows.map(r=>r.key),['s3'])
 assert.ok((await archive('clean',fresh,async()=>({ok:true}))).ok)
 assert.equal((await row("SELECT count(*) n FROM shots WHERE source='text'")).n,2)
})

test('normal text cleanup handles job triggers atomically and records only a readable audit event',async t=>{
 const {run,row,archive,plan,shot}=await fixture(t)
 await shot()
 await run("INSERT INTO revisions(person,stamp,answers) VALUES('p',1,'{}')")
 await run("UPDATE jobs SET state='已生成' WHERE person='p'")
 const preview=await plan({images:0,text:1})
 assert.ok((await archive('clean',preview)).ok)
 assert.equal((await row("SELECT body FROM shots WHERE id='s'")).body,'')
 assert.match((await row("SELECT state FROM jobs WHERE person='p'")).state,/材料已清理/)
 assert.equal((await row('SELECT event FROM audit ORDER BY seq DESC LIMIT 1')).event,'确认清理到期档案材料')
})

test('restored text archives start without invitation grants and retain original historical evidence IDs',async t=>{
 const {DB,run,row,archive,shot}=await fixture(t)
 await shot()
 await run("INSERT INTO chat_enabled VALUES('p')")
 await run("INSERT INTO limits VALUES('p',3)")
 await run("INSERT INTO revisions(person,stamp,answers) VALUES('p',1,'{}')")
 const report=JSON.stringify({sources:[{id:'s',source:'guest'},{id:'1',source:'revision'}]})
 await run("INSERT INTO analyses VALUES('p',1,?)",report)
 const {file}=await (await archive('backup')).json()
 const d={file,request:crypto.randomUUID()}
 const {person}=await (await archive('restore',d)).json()
 assert.ok(person)
 assert.equal((await (await archive('restore',d)).json()).duplicate,true)
 const profiles=await (await manage(DB,'unused.invalid',{action:'list'})).json()
 const fresh=profiles.find(p=>p.id===person)
 assert.equal(fresh.active,0)
 assert.equal(fresh.bound,0)
 assert.equal(fresh.photos,0)
 assert.equal(fresh.chat,0)
 assert.equal(profiles.find(p=>p.id==='p').photos,1)
 assert.equal((await row('SELECT count(*) n FROM limits WHERE person=?',person)).n,0)
 assert.equal((await row('SELECT report FROM analyses WHERE person=?',person)).report,report)
 assert.equal((await row('SELECT source FROM shots WHERE person=?',person)).source,'text')
 await manage(DB,'unused.invalid',{action:'photoOn',id:person})
 assert.equal((await row('SELECT count(*) n FROM photo_off WHERE person=?',person)).n,0)
})

test('pre-submission analysis cannot save an obsolete speaker during an in-flight model call',async t=>{
 const {api,model,shot}=await fixture(t)
 await shot()
 let n=0
 model(async()=>{
  if(!n++)return evidence
  assert.ok((await api('confirm',{key:'s',target:'甲',body:'甲：新内容'})).ok)
  return '原摘要'
 })
 const response=await api('analyse')
 assert.equal(response.status,400)
 assert.match((await response.json()).error,/材料已更新/)
 assert.equal(await (await api('report')).json(),null)
})

test('joint and single-source questions cannot be saved after the speaker changed',async t=>{
 const {api,model,shot,run}=await fixture(t)
 await shot()
 const input={key:'s',target:'乙',body:'乙：我先说'}
 model(async(_,opts)=>{
  const body=JSON.parse(opts.body).messages[1].content
  if(body.includes('仅返回 JSON 数组'))return evidence
  if(!body.includes('仅返回 JSON 字符串数组'))return '摘要'
  await run("UPDATE shots SET target='甲',body='甲：新内容' WHERE id='s'")
  return '["应当丢弃的问题"]'
 })
 for(const action of ['joint','questions']){
  assert.ok((await api('confirm',input)).ok)
  assert.equal((await api(action,input)).status,400)
  assert.deepEqual((await (await api('pool')).json()).rows,[])
 }
})

test('invalid speakers and blank lines are not saved, valid unchanged material yields unique candidates',async t=>{
 const {api,model,shot}=await fixture(t)
 await shot('s','','')
 for(const [target,body] of [['乙','乙：   \n甲：真的'],[' 未知 ','未知：不明'],['乙','  ：空白\n乙：实话'],['乙',null]]){
  assert.equal((await api('confirm',{key:'s',body,target})).status,400)
 }
 assert.ok((await api('confirm',{key:'s',target:' 乙 ',body:' 乙 ：我先说\n甲：好'})).ok)
 let n=0
 model(()=>[evidence,'摘要','["新题"," 新题 ","另一题"]'][n++])
 const result=await (await api('joint',{count:2})).json()
 assert.deepEqual(result.questions,['新题','另一题'])
 assert.equal((await (await api('pool')).json()).rows.length,2)
 assert.equal((await (await api('report')).json()).sources[0].target,'乙')
})

test('manual analysis distinguishes failed evidence checks without saving an unverifiable report',async t=>{
 const {api,shot,model,row}=await fixture(t)
 await shot()
 let reply
 model(()=>reply)
 for(const [answer,re] of [
  ['[]',/空列表/],
  ['not JSON',/有效证据列表/],
  ['[{"ref":"9"}]',/编号/],
  ['[{"ref":"1.1.1","quote":"改写"}]',/引文/],
  ['[{"ref":"1.1.1","quote":"我先说"}]',/分析说明/],
  [Response.json({choices:[{finish_reason:'length'}]}),/输出达到上限/]
 ]){
  reply=answer
  const result=await api('analyse')
  assert.equal(result.status,400)
  assert.match((await result.json()).error,re)
 }
 assert.equal((await row('SELECT count(*) n FROM usage_log')).n,6)
 assert.equal(await (await api('report')).json(),null)
})

import {studio} from './studio.mjs'
import {skills} from './fusion.mjs'

test('a delayed trial cannot attach to a recycled version number in another profile',async t=>{
 const {DB,run,row,archive,plan}=await fixture(t)
 const version=person=>run("INSERT INTO skills(person,token,stamp,kind,payload) VALUES(?,?,1,'自动生成',?)",person,person,JSON.stringify({result:{详细版:person}}))
 await run("INSERT INTO people(id,note,items) VALUES('q','另一人','[]')")
 await version('p')
 const preview=await plan({reports:1})
 const trial={action:'talk',id:'p',edition:'详细版',seq:1,message:'旧版试聊'}
 const first=await studio({DB},trial,async()=>{
  assert.ok((await archive('clean',preview)).ok)
  await version('q')
  return '旧版回复'
 })
 assert.equal((await row("SELECT seq FROM skills WHERE person='q'")).seq,1)
 assert.equal(first.status,400)
 assert.match((await first.json()).error,/回复未保存/)
 assert.equal((await row('SELECT count(*) n FROM trials')).n,0)
 const second=await studio({DB},{...trial,id:'q',message:'新版试聊'},async()=>'新版回复')
 assert.ok(second.ok)
 const history=await (await studio({DB},{...trial,id:'q',action:'history'})).json()
 assert.deepEqual(history.map(x=>x.reply),['新版回复'])
 const adopted=await studio({DB},{...trial,id:'q',action:'feedback',key:history[0].seq,feedback:'更简洁'})
 assert.ok(adopted.ok)
 assert.match((await row("SELECT note FROM supplements WHERE person='q'")).note,/更简洁/)
})

test('pending materials include only the latest unreconciled attached chat plus unconfirmed uploads',async t=>{
 const {DB,run,shot}=await fixture(t)
 const pending=async()=>(await (await skills({DB},{id:'p',action:'list'})).json()).unconfirmed
 await shot('first','','')
 await shot('second','未知：待核','未知')
 assert.equal(await pending(),2)
 await run("INSERT INTO revisions(person,stamp,answers) VALUES('p',1,?)",JSON.stringify({_chat:{text:'甲：你好'}}))
 assert.equal(await pending(),3)
 await run("INSERT INTO speaker_review VALUES(1,'甲')")
 assert.equal(await pending(),2)
 await run("INSERT INTO revisions(person,stamp,answers) VALUES('p',2,?)",JSON.stringify({_chat:{text:'乙：再见'}}))
 assert.equal(await pending(),3)
 await run("INSERT INTO revisions(person,stamp,answers) VALUES('p',3,'{}')")
 assert.equal(await pending(),2)
})
