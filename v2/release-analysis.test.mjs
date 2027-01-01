import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {skills,drain} from './fusion.mjs'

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
  DB={prepare:statement}
 }
 const q=(sql,...v)=>v.length?DB.prepare(sql).bind(...v):DB.prepare(sql)
 const run=(sql,...v)=>q(sql,...v).run()
 const row=(sql,...v)=>q(sql,...v).first()
 const model=fn=>t.mock.method(globalThis,'fetch',async(...args)=>{
  const content=await fn(...args)
  return content instanceof Response?content:Response.json({choices:[{message:{content}}]})
 })
 return {DB,model,row,run}
}
const evidence=JSON.stringify([{ref:'1.1.1',quote:'我先说',note:'开场'}])

test('first analysis failure and one explicit retry remain distinct across evidence, output and service cases',async t=>{
 const {DB,model,row,run}=await fixture(t)
 const env={DB,MODEL_URL:'https://local.invalid',MODEL_KEY:'mock',TEXT_MODEL:'mock'}
 // These are injected faults, not an estimate of real model reliability.
 const cases=[
  ['valid',null,null],
  ['empty','[]',/空列表/],
  ['wrong speaker','[{"ref":"1.2.1","quote":"对方样本","note":"误引"}]',/编号/],
  ['changed quote','[{"ref":"1.1.1","quote":"我先说。","note":"改写"}]',/引文/],
  ['missing note','[{"ref":"1.1.1","quote":"我先说","note":" "}]',/缺少分析说明/],
  ['bad output','{模型返回的私密样本}',/证据列表/],
  ['truncated',Response.json({choices:[{finish_reason:'length'}]}),/输出达到上限/],
  ['service',new Response('服务异常私密样本',{status:503}),/模型请求失败/]
 ]
 const generated=JSON.stringify(Object.fromEntries('详细版 标准版 精简版 轻量版 语感样例 语言指纹 人格分析 重大冲突'.split(' ').map(k=>[k,'模拟输出'])))
 let fault,attempts=0
 const inputs=[],firstFailures=[]
 model((_,opts)=>{
  attempts++
  const prompt=JSON.parse(opts.body).messages[1].content
  inputs.push(prompt)
  if(fault){const rejected=fault;fault=null;return rejected}
  if(prompt.includes('仅返回 JSON 数组'))return evidence
  if(prompt.includes('仅返回 JSON 对象'))return generated
  return '核验摘要'
 })
 for(const [id,response,expected] of cases){
  await run("INSERT INTO people(id,note,items) VALUES(?,'私有备注','[]')",id)
  await run("INSERT INTO shots(id,person,source,body,target,ready) VALUES(?,?,'text',?,'乙',1)",id,id,'乙：我先说\n甲：对方样本')
  await run("INSERT INTO revisions(person,stamp,answers) VALUES(?,1,'{}')",id)
  const state=()=>row('SELECT token,state FROM jobs WHERE person=?',id)
  const used=async()=>(await row('SELECT count(*) n FROM usage_log WHERE person=?',id)).n
  const original=await state()
  fault=response
  await drain(env)
  const first=await state()
  assert.equal(first.token,original.token)
  assert.equal(first.state==='已生成',!expected)
  assert.doesNotMatch(first.state,/私密样本|对方样本|我先说|私有备注/)
  if(expected){
   assert.match(first.state,expected)
   firstFailures.push(id)
   assert.equal((await row('SELECT count(*) n FROM skills WHERE person=?',id)).n,0)
   assert.equal((await row('SELECT count(*) n FROM fusion_steps WHERE person=?',id)).n,0)
   assert.equal(await used(),id==='service'?0:1)
   await skills(env,{id,action:'retry'})
   const queued=await state()
   assert.notEqual(queued.token,original.token)
   assert.equal(queued.state,'等待生成')
   await drain(env)
  }
  assert.equal((await state()).state,'已生成')
  const skill=await row('SELECT payload FROM skills WHERE person=?',id)
  const result=JSON.parse(skill.payload)
  assert.equal(Object.keys(result.result).length,8)
  assert.equal(result.evidence.sections[0][0].quote,'我先说')
  assert.equal(await used(),expected&&id!=='service'?4:3)
 }
 assert.equal(firstFailures.length,7)
 assert.equal(attempts,31)
 assert.equal((await row('SELECT count(*) n FROM usage_log')).n,30)
 assert.equal((await row('SELECT count(*) n FROM skills')).n,8)
 assert.equal((await row('SELECT count(*) n FROM fusion_steps')).n,0)
 assert.doesNotMatch(inputs.join('\n'),/私有备注|对方样本/)
 t.diagnostic('8 synthetic profiles, 1 first success, 7 injected first failures, 7 successful explicit retries, 31 mock requests, 30 usage rows including 6 rejected outputs')
})
