import {uploadRequest,fileKey} from './transfer.mjs'
import {run} from './ai.mjs'
import {analyse} from './analysis.mjs'
import {AwsClient} from 'aws4fetch'
import chapters from './bank.mjs'
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}})
const fail=error=>json({error},400)
// Check ordered result sets in the write itself, including when no job exists yet.
// Page large snapshots so an archive with many answers avoids a single large D1 value.
export function unchangedRows(id,...tables){
 const checks=[],args=[]
 for(const [sql,columns,rows] of tables){
 const keys=columns.split(',')
 let page=[],size=0,offset=0
 const flush=last=>{
 // One extra row on the last page detects records appended during the operation.
 checks.push(`(SELECT json_group_array(json_array(${columns})) FROM (SELECT * FROM (${sql}) LIMIT ${page.length+Number(last)} OFFSET ${offset}))=?`)
 args.push(id,'['+page.join(',')+']')
 offset+=page.length;page=[];size=0
 }
 for(const row of rows){
 const value=JSON.stringify(keys.map(k=>row[k]))
 if(size+value.length>400000&&page.length)flush(false)
 page.push(value);size+=value.length
 }
 flush(true)
 }
 return {condition:checks.join(' AND '),args}
}
export function object(e,key,method='GET',body,mime){
 const client=new AwsClient({accessKeyId:e.S3_KEY,secretAccessKey:e.S3_SECRET,region:e.REGION,service:'s3'})
 return client.fetch('https://'+e.BUCKET+'.'+e.S3_HOST+'/private/shots/'+key,{method,body,headers:mime?{'Content-Type':mime}:{},redirect:'manual'})
}
export async function upload(e,r,id,source){
 const size=3*1024*1024
 if(!id||!(+r.headers.get('content-length')>0)||+r.headers.get('content-length')>size)return fail('每张图片限 3 MB')
 const body=await r.arrayBuffer(),b=new Uint8Array(body)
 const mime=b[0]===255&&b[1]===216&&b[2]===255?'image/jpeg':[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v)?'image/png':''
 if(!mime||mime!==r.headers.get('content-type')||body.byteLength>size)return json({error:'请选择 PNG 或 JPEG 截图',code:'INVALID_IMAGE'},400)
 // Guest files deduplicate by content. Admin retries share a key only for one selection.
 const request=source==='admin'?uploadRequest(r):null
 let key=source==='guest'?await fileKey('guest:'+id+':',b):
 request?await fileKey('admin:'+id+':'+request+':',b):crypto.randomUUID()
 // A retention cleanup can keep the transcript after removing the object.
 if(source==='guest'){
 const base=key
 for(let n=1;await e.DB.prepare("SELECT 1 FROM shots WHERE id=? AND source='text'").bind(key).first();n++)key=base+'-'+n
 }
 // Only ready=1 is visible. A negative start time lets a retry reclaim a stalled PUT.
 const pending=-Date.now()
 const saved=await e.DB.prepare("INSERT INTO shots(id,person,source,mime,ready) SELECT ?,id,?,?,? FROM people WHERE id=? AND (?='admin' OR (NOT EXISTS(SELECT 1 FROM photo_off WHERE person=people.id) AND (SELECT COUNT(*) FROM shots WHERE person=people.id AND source='guest')<20)) ON CONFLICT(id) DO NOTHING").bind(key,source,mime,pending,id,source).run()
 if(!saved.meta.changes){
 const prior=await e.DB.prepare("SELECT ready FROM shots WHERE id=? AND person=? AND source=? AND (source='admin' OR NOT EXISTS(SELECT 1 FROM photo_off WHERE person=?))").bind(key,id,source,id).first()
 if(!prior)return json({error:'上传已关闭或达到 20 张上限，请联系邀请人',code:'PHOTO_LIMIT'},400)
 if(prior.ready===1)return json({ok:true,duplicate:true})
 const claimed=await e.DB.prepare('UPDATE shots SET ready=? WHERE id=? AND ready<0 AND ready>?').bind(pending,key,pending+120000).run()
 if(!claimed.meta.changes)return fail('同一截图正在上传，请稍后重试')
 }
 try{
 const res=await object(e,key,'PUT',body,mime)
 if(!res.ok)throw Error()
 const finished=await e.DB.prepare('UPDATE shots SET ready=1 WHERE id=? AND ready=?').bind(key,pending).run()
 if(!finished.meta.changes)return fail('已有新上传请求，请稍后核对')
 return json({ok:true})
 }catch{
 await e.DB.prepare('DELETE FROM shots WHERE id=? AND ready=?').bind(key,pending).run()
 return fail('截图未保存，请检查私有桶配置')
 }
}
export async function material(e,r){
 const db=e.DB
 if(r.headers.get('x-person'))return upload(e,r,r.headers.get('x-person'),'admin')
 const {action,id,key,body,target,chapter,label,count}=await r.json()
 const model=(_,text,image)=>run(e,image?'ocr':'analysis',text,image,id)
 const person=await db.prepare('SELECT items,device FROM people WHERE id=?').bind(id).first()
 if(!person)return fail('人物不存在')
 if(action==='list')return json((await db.prepare('SELECT id,source,body,target FROM shots WHERE person=? AND ready=1 ORDER BY rowid').bind(id).all()).results)
 const all=JSON.parse(person.items)
 const locked=!!person.device||!!await db.prepare('SELECT seq FROM revisions WHERE person=? LIMIT 1').bind(id).first()
 if(action==='pool')return json({locked,rows:all.filter(q=>q.id.startsWith('extra_'))})
 const save=async({condition='1',args=[]}={})=> (await db.prepare('UPDATE people SET items=? WHERE id=? AND items=? AND device IS NULL AND NOT EXISTS(SELECT 1 FROM revisions WHERE person=?) AND '+condition).bind(JSON.stringify(all),id,person.items,id,...args).run()).meta.changes
 if(['adopt','return','edit'].includes(action)){
 const q=all.find(x=>x.id===key&&x.id.startsWith('extra_'))
 if(locked||!q)return fail('题单已锁定或题目不存在')
 if(action==='return')q.draft=true
 else{
 if(!q.draft||!chapters.some(c=>c.title===chapter)||!label?.trim()||label.length>180||all.some(x=>x!==q&&x.label===label.trim()))return fail('请检查题目内容、重复项及章节')
 Object.assign(q,{label:label.trim(),chapter,draft:action==='edit'})
 }
 return await save()?json({ok:true}):fail('题单已更新，请刷新')
 }
 if(action==='text'){
 if(typeof body!=='string'||body.length>60000||!body.trim())return fail('请提供 6 万字以内聊天文本')
 const request=uploadRequest(r)
 const textKey=request?await fileKey('text:'+id+':'+request+':',new TextEncoder().encode(body)):crypto.randomUUID()
 const saved=await db.prepare("INSERT INTO shots(id,person,source,mime,body,ready) VALUES(?,?,'text','text/plain',?,1) ON CONFLICT(id) DO NOTHING").bind(textKey,id,body).run()
 return json(saved.meta.changes?{ok:true}:{ok:true,duplicate:true})
 }
 if(action==='recommend'){
 if(locked)return fail('题单已锁定')
 const saved=await db.prepare('SELECT report FROM analyses WHERE person=?').bind(id).first()
 if(!saved)return fail('请先完成联合分析')
 try{
 const n=Number(await run(e,'questions','根据已核准分析和已选题目，推荐补充开放题数量，仅输出1至8的一个整数。'+JSON.stringify({summary:JSON.parse(saved.report).summary,questions:all.filter(x=>!x.draft).map(x=>x.label)}),null,id))
 return Number.isInteger(n)&&n>=1&&n<=8?json({count:n}):fail('请手动填写题数')
 }catch{return fail('推荐失败，可手动填写题数')}
 }
 if(action==='report'){
 const row=await db.prepare('SELECT stamp,report FROM analyses WHERE person=?').bind(id).first()
 return json(row?{...JSON.parse(row.report),stamp:row.stamp}:null)
 }
 const joint=action==='analyse'||action==='joint'
 if(joint&&locked&&action==='joint')return fail('题单已锁定，可以单独分析')
 const shot=joint?{}:await db.prepare('SELECT * FROM shots WHERE person=? AND id=? AND ready=1').bind(id,key||'').first()
 if(!shot)return fail('没有找到材料')
 if(action==='confirm'){
 const speaker=typeof target==='string'?target.trim():''
 const lines=typeof body==='string'?body.split(/\r?\n/).filter(x=>x.trim()).map(x=>x.match(/^([^:：]{1,40})[:：](.+)$/)):[]
 if(!speaker||speaker==='未知'||body?.length>(shot.source==='text'?60000:16000)||!lines.every(x=>x?.[1].trim()&&x[2].trim())||!lines.some(x=>x[1].trim()===speaker))return fail('每行按 昵称：消息 填写，并指定有发言的本人')
 const saved=await db.prepare('UPDATE shots SET body=?,target=? WHERE person=? AND id=? AND ready=1 AND body IS ? AND target IS ?').bind(body,speaker,id,key,shot.body,shot.target).run()
 if(!saved.meta.changes)return fail('材料已更新，请刷新')
 return json({ok:true})
 }
 try{
 if(action==='questions'||joint){
 let analysis,guard
 if(joint){
 const shotsSQL='SELECT id,source,body,target FROM shots WHERE person=? AND ready=1 ORDER BY rowid'
 const revisionSQL='SELECT seq,answers,target FROM revisions LEFT JOIN speaker_review ON revision=seq WHERE person=? ORDER BY seq DESC LIMIT 1'
 const jobSQL='SELECT token FROM jobs WHERE person=?'
 const read=async sql=>(await db.prepare(sql).bind(id).all()).results
 const jobs=await read(jobSQL),sources=await read(shotsSQL),revisions=await read(revisionSQL)
 guard=unchangedRows(id,[jobSQL,'token',jobs],[shotsSQL,'id,source,body,target',sources],[revisionSQL,'seq,answers,target',revisions])
 const latest=revisions[0],chat=latest&&JSON.parse(latest.answers)._chat
 if(chat)sources.push({id:String(latest.seq),source:'revision',body:chat.text,target:latest.target})
 const report=await analyse(sources,prompt=>model(e,prompt))
 if(!(await db.prepare('INSERT OR REPLACE INTO analyses(person,stamp,report) SELECT ?,?,? WHERE '+guard.condition).bind(id,Date.now(),JSON.stringify(report),...guard.args).run()).meta.changes)return fail('材料已更新，请重新分析')
 if(action==='analyse')return json(report)
 analysis=report.summary
 }
 const n=Number.isInteger(count)&&count>=1&&count<=8?count:'自行推荐1至5'
 if(!joint){
 if(locked)return fail('已开始填写，题单已锁定')
 if(!shot.target||shot.target==='未知'||shot.body!==body||typeof target!=='string'||shot.target!==target.trim())return fail('请先确认当前文字与本人')
 guard={condition:'EXISTS(SELECT 1 FROM shots WHERE person=? AND id=? AND ready=1 AND source=? AND body=? AND target=?)',args:[id,key,shot.source,body,shot.target]}
 const samples=body.split(/\r?\n/).filter(x=>x.split(/[:：]/)[0].trim()===shot.target).map(x=>x.replace(/^[^:：]+[:：]/,'')).filter(x=>x.trim())
 if(!samples.length)return fail('请先核对至少一条本人发言')
 analysis=await model(e,'只根据以下本人消息，总结有依据的语言习惯及需要追问的不确定情境，证据不足不推断，不包含个人信息。'+JSON.stringify(samples))
 }
 const out=await run(e,'questions','依据分析提出'+n+'道自然、中立、无姓名和聊天原话的开放题。避免重复已有题。仅返回 JSON 字符串数组。分析：'+analysis+' 已有题：'+JSON.stringify(JSON.parse(person.items).map(q=>q.label)),null,id)
 const list=JSON.parse(out.replace(/^\x60{3}(json)?|\x60{3}$/gi,''))
 const questions=[...new Set(list.filter(x=>typeof x==='string').map(x=>x.trim()).filter(x=>x&&x.length<=180&&!all.some(q=>q.label===x)))].slice(0,typeof n==='number'?n:5)
 if(!questions.length)return fail('没有可用候选题')
 for(const text of questions){
 all.push({id:'extra_'+crypto.randomUUID(),type:'textarea',draft:true,label:text.trim(),chapter:'情境',rows:3,maxLength:500,placeholder:'选填，按自己的习惯回答'})
 }
 if(!await save(guard))return fail('题单或材料已更新，请刷新并重新出题')
 return json({analysis,questions})
 }
 if(shot.source==='text')return fail('纯文本没有原图')
 const res=await object(e,key)
 if(!res.ok)return fail('读取原图失败')
 if(action==='image')return new Response(res.body,{headers:{'content-type':shot.mime,'cache-control':'no-store','x-content-type-options':'nosniff'}})
 if(action==='ocr'){
 const bytes=new Uint8Array(await res.arrayBuffer())
 let raw=''
 for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
 return json({text:await model(e,'按顺序逐行转写聊天原话。格式为昵称：消息。无昵称用左方、右方，不确定用未知。忽略系统提示和引用，不猜测身份，不输出说明。','data:'+shot.mime+';base64,'+btoa(raw))})
 }
 }catch(err){
 const hint={
 EMPTY_EVIDENCE:'模型返回空列表，请核对材料是否足够',
 BAD_REF:'模型引用的编号与本人发言不符，请重试',
 NO_NOTE:'模型引用了本人原话但缺少分析说明，请重试',
 NO_QUOTES:'模型引文与本人原话不一致，请重试或核对转写',
 BAD_EVIDENCE:'模型未返回有效证据列表，请检查聊天分析模型与提示词',
 ANALYSIS_TRUNCATED:'聊天分析输出达到上限，请减少材料或更换模型'
 }[err?.code]
 return fail(hint||(/^(请配置|模型|没有可核验|请先核对|本次超过)/.test(err?.message)?err.message:'材料处理失败，请检查服务或模型输出'))
 }
 return fail('操作无效')
}
