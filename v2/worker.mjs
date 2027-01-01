import {uploadRequest,fileKey} from './transfer.mjs'
import {emailAuth} from './auth.mjs'
import {vault} from './vault.mjs'
import {publicAI} from './public-ai.mjs'
import {current,configure} from './site.mjs'
import {studio} from './studio.mjs'
import {control} from './ai.mjs'
import {material,object} from './shots.mjs'
import {manage,respond} from './people.mjs'
import {survey} from './survey.mjs'
import {AwsClient} from 'aws4fetch'
import {createRemoteJWKSet,jwtVerify} from 'jose'
import {panel} from './panel.mjs'
const read=e=>e.DB.prepare('SELECT * FROM quota WHERE id=1').first()
export function status(q){
 const left=q?.capacity-q?.used
 const paused=!q?.synced||!Number.isFinite(left)||left<=5||!(q.traffic>10)
 const remaining=paused?0:Math.min(100,Math.max(0,100-Math.ceil(q.used/q.capacity*100)))
 const approx=left<10?'不足 10 GB':(Math.floor(left/5)*5)+' GB 以上'
 return {paused,remaining,storage:paused?'暂停服务':approx}
}
async function sync(e){
 const r=await fetch('https://api.bitiful.com/s4/data/'+encodeURIComponent(e.BUCKET)+'/usage',{headers:{Authorization:e.BITIFUL_TOKEN},redirect:'manual',signal:AbortSignal.timeout(12000)})
 if(!r.ok)throw Error('usage')
 const n=(await r.json()).total_bytes
 if(!Number.isSafeInteger(n)||n<0)throw Error('bytes')
 await e.DB.prepare('INSERT INTO quota(id,used,synced) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET used=excluded.used,synced=excluded.synced').bind(n/1073741824,Date.now()).run()
}
const reply=(body,code=200,type='text/plain')=>new Response(body,{status:code,headers:{'content-type':type+'; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"frame-ancestors 'none'; base-uri 'none'"}})
async function checkStorage(e){
 const now=Date.now()
 const ok=await e.DB.prepare("INSERT INTO burst VALUES('storage-check',?,1) ON CONFLICT(bucket) DO UPDATE SET expires=excluded.expires WHERE expires<=? RETURNING hits").bind(now+60000,now).first()
 if(!ok)return reply('请一分钟后再检测',429)
 let r={},key='beta-'+crypto.randomUUID()
 try{await sync(e);r.sync=true}catch(x){r.sync=x.message==='usage'?'usage':'failed'}
 let data=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),c=>c.charCodeAt(0))
 try{
 const put=await object(e,key,'PUT',data.buffer,'image/png')
 r.put=put.status
 if(put.ok){
 const g=await object(e,key);r.get=g.status
 r.match=String(new Uint8Array(await g.arrayBuffer()))===String(data)
 r.anon=(await fetch('https://'+e.BUCKET+'.'+e.S3_HOST+'/private/shots/'+key,{redirect:'manual',signal:AbortSignal.timeout(12000)})).status
 }
 }catch{r.error=true}finally{
 try{r.del=(await object(e,key,'DELETE')).status;r.after=(await object(e,key)).status}catch{r.cleanup=false}

 }
 const passed=r.put>=200&&r.put<300&&r.get===200&&r.match&&[403,404].includes(r.anon)&&r.del>=200&&r.del<300&&r.after===404&&r.sync===true
 return reply((passed?'检测通过':'请核对配置')+' · 用量 '+(r.sync===true?'成功':'失败')+' · 上传 '+(r.put||'失败')+' · 读回 '+(r.match?'一致':'失败')+' · 匿名读取 '+(r.anon||'未知')+' · 删除 '+(r.del||'未知')+' · 删除后读取 '+(r.after||'未知')+(r.after===404?'':' · 请检查 private/shots/'+key),passed?200:502)
}
async function admin(r,e,u,ctx){
 if(e.AUTH_MODE==='email'){
 const gate=await emailAuth(r,e,u)
 if(gate)return gate
 }else try{
 const issuer='https://'+e.ACCESS_TEAM+'.cloudflareaccess.com'
 const keys=createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs'))
 const {payload}=await jwtVerify(r.headers.get('Cf-Access-Jwt-Assertion'),keys,{audience:e.ACCESS_AUD,issuer,requiredClaims:['exp','email']})
 if(!e.OWNER||!e.ACCESS_AUD||payload.email!==e.OWNER)throw Error()
 }catch{return reply('无权访问',403)}
 if(r.method==='GET'&&u.pathname==='/')return reply(e.AUTH_MODE==='email'?panel.replace('<!--session-info-->','<p id="owner-session-info" role="status">登录已保留 · 使用浏览器 Cookie，最长 8 小时。共用设备请用完退出。</p>').replace('<!--logout-->',`<button type="button" class="logout" aria-label="退出登录" title="退出登录"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none">
  <path d="M 40,3 H 10 C 5.03,3 1,7.03 1,12 V 52 C 1,56.97 5.03,61 10,61 H 40 C 41.66,61 43,59.66 43,58 V 49 H 36 V 54 H 10 C 8.9,54 8,53.1 8,52 V 12 C 8,10.9 8.9,10 10,10 H 36 V 15 H 43 V 6 C 43,4.34 41.66,3 40,3 Z" fill="#000000"/>
  <path d="M 18,28 H 50 V 19.5 L 64,32 L 50,44.5 V 36 H 18 Z" fill="#000000"/>
</svg></button><span role="status" id="logoutStatus" style="position:absolute;top:0;font-size:12px"></span>`):panel,200,'text/html')
 if(r.method==='GET'&&u.pathname==='/quota')return reply(JSON.stringify(await read(e)??null),200,'application/json')
 if(r.method!=='POST'||r.headers.get('Origin')!==u.origin)return reply('禁止访问',403)
 if(u.pathname==='/storage-check')return await checkStorage(e)
 if(u.pathname==='/vault')return await vault(e,await r.json())
 if(u.pathname==='/site')return configure(e.DB,await r.json())
 if(u.pathname==='/studio'){const d=await r.json();const res=await studio(e,d);return res}
 if(u.pathname==='/ai'){
 try{return reply(JSON.stringify(await control(e,await r.json())),200,'application/json')}
 catch(err){return reply(JSON.stringify({error:/^(模型|请|首次|单价|提示词)/.test(err.message)?err.message:'配置或连接失败，请核对接口、密钥和数据库'}),400,'application/json')}
 }
 if(['/skills','/materials','/people'].includes(u.pathname)){
 const res=await (u.pathname==='/skills'?skills(e,await r.json(),ctx):u.pathname==='/materials'?material(e,r):manage(e.DB,e.PUBLIC_HOST,await r.json()))
 return res
 }

 if(u.pathname==='/save'){
 const {capacity,traffic}=await r.json()
 if(![capacity,traffic].every(x=>Number.isFinite(x)&&x>=0))return reply('无效额度',400)
 await e.DB.prepare('INSERT INTO quota(id,capacity,traffic,entered) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET capacity=excluded.capacity,traffic=excluded.traffic,entered=excluded.entered').bind(capacity,traffic,Date.now()).run()
 }
 if(['/save','/sync'].includes(u.pathname)){
 const saved=u.pathname==='/save'
 try{await sync(e)}
 catch{
 return saved?reply('额度已保存，本次用量同步失败。请稍后点「同步桶用量」，不用重复保存。',202):reply('用量同步失败，保留上次读数。请稍后重试。',502)
 }
 return reply(saved?'额度已保存并同步':'已同步')
 }
 if(u.pathname==='/archive'){
 const b=await r.arrayBuffer()
 if(b.byteLength>1048576||!b.byteLength)return reply('仅支持 1 MB 以内文本',400)
 try{new TextDecoder('utf8',{fatal:true}).decode(b)}catch{return reply('请选择 UTF-8 编码的文本',400)}
 const s3=new AwsClient({accessKeyId:e.S3_KEY,secretAccessKey:e.S3_SECRET,service:'s3',region:e.REGION})
 const request=uploadRequest(r)
 const path='private/'+(request?await fileKey('archive:'+request+':',new Uint8Array(b)):crypto.randomUUID())+'.txt'
 const res=await s3.fetch('https://'+e.BUCKET+'.'+e.S3_HOST+'/'+path,{method:'PUT',headers:{'content-type':'text/plain'},body:b,redirect:'manual'})
 return res.ok?reply('已存入 '+path):reply('写入失败',502)
 }
 return reply('',404)
}
import {drain,skills} from './fusion.mjs'
export default {
 scheduled:(event,e,ctx)=>event?.cron==='* * * * *'?drain(e):Promise.all([sync(e),e.AUTH_MODE==='email'&&e.DB.batch([e.DB.prepare('DELETE FROM login_codes WHERE stamp<=?').bind(Date.now()-3600000),e.DB.prepare('DELETE FROM login_sessions WHERE expires<=?').bind(Date.now())]),ctx&&e.DB.prepare('DELETE FROM fusion_steps WHERE expires<=?').bind(Date.now()).run(),ctx&&e.DB.prepare('DELETE FROM burst WHERE expires<=?').bind(Date.now()).run()]),
 async fetch(r,e,ctx){
 try{
 const u=new URL(r.url)
 if(u.hostname===e.ADMIN_HOST)return await admin(r,e,u,ctx)
 if(u.hostname!==e.PUBLIC_HOST)return reply('',404)
 const q=status(await read(e)),site=await current(e.DB)
 const invite=u.pathname.startsWith('/s/')
 q.paused=q.paused||site.maintenance||!(invite?site.invite:site.self)
 q.site={...site,calls:undefined}
 if(u.pathname==='/availability')return reply(JSON.stringify(q),200,'application/json')
 if(q.paused)return reply('<meta charset=utf-8><meta name=viewport content="width=device-width"><dialog open style="top:25%;padding:2rem;border-radius:1rem"><h2>服务暂不可用</h2>此入口暂时关闭或资源不足。请稍后刷新。</dialog>',503,'text/html')
 if(u.pathname==='/api/self')return await publicAI(e,r,site)
 if(u.pathname.startsWith('/s/')){if(!/^[/]s[/][a-f0-9-]{36}$/.test(u.pathname))return reply('',404);if(r.method==='GET'){
 const safe=x=>x.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const page=survey.replace('<h1>人格拓印机</h1>',()=>(site.logo?'<img width="64" alt="" src="'+site.logo+'">':'')+'<h1>'+safe(site.name)+'</h1><p>'+safe(site.notice)+'</p><p>'+safe(site.statement)+'</p>')
 return reply(page,200,'text/html')
 }const res=await respond(e.DB,r,e);return res}
 const asset=await e.ASSETS.fetch(r); const res=new Response(asset.body,asset) 
 res.headers.set('cache-control','no-store')
 return res
 }catch{return reply('服务暂不可用，请检查配置或稍后重试',503)}
 }}
