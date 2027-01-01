import {CompactEncrypt,compactDecrypt} from 'jose'
import {object,unchangedRows} from './shots.mjs'
import {fileKey,isTransferId} from './transfer.mjs'
const enc=new TextEncoder()
const uuid=()=>crypto.randomUUID()
const defaults={images:0,text:0,evidence:0,reports:0}
const reply=(x,status=200)=>Response.json(x,{status,headers:{'cache-control':'no-store'}})
const fail=error=>reply({error},400)
function key(e){
 const k=Uint8Array.from(atob(e.BACKUP_KEY||''),c=>c.charCodeAt(0))
 if(k.length!==32)throw Error()
 return k
}
export async function vault(e,d,store=object){
 const db=e.DB,q=(s,...v)=>db.prepare(s).bind(...v)
 const {id,action}=d
 const audit=event=>q('INSERT INTO audit(stamp,event) VALUES(?,?)',Date.now(),event)
 if(action==='restore'){
 let a
 try{
 const {plaintext}=await compactDecrypt(d.file,key(e),{keyManagementAlgorithms:['dir'],contentEncryptionAlgorithms:['A256GCM']})
 a=JSON.parse(new TextDecoder().decode(plaintext))
 if(a.format!=='SOULPRINT-1')throw Error()
 }catch{return fail('无法读取备份，请检查文件和备份密钥')}
 if(d.request!=null&&!isTransferId(d.request))return fail('请重新选择备份')
 const person=d.request?await fileKey('restore:'+d.request+':',enc.encode(d.file)):uuid()
 const restored=()=>q('SELECT 1 FROM people WHERE id=?',person).first()
 if(d.request&&await restored())return reply({person,duplicate:true})
 const batch=[q('INSERT INTO people(id,note,items) VALUES(?,?,?)',person,'恢复 · '+a.person.note,a.person.items)]
 // A restored profile has no invitation privileges until explicitly enabled.
 batch.push(q('INSERT INTO photo_off(person) VALUES(?)',person))
 const revision='(SELECT seq FROM revisions WHERE person=? ORDER BY seq LIMIT 1 OFFSET ?)'
 const index=seq=>a.revisions.findIndex(x=>x.seq===seq)
 if(a.person.supplement)batch.push(q('INSERT INTO supplements VALUES(?,?)',person,a.person.supplement))
 batch.push(q('INSERT INTO retention VALUES(?,?)',person,JSON.stringify(a.policy)))
 const remap=new Map(a.followups.map(f=>[f.id,uuid()]))
 for(const r of a.revisions){
 const answers=JSON.parse(r.answers)
 for(const f of answers._follow||[])f.id=remap.get(f.id)||f.id
 r.answers=JSON.stringify(answers)
 batch.push(q('INSERT INTO revisions(person,stamp,answers) VALUES(?,?,?)',person,r.stamp,r.answers))
 if(r.target)batch.push(q('INSERT INTO speaker_review VALUES('+revision+',?)',person,index(r.seq),r.target))
 }
 for(const f of a.followups)batch.push(q('INSERT INTO followups VALUES(?,?,?,?,?)',remap.get(f.id),person,f.qid,f.digest,f.label))
 for(const row of a.materials){
 const k=uuid()
 batch.push(q("INSERT INTO shots(id,person,source,mime,body,target,ready) VALUES(?,?,'text','text/plain',?,?,1)",k,person,row.body,row.target),q('UPDATE shot_time SET stamp=? WHERE id=?',row.stamp,k))
 }
 if(a.analysis)batch.push(q('INSERT INTO analyses VALUES(?,?,?)',person,a.analysis.stamp,a.analysis.report))
 for(const s of a.skills){
 const token=uuid()
 batch.push(q('INSERT INTO skills(person,token,stamp,revision,kind,payload) VALUES(?,?,?,'+revision+',?,?)',person,token,s.stamp,person,index(s.revision),'备份 #'+s.seq+' · '+s.kind,s.payload))
 for(const t of a.trials.filter(t=>t.skill===s.seq))batch.push(q('INSERT INTO trials(skill,edition,message,reply,feedback) SELECT seq,?,?,?,? FROM skills WHERE token=?',t.edition,t.message,t.reply,t.feedback,token))
 }
 batch.push(q('DELETE FROM jobs WHERE person=?',person),audit('恢复文字档案'))
 // D1 commits the whole restore atomically. Another retry may have finished first.
 try{await db.batch(batch)}
 catch(err){
 if(d.request&&await restored())return reply({person,duplicate:true})
 throw err
 }
 return reply({person})
 }
 const person=await q('SELECT p.note,p.items,s.note supplement,policy FROM people p LEFT JOIN supplements s ON s.person=p.id LEFT JOIN retention r ON r.person=p.id WHERE p.id=?',id).first()
 if(!person)return fail('档案不存在')
 let policy=JSON.parse(person.policy||'null')||defaults
 if(action==='policy'){
 if(!Object.keys(defaults).every(k=>Number.isInteger(d.policy?.[k])&&d.policy[k]>=0&&d.policy[k]<=36500))return fail('请输入 0 至 36500 的整数天数')
 policy=Object.fromEntries(Object.keys(defaults).map(k=>[k,d.policy[k]]))
 await db.batch([q('INSERT OR REPLACE INTO retention VALUES(?,?)',id,JSON.stringify(policy)),audit('修改档案保留期限')])
 return reply({policy})
 }
 const all=async s=>(await q(s,id).all()).results
 const tables=[]
 const snapshot=async(columns,sql)=>{
 const rows=await all(sql)
 tables.push([sql,columns,rows])
 return rows
 }
 const revisions=await snapshot('seq,stamp,answers,target','SELECT seq,stamp,answers,target FROM revisions LEFT JOIN speaker_review ON revision=seq WHERE person=? ORDER BY seq')
 const shots=await snapshot('id,source,body,target,stamp','SELECT id,source,body,target,stamp FROM shots JOIN shot_time USING(id) WHERE person=? AND ready=1 ORDER BY shots.rowid')
 const skills=await snapshot('seq,stamp,revision,kind,payload','SELECT seq,stamp,revision,kind,payload FROM skills WHERE person=? ORDER BY seq')
 const [analysis=null]=await snapshot('stamp,report','SELECT stamp,report FROM analyses WHERE person=?')
 const trials=await snapshot('skill,edition,message,reply,feedback','SELECT skill,edition,message,reply,feedback FROM trials WHERE skill IN (SELECT seq FROM skills WHERE person=?) ORDER BY seq')
 if(action==='backup'){
 const followups=await all('SELECT id,qid,digest,label FROM followups WHERE person=? AND label IS NOT NULL')
 const materials=shots.filter(x=>x.body)
 const bytes=enc.encode(JSON.stringify({format:'SOULPRINT-1',person,policy,revisions,materials,analysis,skills,trials,followups}))
 let file
 try{file=await new CompactEncrypt(bytes).setProtectedHeader({alg:'dir',enc:'A256GCM'}).encrypt(key(e))}catch{return fail('请配置独立的 BACKUP_KEY 备份密钥')}
 await audit('导出加密文字档案').run()
 return reply({file})
 }
 const due=(k,row)=>policy[k]>0&&row.stamp>0&&row.stamp<=Date.now()-policy[k]*86400000
 // One private marker inside the atomic D1 batch gates all mutations, even when
 // a trigger replaces the job token halfway through removing chat text.
 const ticket=uuid()
 const guarded=(sql,...args)=>q(sql+' AND EXISTS(SELECT 1 FROM audit WHERE event=?)',...args,ticket)
 const rows=[],batch=[]
 const mark=(label,row)=>rows.push({label,key:row.seq||row.id||'联合分析',stamp:row.stamp})
 const images=[]
 let invalidate=false
 for(const x of shots){
 const image=x.source!=='text'&&due('images',x),text=x.body&&due('text',x)
 if(image){images.push(x);mark('截图原图',x)}
 if(text){mark('聊天文字',x);invalidate=true}
 if((image&&(!x.body||text))||(text&&x.source==='text'))batch.push(guarded('DELETE FROM shots WHERE person=? AND id=?',id,x.id))
 else if(image)batch.push(guarded("UPDATE shots SET source='text',mime='text/plain' WHERE person=? AND id=?",id,x.id))
 else if(text)batch.push(guarded("UPDATE shots SET body='',target='' WHERE person=? AND id=?",id,x.id))
 }
 for(const r of revisions)if(due('text',r)&&JSON.parse(r.answers)._chat){
 invalidate=true;mark('答卷附带聊天',r)
 batch.push(guarded('DELETE FROM speaker_review WHERE revision=?',r.seq),guarded("UPDATE revisions SET answers=json_remove(answers,'$._chat') WHERE person=? AND seq=?",id,r.seq))
 }
 if(analysis&&(invalidate||due('reports',analysis)||due('evidence',analysis))){
 mark('联合分析及证据',analysis);batch.push(guarded('DELETE FROM analyses WHERE person=?',id))
 }
 for(const s of skills){
 if(due('reports',s)){
 mark('人格版本及 '+trials.filter(t=>t.skill===s.seq).length+' 条试聊',s)
 batch.push(guarded('DELETE FROM trials WHERE skill=?',s.seq),guarded('DELETE FROM skills WHERE person=? AND seq=?',id,s.seq))
 }else if(due('evidence',s)&&JSON.parse(s.payload).evidence){
 mark('版本证据库',s)
 batch.push(guarded("UPDATE skills SET payload=json_set(payload,'$.evidence',NULL,'$.hash',NULL) WHERE person=? AND seq=?",id,s.seq))
 }
 }
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify([id,policy,rows,shots,revisions,skills,analysis,trials]))))).join('-')
 if(action==='preview')return reply({policy,rows,digest})
 if(action!=='clean'||!rows.length||digest!==d.digest)return fail('档案或到期范围已变化，请重新预览')
 const [job]=await snapshot('token,state,lease','SELECT token,state,lease FROM jobs WHERE person=?')
 if(['等待生成','生成中'].includes(job?.state))return fail('请等生成结束后再清理')
 const guard=unchangedRows(id,...tables)
 batch.unshift(q('INSERT INTO audit(stamp,event) SELECT ?,? WHERE (SELECT policy FROM retention WHERE person=?) IS ? AND '+guard.condition,Date.now(),ticket,id,person.policy,...guard.args))
 batch.push(guarded("UPDATE jobs SET token=hex(randomblob(16)),state='材料已清理，按需重新生成',lease=0 WHERE person=?",id),q("UPDATE audit SET event='确认清理到期档案材料' WHERE event=?",ticket))
 // Object storage cannot roll back. Reconcile only successful deletes on a
 // partial failure or stale plan. Keep any new transcript and leave jobs alone.
 const removed=[]
 async function stop(reason){
 if(!removed.length)return fail(reason+'，请重新预览')
 const updates=[]
 for(const x of removed){
 const where=" WHERE person=? AND id=? AND ready=1 AND source=? AND (SELECT stamp FROM shot_time WHERE id=shots.id)=?"
 const args=[id,x.id,x.source,x.stamp]
 updates.push(q("DELETE FROM shots"+where+" AND coalesce(body,'')=''",...args),q("UPDATE shots SET source='text',mime='text/plain'"+where,...args))
 }
 try{await db.batch([...updates,audit('清理中断，核对已删除的原图')])}
 catch{return fail('部分原图已删除，未能同步档案，请核对存储后重新预览')}
 return fail(reason+'。已移除 '+removed.length+' 张原图，请重新预览')
 }
 for(const x of images){
 try{
 const res=await store(e,x.id,'DELETE')
 if(!res.ok&&res.status!==404)return stop('原图未全部删除，请检查存储')
 removed.push(x)
 }catch{return stop('原图删除未收到确认，请核对存储')}
 }
 let result
 try{result=await db.batch(batch)}
 catch{return stop('档案清理未收到确认')}
 if(!result[0].meta.changes)return stop('档案或到期范围已变化')
 return reply({count:rows.length})
}
