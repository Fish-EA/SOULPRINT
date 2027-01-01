import chapters from './bank.mjs'
import {run} from './ai.mjs'
const titles=chapters.map(c=>c.title)
const ok=Response.json.bind(Response)
const fail=(error='请检查题目、版本或输入内容')=>ok({error},{status:400})
const text=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n
const question=({id,label,chapter})=>({id,label,chapter,type:'textarea',rows:3,maxLength:500,placeholder:'选填'})
export async function studio(e,d,ask=run){
 const {action,id,seq,edition,label,chapter,key,cap}=d
 const q=(s,...a)=>e.DB.prepare(s).bind(...a)
 const p=await q('SELECT items,device,coalesce(cap,0) cap,EXISTS(SELECT 1 FROM revisions WHERE person=p.id) submitted FROM people p LEFT JOIN limits ON person=p.id WHERE p.id=?',id).first()
 if(!p)return fail()
 const items=JSON.parse(p.items),locked=!!(p.device||p.submitted)
 if(['recycle','restore'].includes(action)){
 const stmt=action==='recycle'?q('INSERT OR IGNORE INTO recycled SELECT id,? FROM library WHERE id=?',Date.now(),key):q('DELETE FROM recycled WHERE id=?',key)
 return (await stmt.run()).meta.changes?ok({}):fail('题目状态已变更，请重新展开题库')
 }
 if(action==='open')return ok({items,locked,cap:p.cap,titles,library:(await e.DB.prepare('SELECT l.*,r.stamp FROM library l LEFT JOIN recycled r USING(id) ORDER BY l.rowid DESC').all()).results})
 if(action==='limit'&&Number.isSafeInteger(cap)&&cap>=0){
 await q('INSERT OR REPLACE INTO limits VALUES(?,?)',id,cap).run();return ok({})
 }
 if(action==='collect'&&items.some(x=>x.id===key&&key.startsWith('extra_'))&&text(label,180)&&titles.includes(chapter)){
 return (await q('INSERT OR IGNORE INTO library VALUES(?,?,?)','lib_'+crypto.randomUUID(),label.trim(),chapter).run()).meta.changes?ok({}):fail('题库或候选池已有同名题')
 }
 if(['add','select','import'].includes(action)){
 if(locked)return fail('首次开始后题单锁定')
 if(action==='select'){
 if(!Array.isArray(d.selected)||!d.selected.includes('name'))return fail()
 for(const x of items)x.draft=!d.selected.includes(x.id)
 }else{
 const x=action==='add'?{id:'extra_'+crypto.randomUUID(),chapter,label:label?.trim()}:await q('SELECT * FROM library WHERE id=? AND id NOT IN (SELECT id FROM recycled)',key).first()
 if(!text(x?.label,180)||!titles.includes(x.chapter)||items.some(i=>i.label===x.label))return fail('题目重复或内容无效')
 items.push(question(x))
 }
 return (await q('UPDATE people SET items=? WHERE id=? AND items=? AND device IS NULL AND NOT EXISTS(SELECT 1 FROM revisions WHERE person=?)',JSON.stringify(items),id,p.items,id).run()).meta.changes?ok({}):fail('题单已变更，请刷新')
 }
 if(!['详细版','标准版','精简版'].includes(edition))return fail()
 const skill=await q('SELECT stamp,token,payload FROM skills WHERE seq=? AND person=?',seq,id).first()
 if(!skill)return fail()
 // A cleanup may remove the selected version while a trial is in flight.
 // SQLite can then reuse its integer seq, even for a different profile.
 const same='EXISTS(SELECT 1 FROM skills WHERE seq=? AND person=? AND stamp IS ? AND token IS ? AND payload IS ?)'
 const snapshot=[seq,id,skill.stamp,skill.token,skill.payload]
 const history=(await q('SELECT * FROM trials WHERE skill=? AND edition=? AND '+same+' ORDER BY seq',seq,edition,...snapshot).all()).results
 if(action==='history')return ok(history)
 if(action==='talk'&&text(d.message,2000)){
 const input={persona:JSON.parse(skill.payload).result[edition],history:history.slice(-10).map(({message,reply})=>({message,reply})),message:d.message}
 try{
 const reply=await ask(e,'trial','根据 persona 延续对话，只返回本轮回复。'+JSON.stringify(input),null,id)
 if(!text(reply,30000))return fail()
 const saved=await q('INSERT INTO trials(skill,edition,message,reply) SELECT ?,?,?,? WHERE '+same,seq,edition,d.message,reply,...snapshot).run()
 return saved.meta.changes?ok({}):fail('试聊版本已变更，回复未保存，请重新选择版本')
 }catch{return fail('试聊失败，请检查模型及预算')}
 }
 if(action==='feedback'&&text(d.feedback,1000)){
 const saved=await q("UPDATE trials SET feedback=? WHERE seq=? AND skill=? AND edition=? AND feedback IS NULL AND length(coalesce((SELECT note FROM supplements WHERE person=?),''))+length(?)<4960 AND "+same,d.feedback.trim(),key,seq,edition,id,d.feedback,...snapshot).run()
 return saved.meta.changes?ok({}):fail('已采用或补充过长，请刷新或整理补充')
 }
 return fail()
}
