import {monthStart} from './public-ai.mjs'
export const defaults={logo:'',own:true,hosted:false,calls:0,name:'人格拓印机',seal:'拓',intro:'',notice:'',statement:'',maintenance:false,self:true,invite:true}
export async function current(db){
 const row=await db.prepare('SELECT settings FROM site_versions ORDER BY seq DESC LIMIT 1').first()
 return {...defaults,...JSON.parse(row?.settings||'{}')}
}
export async function configure(db,d){
 if(d.action==='list')return Response.json({current:await current(db),logs:(await db.prepare('SELECT stamp,event FROM audit ORDER BY seq DESC LIMIT 60').all()).results,used:(await db.prepare('SELECT count(*) n FROM public_calls WHERE stamp>=?').bind(monthStart()).first()).n,rows:(await db.prepare('SELECT seq,stamp,settings FROM site_versions ORDER BY seq DESC LIMIT 30').all()).results})
 const s=d.settings
 if(d.action!=='save'||!s||!Number.isSafeInteger(s.calls)||s.calls<0||(s.hosted&&!s.calls)||(s.logo&&!/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(s.logo))||Object.keys(s).length!==Object.keys(defaults).length||!Object.entries(defaults).every(([k,v])=>typeof s[k]===typeof v&&(typeof v!=='string'||s[k].length<=({logo:48000,name:20,seal:2,intro:160,notice:300,statement:1200})[k]))||!s.name.trim()||!s.seal.trim())return Response.json({error:'请检查站名、印章和文字长度'},{status:400})
 await db.prepare('INSERT INTO site_versions(stamp,settings) VALUES(?,?)').bind(Date.now(),JSON.stringify(s)).run()
 return Response.json({ok:true})
}
export function siteUI(root,api=async d=>{
 const r=await fetch('/site',{method:'POST',body:JSON.stringify(d)})
 if(r.status===403&&r.headers?.get('X-Soulprint-Login')==='required')throw Error('登录已失效，请重新登录')
 const data=await r.json()
 if(!r.ok)throw Error(data.error)
 if(d.action==='save'&&data?.ok!==true)throw Error('未收到保存确认，请先刷新核对')
 return data
}){
 const add=(p,tag,t='')=>{const x=document.createElement(tag);x.textContent=t;p.append(x);return x}
 const title=add(root,'summary','网站设置 · 品牌、公告与访问')
 const body=add(root,'div'),msg=add(root,'p')
 msg.setAttribute('role','status')
 async function load(){
 const {current,rows,used=0,logs=[]}=await api({action:'list'})
 body.replaceChildren()
 const fields={}
 for(const [k,label] of Object.entries({name:'站名',seal:'文字印章',intro:'首页介绍',notice:'前台公告',statement:'补充声明 · 保留基础隐私提示',own:'允许自带 API',hosted:'开放站主 AI',calls:'站主 AI 每月调用次数（本月已用 '+used+' 次）',self:'开放自助入口',invite:'开放专属问卷',maintenance:'全站维护 · 暂停所有前台'})){
 const row=add(body,'label',label);row.style.display='block'
 const v=current[k],x=fields[k]=add(row,typeof v==='string'&&!['name','seal'].includes(k)?'textarea':'input')
 if(k==='calls'){x.type='number';x.min=0;x.value=v}
 else if(typeof v==='boolean'){x.type='checkbox';x.checked=v;row.prepend(x)}
 else{x.value=v;x.maxLength={name:20,seal:2,intro:160,notice:300,statement:1200}[k]}
 }
 const logo=fields.logo=add(body,'input');logo.type='hidden';logo.value=current.logo
 const preview=add(body,'img');preview.width=52;preview.alt='站点标志'
 function show(){preview.hidden=!logo.value;preview.src=logo.value||'data:,'}
 show()
 const file=add(body,'input');file.type='file';file.accept='image/png,image/jpeg'
 let busy=false,refreshOnly=false
 const failedImports=new Set()
 function lock(active){
  busy=active
  if(!body.contains(save))return
  for(const control of body.querySelectorAll('input,textarea,button'))control.disabled=active||refreshOnly
  save.disabled=active||failedImports.size>0
 }
 function importFile(input,label,read){
  const bar=add(body,'progress'),retry=add(body,'button','重试'+label),discard=add(body,'button','放弃本次导入')
  bar.hidden=retry.hidden=discard.hidden=true;bar.setAttribute('aria-label',label)
  discard.onclick=()=>{
   if(busy||refreshOnly)return
   failedImports.delete(input)
   retry.hidden=discard.hidden=true;input.value=''
   msg.textContent='已放弃本次导入，原有设置保留'
   lock(false)
  }
  input.onchange=retry.onclick=async()=>{
   if(busy||refreshOnly||!input.files[0])return
   lock(true)
   bar.hidden=false;retry.hidden=discard.hidden=true
   try{await read();failedImports.delete(input)}
   catch(e){
    failedImports.add(input)
    retry.hidden=discard.hidden=false
    msg.textContent=e.message+'。请重试或放弃本次导入后再保存'
   }finally{bar.hidden=true;lock(false)}
  }
 }
 importFile(file,'读取标志',async()=>{
 const f=file.files[0];if(!f)return
 try{
 if(f.size>3145728||!['image/png','image/jpeg'].includes(f.type))throw Error()
 const img=await createImageBitmap(f),c=document.createElement('canvas')
 c.width=c.height=88
 const n=Math.min(img.width,img.height)
 c.getContext('2d').drawImage(img,(img.width-n)/2,(img.height-n)/2,n,n,0,0,88,88)
 img.close();logo.value=c.toDataURL('image/png');show()
 msg.textContent='已读取标志，请保存生效'
 }catch{throw Error('请选择 3 MB 内的 PNG 或 JPEG')}
 })
 add(body,'button','改用文字印章').onclick=()=>{logo.value='';show()}
 add(body,'p','图片居中裁成方形。站主 AI 按北京时间计月，测试、分段分析和生成分别计次，失败也占一次。仍受全站模型预算限制。')
 const save=add(body,'button','保存并生效')
 const saveBar=add(body,'progress');saveBar.hidden=true;saveBar.setAttribute('aria-label','保存网站设置')
 save.onclick=async()=>{
  if(busy||failedImports.size)return
  lock(true)
  try{
   if(!refreshOnly){
    const settings=Object.fromEntries(Object.entries(fields).map(([k,x])=>[k,x.type==='checkbox'?x.checked:x.type==='number'?x.valueAsNumber:x.value.trim()]))
    if(!Number.isSafeInteger(settings.calls)||settings.calls<0||(settings.hosted&&!settings.calls)){
     msg.textContent='每月调用次数请填非负整数，开放站主 AI 时至少为 1'
     return
    }
    if(!await paperConfirm('更新网站设置？','保存后对新访问生效，可从历史恢复。',settings.maintenance?'维护中 · 全部前台暂停':('自助 '+(settings.self?'开放':'暂停')+'　问卷 '+(settings.invite?'开放':'暂停')),'保存设置'))return
    saveBar.hidden=false;msg.textContent='正在保存…'
    await api({action:'save',settings})
    refreshOnly=true
   }
   saveBar.hidden=false;msg.textContent='设置已保存，正在刷新…'
   await load()
   msg.textContent='已保存'
  }catch(e){
   msg.textContent=(refreshOnly?'设置已保存，刷新失败。':'')+e.message
   save.textContent=refreshOnly?'重新加载已保存设置':'重试保存'
  }finally{saveBar.hidden=true;lock(false)}
 }
 const backup=add(body,'button','导出已保存的网站设置')
 backup.className='secondary'
 backup.onclick=()=>{
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(current)],{type:'application/json'}))
 a.download='SOULPRINT-site.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
 }
 function fill(s){
 for(const [k,x] of Object.entries(fields))x[x.type==='checkbox'?'checked':'value']=s[k]
 show()
 }
 add(body,'p','导入设置备份 · 核对后保存生效')
 const restore=add(body,'input');restore.type='file';restore.accept='.json'
 importFile(restore,'读取设置',async()=>{
 try{
 const f=restore.files[0];if(f.size>80000)throw Error()
 const s=JSON.parse(await f.text())
 if(!Object.keys(current).every(k=>typeof s[k]===typeof current[k])||(s.logo&&!s.logo.startsWith('data:image/png;base64,iVBORw0KGgo')))throw Error()
 fill(s);msg.textContent='已载入备份，请核对后保存'
 }catch{throw Error('备份格式无效')}
 })
 const log=add(body,'details');add(log,'summary','操作日志 · 最近 '+logs.length+' 条')
 for(const row of logs)add(log,'p',new Date(row.stamp).toLocaleString()+' · '+row.event)
 const history=add(body,'details');add(history,'summary','设置历史 · 最近 '+rows.length+' 版')
 for(const row of rows){
 const s={...current,logo:"",own:true,hosted:false,calls:0,...JSON.parse(row.settings)}
 const b=add(history,'button','#'+row.seq+' · '+new Date(row.stamp).toLocaleString()+' · 载入')
 b.className='secondary'
 b.onclick=()=>{fill(s);msg.textContent='已载入 #'+row.seq+'，核对后保存生效';title.scrollIntoView?.()}
 }
 }
 root.ontoggle=()=>{if(root.open&&!body.children.length)load().catch(e=>msg.textContent=e.message)}
}
