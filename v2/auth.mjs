import {loginPage} from './login.mjs'
const enc=new TextEncoder()
const random=()=>crypto.randomUUID()+crypto.randomUUID()
const cookie=(name,value,age)=>'__Host-sp-'+name+'='+value+'; Path=/; Max-Age='+age+'; HttpOnly; Secure; SameSite=Strict'
const reply=(s,status=200,set='',type='text/plain',extra={})=>new Response(s,{status,headers:{'content-type':type+'; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','content-security-policy':"frame-ancestors 'none'; base-uri 'none'; form-action 'self'",...(set?{'set-cookie':set}:{}),...extra}})
const cookieHelp='当前浏览器未保留登录信息。请允许本站使用 Cookie，或用系统浏览器打开后台并重新发送验证码。'
const expired='本次验证已过期、已使用或尝试次数已满，请重新发送验证码。'
export async function emailAuth(r,e,u){
 const read=k=>{
  const prefix='__Host-sp-'+k+'='
  return (r.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(prefix))?.slice(prefix.length)
 }
 const owner=e.OWNER?.trim().toLowerCase(),now=Date.now()
 const q=(s,...args)=>e.DB.prepare(s).bind(...args)
 const deny=()=>reply('登录已失效，请重新登录',403,'','text/plain',{'X-Soulprint-Login':'required'})
 if(!owner||!e.LOGIN_SECRET||e.LOGIN_SECRET.length<40)return reply('后台登录尚未配置',503)
 const secret=await crypto.subtle.importKey('raw',enc.encode(e.LOGIN_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 const digest=async data=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC',secret,enc.encode(owner+'|'+data)))))
 // A page-only session is returned only after the owner completes verification.
 // Its separate proof never authenticates a cookie or another form.
 const tab=r.headers.get('X-Soulprint-Session')
 const session=tab||read('session')
 const sessionProof=()=>digest((tab?'page-session:':'session:')+session)
 const signedIn=async()=>!!session&&!!await q('SELECT 1 FROM login_sessions WHERE proof=? AND expires>?',await sessionProof(),now).first()
 const browser=read('browser')
 if(u.pathname==='/login/status'&&r.method==='GET')return await signedIn()?reply('已登录'):deny()
 if(u.pathname.startsWith('/login/')){
  if(r.method!=='POST'||r.headers.get('Origin')!==u.origin)return reply('无法确认登录页面来源，请直接在浏览器中打开后台网址重试。',403)
  if(u.pathname==='/login/logout'){
   if(session)await q('DELETE FROM login_sessions WHERE proof=?',await sessionProof()).run()
   return reply('已退出',200,tab?'':cookie('session','',0))
  }
  if(u.pathname==='/login/prepare'){
   // Prefer cookies. A separate form binding stays in this tab if cookies are unavailable.
   return reply('已准备',200,cookie('browser',browser||random(),28800),'text/plain',{'X-Soulprint-Form':random()})
  }
  if(!['/login/send','/login/verify'].includes(u.pathname))return deny()
  const ip=r.headers.get('CF-Connecting-IP')
  if(ip){
   const minute=Math.floor(now/60000)
   const bucket=await digest('login:'+minute+':'+ip)
   const allowed=await q('INSERT INTO burst VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<12 RETURNING hits',bucket,(minute+1)*60000).first()
   if(!allowed)return reply('请求过于频繁，请稍后再试',429)
  }
  if(Number(r.headers.get('content-length'))>1024)return reply('请求过大',413)
  const raw=await r.text()
  if(raw.length>1024)return reply('请求过大',413)
  let d
  try{d=JSON.parse(raw)}catch{return reply('无法读取表单，请刷新登录页重试。',400)}
  const matches=typeof d?.email==='string'&&d.email.trim().toLowerCase()===owner
  const sending=u.pathname==='/login/send'
  // The identifier alone cannot verify a code. Legacy pages keep their challenge cookie.
  const modern=d?.flow!==undefined
  if(modern&&(typeof d.flow!=='string'||!/^[a-f0-9]{32}$/.test(d.flow)))return reply('本页缺少发码记录，请重新发送验证码。',400)
  const form=r.headers.get('X-Soulprint-Form')
  const pageOnly=modern&&(!sending||!browser||d.pageOnly===true)&&/^[0-9a-f-]{72}$/.test(form||'')
  if(modern&&!browser&&!pageOnly)return reply(cookieHelp,403)
  const id=modern?await digest((pageOnly?'page-form:'+form:'form:'+browser)+':'+d.flow):sending?random():read('challenge')
  if(sending){
   if(!e.RESEND_API_KEY)return reply('发信服务尚未配置',503)
   if(matches){
    const n=new Uint32Array(1)
    do{crypto.getRandomValues(n)}while(n[0]>=4200000000)
    const code=String(n[0]%100000000).padStart(8,'0')
    const saved=await q('INSERT OR IGNORE INTO login_codes(id,stamp,proof) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM login_codes WHERE stamp>?) AND (SELECT count(*) FROM login_codes WHERE stamp>?)<6',id,now,await digest(id+':'+code),now-60000,now-3600000).run()
    if(!saved.meta.changes)return reply('发送过于频繁。每分钟限 1 封，每小时限 6 封，请稍后再试。',429)
    let mail
    try{mail=await fetch('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+e.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:e.MAIL_FROM||'SOULPRINT <onboarding@resend.dev>',to:[owner],subject:'SOULPRINT 登录验证码',text:'你的登录验证码为 '+code+'，5 分钟内有效。请勿转发。若非本人操作请忽略。'})})
    }catch{}
    if(!mail?.ok)return reply('发信失败，请检查服务配置',502)
   }
   return reply('已受理',200,modern?'':cookie('challenge',id,300),'text/plain',pageOnly?{'X-Soulprint-Mode':'page'}:{})
  }
  if(!id)return reply('找不到这次发码记录。请在原浏览器的同一页面重新发送验证码。',403)
  if(!matches)return reply('请核对发码时使用的站主邮箱，并在原页面完成登录。',403)
  if(typeof d.code!=='string'||!/^\d{8}$/.test(d.code))return reply('请填写完整的 8 位数字验证码。',400)
  const check=await digest(id+':'+d.code)
  const value=random()
  // Both statements run in a single D1 transaction. A failed session insert
  // must not consume the code. A committed code cannot create another session.
  const [issued,attempt]=await e.DB.batch([
   q('INSERT INTO login_sessions(proof,expires) SELECT ?,? FROM login_codes WHERE id=? AND proof=? AND stamp>? AND tries<5',await digest((pageOnly?'page-session:':'session:')+value),now+28800000,id,check,now-300000),
   q('UPDATE login_codes SET tries=tries+1,proof=CASE WHEN proof=? THEN NULL ELSE proof END WHERE id=? AND proof IS NOT NULL AND stamp>? AND tries<5',check,id,now-300000)
  ])
  if(!issued.meta.changes)return reply(attempt.meta.changes?'验证码不匹配，请使用此页最近一次发送的 8 位验证码。':expired,403)
  return pageOnly?reply('已登录',200,'','text/plain',{'X-Soulprint-Session':value}):reply('已登录',200,cookie('session',value,28800))
 }
 if(await signedIn())return null
 return r.method==='GET'&&u.pathname==='/'?reply(loginPage,200,browser?'':cookie('browser',random(),28800),'text/html'):deny()
}
