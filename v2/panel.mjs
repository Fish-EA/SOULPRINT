import {vaultUI} from './vault-ui.mjs'
import {siteUI} from './site.mjs'
import {studioUI} from "./studio-ui.mjs"
import {skillUI} from "./skill-ui.mjs"
import {aiUI} from './ai-ui.mjs'
import {ui,theme} from './theme.mjs'
import {review} from './review.mjs'
// Keep open edits visible if a session expires. A reload is always explicit.
function observeLogin(){
 // Older WebViews implement abortable requests without the static helper.
 if(typeof AbortSignal.timeout!=='function'){
  AbortSignal.timeout=ms=>{
   const controller=new AbortController()
   setTimeout(()=>controller.abort(),ms)
   return controller.signal
  }
 }
 const send=window.fetch.bind(window)
 window.fetch=async(...args)=>{
  const r=await send(...args)
  if(r.status===403&&r.headers?.get?.('X-Soulprint-Login')==='required'){
   const banner=document.getElementById('expiredLogin')
   if(banner)banner.hidden=false
  }
  return r
 }
 // Both directly loaded pages and dashboards adopted from a parsed HTML
 // document use this listener. The latter may have inert inline attributes.
 document.addEventListener('click',async event=>{
  const button=event.target.closest?.('.mast button.logout')
  if(!button||button.disabled)return
  const hint=document.getElementById('logoutStatus')
  button.disabled=true
  hint.textContent='正在退出…'
  try{
   const r=await fetch('/login/logout',{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)})
   if(!r.ok||await r.text()!=='已退出')throw Error()
   const back=document.createElement('a')
   back.href='/'
   back.textContent='已退出，返回登录页'
   document.body.replaceChildren(back)
   location.replace('/')
  }catch{
   hint.textContent='未能确认退出，请检查网络后重试'
   button.disabled=false
  }
 })
 window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
}
function quotaUI(){
 const el=id=>document.getElementById(id)
 const cap=el('cap'),flow=el('flow'),form=el('quotaForm'),save=el('quotaSave')
 const sync=el('refresh'),summary=el('summary'),status=el('quotaStatus'),meter=el('storageMeter')
 const check=el('storageCheck'),result=el('storageResult')
 const dirty=new Set()
 let revision=0
 const expired=r=>r.status===403&&r.headers?.get?.('X-Soulprint-Login')==='required'
 const again='登录已失效，请重新登录'
 cap.oninput=()=>dirty.add(cap)
 flow.oninput=()=>dirty.add(flow)
 async function load(){
  const current=++revision
  try{
   const r=await fetch('/quota',{cache:'no-store'})
   if(current!==revision)return
   if(expired(r)){summary.textContent=again;meter.hidden=true;return}
   if(!r.ok)throw Error()
   const q=await r.json()
   if(current!==revision)return
   meter.hidden=true
   if(!q){summary.textContent='请先设置额度';return}
   if(q.capacity==null||q.traffic==null){summary.textContent='已用存储 '+(q.used||0).toFixed(3)+' GiB · 请先设置额度，前台暂停';return}
   if(!dirty.has(cap))cap.value=q.capacity
   if(!dirty.has(flow))flow.value=q.traffic
   meter.hidden=!q.synced||!q.capacity
   const usedPct=Math.min(100,Math.max(0,(q.used||0)/(q.capacity||1)*100))
   meter.firstElementChild.style.width=usedPct+'%'
   meter.setAttribute('aria-valuenow',(100-usedPct).toFixed(2))
   summary.textContent='总容量 '+q.capacity+' GiB · 已用 '+(q.used||0).toFixed(6)+' GiB\n剩余存储 '+(q.synced?(q.capacity-q.used).toFixed(6)+' GiB · '+new Date(q.synced).toLocaleString():'未同步')+'\n手填剩余流量 '+q.traffic+' GB · 手动更新于 '+new Date(q.entered).toLocaleString()+'\n前台额度检查 '+(!q.synced||q.capacity-q.used<=5||q.traffic<=10?'已暂停':'通过')
  }catch{
   if(current===revision){summary.textContent='读取额度失败，请稍后重试';meter.hidden=true}
  }
 }
 async function post(path,body){
  if(save.disabled)return
  const checking=path==='/storage-check'
  const target=checking?result:status
  const prior=[cap.value,flow.value]
  save.disabled=sync.disabled=check.disabled=true
  target.textContent=checking?'正在检测…':body?'正在保存并同步…':'正在同步…'
  try{
   const r=await fetch(path,{method:'POST',body,signal:AbortSignal.timeout(checking?90000:30000)})
   if(expired(r)){target.textContent=again;return}
   const message=await r.text()
   if(!(r.headers?.get?.('content-type')||'text/plain').startsWith('text/plain'))throw Error()
   target.textContent=message||'未收到操作确认，请稍后重试'
   if(body&&r.ok){
    if(prior[0]===cap.value)dirty.delete(cap)
    if(prior[1]===flow.value)dirty.delete(flow)
   }
   await load()
  }catch{target.textContent=body?'未收到保存确认，请先重新读取额度核对。':'未收到结果，请检查网络后重试'}
  finally{save.disabled=sync.disabled=check.disabled=false}
 }
 form.onsubmit=event=>{
  event.preventDefault()
  const capacity=cap.valueAsNumber,traffic=flow.valueAsNumber
  if(![capacity,traffic].every(x=>Number.isFinite(x)&&x>=0))return status.textContent='请完整填写容量和剩余流量，数值不能为负。'
  return post('/save',JSON.stringify({capacity,traffic}))
 }
 sync.onclick=()=>post('/sync')
 check.onclick=()=>post('/storage-check')
 el('readQuota').onclick=load
 load()
}
function profileUI(studioUI,skillUI,review,vaultUI){
 const byId=id=>document.getElementById(id)
 const status=byId('profileStatus'),refresh=byId('refreshProfiles'),create=byId('create')
 const err=byId('errorlog'),cards=new Map(),list=byId('profiles')
 const address=byId('address'),link=byId('linkout'),note=byId('nickname')
 let generation=0,issuing=false
 async function request(data){
  let r,result
  try{
   r=await fetch('/people',{method:'POST',body:JSON.stringify(data),cache:'no-store',signal:AbortSignal.timeout(30000)})
   if(r.status===403&&r.headers?.get('X-Soulprint-Login')==='required')throw Error('expired')
   result=await r.json()
   if(!result||typeof result!=='object')throw Error()
  }catch(e){
   if(e.message==='expired')throw Error('登录已失效，请重新登录')
   if(data.action==='list'||data.action==='history')throw Error('读取失败，请检查网络后重试。')
   throw Error('未收到确认。请先刷新档案列表核对，若已建档可重发链接。')
  }
  if(!r.ok)throw Error(result.error||'操作失败，请重试')
  return result
 }
 function showHistory(box,id,data){
 box.replaceChildren()
 if(!data.length)box.textContent='暂无提交'
 for(const row of data){
 const detail=document.createElement('details'),title=document.createElement('summary')
 title.textContent=new Date(row.stamp).toLocaleString()
 detail.append(title)
 if(row.chat){
 const raw=document.createElement('pre')
 const sel=document.createElement('select'),save=document.createElement('button')
 const lines=row.chat.text.split(String.fromCharCode(10))
 const speaker=x=>{
  const line=x.match(/^([^:：]+)[:：](.*)$/)
  const name=line?.[1]?.trim()
  if(name&&name!=='未知'&&line[2].trim())return name
 }
 sel.setAttribute('aria-label','聊天中的本人')
 sel.add(new Option('请选择本人',''))
 for(const name of new Set(lines.map(speaker).filter(Boolean)))sel.add(new Option(name,name))
 sel.value=row.confirmed||row.chat.target
 if(!sel.value)sel.value=''
 const paint=()=>{
 const target=lines.filter(x=>speaker(x)===sel.value)
 save.textContent=sel.value&&sel.value===row.confirmed?'已确认本人':'确认本人'
 save.disabled=!sel.value||sel.value===row.confirmed
 raw.textContent=lines.map(x=>(speaker(x)===sel.value?'● 本人　':'○ 背景　')+x).join(String.fromCharCode(10))
 count.textContent='本人 '+target.length+' 条 · 背景 '+(lines.length-target.length)+' 条'
 }
 const count=document.createElement('p')
 sel.onchange=paint;paint()
 save.onclick=async()=>{
 if(!sel.value||save.disabled)return
 const target=sel.value
 save.disabled=sel.disabled=true
 try{
  await request({action:'review',id,seq:row.seq,target})
  row.confirmed=target
 }catch(e){(window.paperMessage||window.alert)(e.message)}
 finally{sel.disabled=false;paint()}
 }
 detail.append('填写者标记 · '+row.chat.target+'　',sel,save,count)
 raw.style.overflowWrap='anywhere'
 detail.append(raw)
 }
 for(const [label,value] of Object.entries(JSON.parse(row.answers))){
 const p=document.createElement('p');p.textContent=label+'　'+value;detail.append(p)
 }
 box.append(detail)
 }

 }
 function cardFor(id){
  if(cards.has(id))return cards.get(id)
  const card=document.createElement('section'),head=document.createElement('strong')
  const tools=document.createElement('div'),history=document.createElement('div'),state=document.createElement('p')
  state.setAttribute('role','status')
  card.append(head,tools,state,history)
  studioUI(card,id);skillUI(card,id);review(card,id);vaultUI(card,id)
  const entry={card,head,tools,history,state,busy:false}
  cards.set(id,entry)
  return entry
 }
 function render(person){
  const {id}=person,entry=cardFor(id)
  entry.head.textContent=person.note+' · '+(!person.active?'已撤销':person.bound?'已绑定':'待填写')+' · '+person.total+' 次提交'
  entry.tools.replaceChildren()
  for(const [key,title] of [['history','查看答卷'],[person.photos?'photoOff':'photoOn',person.photos?'关闭截图':'允许截图'],[person.chat?'disable':'enable',person.chat?'关闭聊天文本':'开启聊天文本'],['reset','重发链接'],['revoke','撤销']]){
   const b=document.createElement('button');b.textContent=title
   b.disabled=entry.busy||key==='revoke'&&!person.active
   b.onclick=async()=>{
    if(entry.busy||issuing&&key==='reset')return
    entry.busy=true
    for(const button of entry.tools.children)button.disabled=true
    try{
     if(['revoke','reset'].includes(key)&&!await paperConfirm('变更链接权限？','原链接和设备权限将失效，历史答卷保留。继续吗？',person.note,title))return
     entry.state.textContent='处理中…'
     if(key==='history'){
      showHistory(entry.history,id,await request({action:key,id}))
      entry.state.textContent=''
     }else{
      if(key==='reset')await issue(id)
      else{
       await request({action:key,id})
       if(key==='revoke'&&(!link.dataset.owner||link.dataset.owner===id))hideAddress()
       await load()
      }
      entry.state.textContent=key==='reset'?'已重发，请在上方保存新链接。':'已更新'
     }
    }catch(e){entry.state.textContent=e.message}
    finally{
     entry.busy=false
     for(const button of entry.tools.children)button.disabled=button.dataset.unavailable==='yes'
    }
   }
   if(key==='revoke'&&!person.active)b.dataset.unavailable='yes'
   entry.tools.append(b)
  }
  return entry.card
 }
 async function load(){
  const current=++generation
  refresh.disabled=true;status.textContent='正在读取档案…'
  try{
   const rows=await request({action:'list'})
   if(current!==generation)return
   if(!Array.isArray(rows))throw Error('未收到档案列表，请重新读取。')
   const available=new Set(rows.map(p=>p.id))
   for(const [id,entry] of cards)if(!available.has(id)){entry.card.remove();cards.delete(id)}
   // Preserve editors, open reports and trial drafts during a list refresh.
   rows.forEach((person,i)=>{
    const card=render(person)
    if(list.children[i]!==card)list.insertBefore(card,list.children[i]||null)
   })
   status.textContent=rows.length?'共 '+rows.length+' 份档案':'暂无档案'
  }catch(e){if(current===generation)status.textContent=e.message}
  finally{if(current===generation)refresh.disabled=false}
 }
 function hideAddress(){link.hidden=true;address.value='';delete link.dataset.owner}
 async function issue(id){
  if(issuing)throw Error('正在生成链接，请稍后重试。')
  const fields=[note,byId('edition'),byId('photos'),byId('allowchat')]
  if(!id&&!note.value.trim()){note.focus();err.textContent='请填写百字以内的备注';return}
  issuing=true;create.disabled=true;err.textContent=''
  for(const field of fields)field.disabled=true
  try{
   const data=await request(id?{action:'reset',id}:{action:'create',note:note.value,quick:byId('edition').value==='quick',photos:byId('photos').checked,chat:byId('allowchat').checked})
   if(!data.url)throw Error('未收到链接，请先刷新档案列表核对。')
   link.hidden=false;address.value=data.url;link.dataset.owner=id||data.id||''
   if(!id){note.value='';byId('allowchat').checked=false;byId('photos').checked=true}
   await load()
  }finally{issuing=false;create.disabled=false;for(const field of fields)field.disabled=false}
 }
 create.onclick=async()=>{if(!issuing)try{await issue()}catch(e){err.textContent=e.message}}
 byId('copylink').onclick=async()=>{address.select();try{await navigator.clipboard.writeText(address.value);err.textContent='已复制'}catch{err.textContent='请手动复制已选链接'}}
 refresh.onclick=load
 document.addEventListener('soulprint:profiles',load)
 load()
}
export const panel=`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>人物档案 · 资源管理</title>
${theme}
<style>
body.admin{--gap:8px;margin:0 auto;padding:0 16px 24px;background:#fbf6ea;color:#211b16;line-height:1.5}
#expiredLogin{position:sticky;top:0;z-index:10;padding:8px;background:#ffedce;color:#872b13;border:1px solid #c88041;border-radius:10px}
#expiredLogin a{color:inherit;font-weight:700}
.admin .mast{display:flex;align-items:flex-start;justify-content:space-between;padding:14px 20px;margin:0 -16px 12px;color:#1a1714;position:relative}
.admin .mast::after{content:"";position:absolute;bottom:0;left:0;right:0;height:1.5px;background:currentColor;box-shadow:0 0 0 100vmax currentColor;clip-path:inset(0 -100vmax)}
.mast small{display:block;font:400 11px/1.6 "Cascadia Code","JetBrains Mono","SFMono-Regular",Consolas,"Courier New",monospace;color:#d94222;letter-spacing:.16em}
.mast strong{display:block;margin-top:5px;font:700 29px/1.3 "STZhongsong","Songti SC","Noto Serif SC","Source Han Serif SC","SimSun",serif}
.admin .mast .logout{display:grid;place-items:center;background:transparent;border:1.5px solid #1a1714;border-radius:50%;width:38px;height:38px;min-height:38px;padding:0;margin:0}
.logout svg{width:20px;height:20px}
#owner-session-info{margin:6px 0 12px;color:#635548;font-size:13px;line-height:1.55}
.admin :is(section,article,form){background:#fffaf0;border:1px solid #d2c1aa;border-radius:16px;padding:10px 12px;margin:var(--gap) 0}
.admin section>details:only-child{margin:0}
.admin summary{color:#293c34;padding:4px 0;line-height:1.45}
.admin :is(p,pre,details,ul,ol){margin:6px 0}
.admin :is(p,pre,section):empty{display:none}
.admin :is(h1,h2,h3){font-family:Georgia,serif;line-height:1.35;margin:12px 0 6px}
.admin h1{font-size:22px}.admin h2{font-size:19px}.admin h3{font-size:17px}
.admin :is(input,button,textarea,select){padding:8px 10px;margin:4px 4px 4px 0;vertical-align:middle;line-height:1.4}
.admin :is(button,input:not([type=checkbox],[type=radio]),select){min-height:42px}
.admin :is(input[type=checkbox],input[type=radio]){margin:0 6px 0 0;padding:0}
.admin label{display:block;margin:6px 0}
.admin :is(.actions,.queue,.queue article){gap:var(--gap)}
.admin .actions button,.admin .queue button{margin:0}
.admin button.paper-toggle{margin:4px 0;padding:8px 10px}
.admin .paper-confirm footer{margin-top:10px}
.admin #nickname{width:100%}
.admin table{overflow-wrap:anywhere}
</style>
<body class="admin">
<div id="expiredLogin" role="alert" hidden>登录已失效。请先保留未保存的内容，再<a href="/">重新登录</a>。</div>
<script>function __name(fn){return fn}(${observeLogin.toString()})()</script>
<header class="mast"><div><small>SOULPRINT 2.0.2</small><strong>管理后台</strong></div><!--logout--></header><!--session-info--><section><details id="site"></details></section><script>(${siteUI.toString()})(document.querySelector('#site'))</script><section><details><summary>AI 管理中心 · 模型、提示词与用量</summary><div id="center"></div></details></section>
<script>(${aiUI.toString()})(document.querySelector('#center'))</script><h1>人物档案</h1><button id="refreshProfiles" class="secondary">刷新档案列表</button> <span id="profileStatus" role="status"></span><section id="restore-vault"></section><section><input id="nickname" maxlength="100" placeholder="仅自己可见的备注"><select id="edition"><option value="deep">深描版 · 204 题</option><option value="quick">速写版 · 52 题</option></select><label><input type=checkbox checked id="photos">允许上传截图</label><label><input type=checkbox id="allowchat">允许加入聊天文本</label><button id="create">新建专属链接</button>
<div id="linkout" hidden>请立即保存链接，关闭后只能重发。<input readonly id="address" style="width:85%"><button id="copylink">复制链接</button></div><p id="errorlog" role=status></p></section><div id="profiles"></div>
<script>
const vaultUI=${vaultUI.toString()}
vaultUI(document.getElementById("restore-vault"))
const studioUI=${studioUI.toString()}
const skillUI=${skillUI.toString()}
const review=${review.toString()};
(${profileUI.toString()})(studioUI,skillUI,review,vaultUI)
</script>
<h1>缤纷云 · 资源概览</h1><section><div id="storageMeter" role="meter" aria-label="剩余存储比例" style="box-sizing:border-box;height:11px;border:1px solid #c4c7bb;border-radius:999px;overflow:hidden;background:#68ac79" hidden><div style="height:100%;margin-left:auto;background:#df7975"></div></div><pre id="summary" style="margin:6px 0 8px"></pre><button id="refresh">同步桶用量</button> <button id="storageCheck">检测存储</button><p>检测将同步用量，上传并删除一张测试图片。每分钟可检测一次。</p><p id="storageResult" role="status"></p></section>
<form id="quotaForm">分配给本桶的容量 GiB<input type=number min=0 step=any required id="cap"><br>停服判断用剩余流量 GB（手填）<input type=number min=0 step=any required id="flow"><button type="submit" id="quotaSave">保存并同步</button> <button class="secondary" type="button" id="readQuota">重新读取额度</button><p id="quotaStatus" role="status"></p></form>
<p>剩余存储 ≤ 5 GiB 或手填剩余流量 ≤ 10 GB 时，全部前台暂停。仅存储用量自动同步。</p>
<section><details><summary id="freePlan">缤纷云 · 免费额度参考</summary>
<p>存储前 <b>50 GiB</b> 免费 · 前 <b>5 个</b> Let's Encrypt 单域名自动证书免费</p>
<p>HTTP/HTTPS 流量每月 3 × 10 GB。S4 请求每月两项各 10 万次，内置 CDN 请求每月 10 万次。</p>
<table style="width:100%;text-align:left;line-height:1.7;font-size:.9em">
<thead><tr><th scope="col">计量项目</th><th scope="col">流量/月</th><th scope="col">请求/月</th></tr></thead>
<tbody><tr><th scope="row">S4 出口</th><td>10 GB</td><td>10 万次</td></tr>
<tr><th scope="row">内置 CDN 回源 S4</th><td>10 GB</td><td>10 万次</td></tr>
<tr><th scope="row">内置 CDN 出口</th><td>10 GB</td><td>10 万次</td></tr></tbody></table>
<p>每日每项上限为 <b>5 GB</b> 和 <b>1 万次</b>。内置 CDN 出口与回源的流量、请求数，中国大陆和海外各自享有上述额度。</p>
<p>各项独立计算。手填 30 GB 不能保证 S4 出口可用 30 GB。请对照缤纷云控制台核对各项余量，本站不自动跟踪流量或请求数。</p>
</details></section>
<h3>私有桶 · 管理员文本归档</h3><input type=file accept=".txt" id="file"><button id="upload">保存 TXT</button><progress id="archiveBar" hidden aria-label="上传文本归档" style="width:100%;accent-color:#df592b"></progress><p id="msg" role="status"></p>
<script>
(${quotaUI.toString()})()
let archiveRequest=null
file.onchange=()=>{archiveRequest=null;upload.textContent='保存 TXT';msg.textContent=''}
upload.onclick=async()=>{
 const f=file.files[0]
 if(!f)return msg.textContent='请先选择 TXT'
 if(!f.size||f.size>1048576)return msg.textContent='请选择 1 MB 内的非空 TXT'
 upload.disabled=file.disabled=true
 archiveBar.hidden=false
 msg.textContent='正在上传归档…'
 try{
 archiveRequest??=crypto.randomUUID()
 const res=await fetch('/archive',{method:'POST',headers:{'X-Upload-Id':archiveRequest},body:f,signal:AbortSignal.timeout(60000),redirect:'error'})
 if(res.status===403&&res.headers?.get('X-Soulprint-Login')==='required'){msg.textContent='登录已失效，请重新登录';return}
 if(res.status===400){msg.textContent=await res.text();return}
 if(!res.ok)throw Error()
 msg.textContent=await res.text()
 archiveRequest=null;file.value='';upload.textContent='保存 TXT'
 }catch{upload.textContent='重试上传';msg.textContent='未收到保存确认。可直接重试，同一文件会沿用本次归档位置。'}
 finally{upload.disabled=file.disabled=false;archiveBar.hidden=true}
}
</script>${ui}`
