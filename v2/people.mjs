import {isTransferId} from './transfer.mjs'
import {run} from './ai.mjs'
import {upload} from './shots.mjs'
import chapters from './bank.mjs'
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('')
const send=(obj,status=200,headers={})=>Response.json(obj,{status,headers:{'cache-control':'no-store',...headers}})
const error=(message='链接已失效或已绑定其他设备，请联系管理员',status=403)=>send({error:message},status)
const uuid=()=>crypto.randomUUID()
function hasMessage(text,target){
 return typeof text==='string'&&typeof target==='string'&&!!target.trim()&&text.split(/\r?\n/).some(line=>{
  const match=line.match(/^([^:：]+)[:：](.+)$/u)
  return match&&match[1].trim()===target&&match[2].trim()
 })
}
export async function manage(db,host,data){
 const {action,id}=data
 if(action==='list')return send((await db.prepare('SELECT id,note,NOT EXISTS(SELECT 1 FROM photo_off WHERE person=people.id) photos,EXISTS(SELECT 1 FROM chat_enabled WHERE person=people.id) chat,token IS NOT NULL active,device IS NOT NULL bound,(SELECT count(*) FROM revisions WHERE person=people.id) total FROM people ORDER BY rowid DESC').all()).results)
 if(action==='photoOn'||action==='photoOff'){
 await db.prepare(action==='photoOff'?'INSERT OR IGNORE INTO photo_off(person) VALUES(?)':'DELETE FROM photo_off WHERE person=?').bind(id).run()
 return send({})
 }
 if(action==='enable'||action==='disable'){
 await db.prepare(action==='enable'?'INSERT OR IGNORE INTO chat_enabled(person) VALUES(?)':'DELETE FROM chat_enabled WHERE person=?').bind(id).run()
 return send({})
 }
 if(action==='review'){
 const row=await db.prepare('SELECT answers FROM revisions WHERE seq=? AND person=?').bind(data.seq,id).first()
 const chat=row&&JSON.parse(row.answers)._chat
 const target=typeof data.target==='string'?data.target.trim():''
 if(target==='未知'||!hasMessage(chat?.text,target))return error('请核对有实际发言的本人昵称',400)
 // An unchanged confirmation must not fire the generation trigger again.
 const saved=await db.prepare('INSERT OR REPLACE INTO speaker_review(revision,target) SELECT seq,? FROM revisions LEFT JOIN speaker_review ON revision=seq WHERE person=? AND seq=? AND answers=? AND target IS NOT ?')
 .bind(target,id,data.seq,row.answers,target).run()
 if(!saved.meta.changes&&!await db.prepare('SELECT 1 FROM revisions JOIN speaker_review ON revision=seq WHERE person=? AND seq=? AND answers=? AND target=?').bind(id,data.seq,row.answers,target).first())return error('答卷材料已更新，请重新查看',409)
 return send({ok:true})
 }
 if(action==='history'){
 const row=await db.prepare('SELECT items FROM people WHERE id=?').bind(id).first()
 if(!row)return error()
 const items=JSON.parse(row.items)
 const rows=(await db.prepare('SELECT seq,stamp,answers,target FROM revisions LEFT JOIN speaker_review ON revision=seq WHERE person=? ORDER BY seq DESC').bind(id).all()).results
 return send(rows.map(r=>{
 const a=JSON.parse(r.answers)
 return {stamp:r.stamp,seq:r.seq,confirmed:r.target,chat:a._chat,answers:JSON.stringify(Object.fromEntries(items.filter(q=>q.id in a).concat(a._follow||[]).map((q,i)=>[(i+1)+' · '+q.label,q.type==='scale'?q.left+' ← '+a[q.id]+' → '+q.right:q.answer??a[q.id]])))}
 }))
 }
 const key=uuid()
 if(action==='create'){
 const note=data.note?.trim()
 if(!note||note.length>100)return error('请填写百字以内的备注',400)
 const items=chapters.flatMap(c=>c.questions.filter(q=>!data.quick||q.depth===1).map(q=>({...q,chapter:c.title})))
 const person=uuid()
 // Commit the selected invitation permissions with the profile.
 const batch=[db.prepare('INSERT INTO people(id,note,token,items) VALUES(?,?,?,?)').bind(person,note,await hash(key),JSON.stringify(items))]
 if(data.photos===false)batch.push(db.prepare('INSERT INTO photo_off(person) VALUES(?)').bind(person))
 if(data.chat===true)batch.push(db.prepare('INSERT INTO chat_enabled(person) VALUES(?)').bind(person))
 if(batch.length===1)await batch[0].run()
 else await db.batch(batch)
 return send({id:person,url:'https://'+host+'/s/'+key})
 }else if(action==='reset'||action==='revoke'){
 const result=await db.prepare('UPDATE people SET token=?,device=NULL WHERE id=?').bind(action==='reset'?await hash(key):null,id).run()
 if(!result.meta.changes)return error()
 if(action==='revoke')return send({})
 }else return error()
 return send({url:'https://'+host+'/s/'+key})
}
function valid(q,x){
 if(q.type==='textarea')return typeof x==='string'&&x.length<=q.maxLength
 if(q.type==='scale')return Number.isInteger(x)&&x>=1&&x<=5
 if(q.type==='single')return q.options.includes(x)
 return Array.isArray(x)&&new Set(x).size===x.length&&x.length<=q.maxSelect&&x.every(v=>q.options.includes(v))
}
export async function respond(db,r,e){
 const u=new URL(r.url)
 if(r.method!=='POST'||r.headers.get('origin')!==u.origin)return error()
 const token=await hash(u.pathname.slice(3))
 const cookie='__Secure-sp'+token.slice(0,16)
 const previous=(r.headers.get('cookie')||'').split(/; */).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1)
 const secret=previous||uuid()
 const device=await hash(secret)
 if(r.headers.get('x-shot')==='1'){
 const row=await db.prepare('SELECT id FROM people WHERE token=? AND device=?').bind(token,device).first()
 if(!row)return error()
 return upload(e,r,row.id,'guest')
 }
 const raw=await r.text()
 if(raw.length>150000)return error('提交内容过长',413)
 let data
 try{data=JSON.parse(raw)}catch{return error('请检查提交内容格式',400)}
 if(!data||typeof data!=='object'||Array.isArray(data))return error('请检查提交内容格式',400)
 if(data.action==='start'){
 // A new page must return its device cookie before claiming a link. A failed
 // first round trip never locks a new invitation or reads any saved answers.
 const binding={'set-cookie':cookie+'='+secret+'; Path='+u.pathname+'; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict'}
 if(data.checkDevice===true&&!previous)return send({checkDevice:true},200,binding)
 const row=await db.prepare('UPDATE people SET device=? WHERE token=? AND (device IS NULL OR device=?) RETURNING id,items').bind(device,token,device).first()
 if(!row)return error()
 const last=await db.prepare('SELECT answers FROM revisions WHERE person=? ORDER BY seq DESC LIMIT 1').bind(row.id).first()
 const enabled=!!await db.prepare('SELECT person FROM chat_enabled WHERE person=?').bind(row.id).first()
 const answers=JSON.parse(last?.answers||'{}'),chat=enabled?answers._chat:undefined
 const follow=answers._follow||[];delete answers._follow
 const cap=(await db.prepare('SELECT cap FROM limits WHERE person=?').bind(row.id).first())?.cap||0
 delete answers._chat
 delete answers._request
 const photos=!await db.prepare('SELECT person FROM photo_off WHERE person=?').bind(row.id).first()
 return send({cap,follow:cap?follow.slice(0,cap):[],items:JSON.parse(row.items).filter(q=>!q.draft),answers,enabled,chat,photos},200,binding)
 }
 const row=await db.prepare('SELECT id,items FROM people WHERE token=? AND device=?').bind(token,device).first()
 if(!row||!['submit','follow'].includes(data.action))return error()
 const items=JSON.parse(row.items).filter(q=>!q.draft),a=data.answers
 if(data.action==='submit'&&(typeof a?.name!=='string'||!a.name.trim()||!Object.entries(a).every(([k,x])=>items.some(q=>q.id===k&&valid(q,x)))))return error('请检查昵称、选项及字数限制',400)
 const cap=(await db.prepare('SELECT cap FROM limits WHERE person=?').bind(row.id).first())?.cap||0
 if(data.action==='follow'){
 const source=items.find(x=>x.id===data.key&&x.id!=='name')
 if(!cap||!source||!valid(source,data.value)||!String(data.value).trim())return error('当前无法追问',400)
 const digest=await hash(JSON.stringify(data.value))
 const prior=await db.prepare('SELECT id,label FROM followups WHERE person=? AND qid=? AND digest=?').bind(row.id,source.id,digest).first()
 if(prior)return prior.label?send(prior):error('正在生成',409)
 const id=uuid()
 const saved=await db.prepare('INSERT OR IGNORE INTO followups(id,person,qid,digest) SELECT ?,?,?,? WHERE (SELECT count(*) FROM followups WHERE person=?)<?').bind(id,row.id,source.id,digest,row.id,cap).run()
 if(!saved.meta.changes)return error('已达到追问上限，可以继续答题',400)
 try{
 const label=(await run(e,'follow','只返回一道不超过120字的开放题题干，不复述原话。'+JSON.stringify({question:source.label,left:source.left,right:source.right,answer:data.value}),null,row.id)).trim()
 if(!label||label.length>180)throw Error()
 await db.prepare('UPDATE followups SET label=? WHERE id=?').bind(label,id).run()
 return send({id,label})
 }catch{
 await db.prepare('DELETE FROM followups WHERE id=?').bind(id).run()
 return error('暂时无法生成，可跳过',400)
 }
 }
 if(cap&&Array.isArray(data.follow)){
 const rows=(await db.prepare('SELECT * FROM followups WHERE person=? AND label IS NOT NULL ORDER BY rowid').bind(row.id).all()).results
 const accepted=[]
 for(const f of rows){
 const answer=data.follow.find(x=>x?.id===f.id)?.answer
 if(typeof answer==='string'&&answer.trim()&&answer.length<=500&&Object.hasOwn(a,f.qid)&&await hash(JSON.stringify(a[f.qid]))===f.digest)accepted.push({id:f.id,label:f.label,parent:f.qid,answer})
 if(accepted.length>=cap)break
 }
 if(accepted.length)a._follow=accepted
 }
 if(data.chat!=null){
 const {text,target}=data.chat
 if(typeof text!=='string'||text.length>60000||typeof target!=='string'||target.length>40||!hasMessage(text,target))return error('请核对聊天文本和本人昵称',400)
 a._chat={text,target}
 }
 // An interrupted response must not create another revision or restart fusion.
 // Older clients can still submit without a request identifier.
 const request=data.request??null
 if(request!==null){
 if(!isTransferId(request))return error('提交编号无效，请刷新问卷',400)
 a._request=request
 }
 const answers=JSON.stringify(a)
 const result=await db.prepare(`INSERT INTO revisions(person,stamp,answers)
 SELECT id,?,? FROM people WHERE token=? AND device=?
 AND (?=0 OR EXISTS(SELECT 1 FROM chat_enabled WHERE person=people.id))
 AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM revisions WHERE person=people.id AND json_extract(answers,'$._request')=?))`)
 .bind(Date.now(),answers,token,device,a._chat?1:0,request,request).run()
 if(result.meta.changes)return send({ok:true})
 if(request){
 const prior=await db.prepare(`SELECT answers=? AS same FROM revisions JOIN people ON people.id=revisions.person
 WHERE token=? AND device=? AND people.id=? AND json_extract(answers,'$._request')=?`).bind(answers,token,device,row.id,request).first()
 if(prior)return prior.same?send({ok:true}):error('这次提交已保存，内容有变动，请核对后再提交',409)
 }
 return error()
}
