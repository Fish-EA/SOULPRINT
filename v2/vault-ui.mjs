export function vaultUI(card,id,api=async(action,data={})=>{
 const res=await fetch('/vault',{method:'POST',body:JSON.stringify({action,id,...data}),redirect:'error',signal:action==='restore'?AbortSignal.timeout(90000):undefined})
 if(res.status===403&&res.headers?.get('X-Soulprint-Login')==='required')throw Error('登录已失效，请重新登录')
 if(!res.ok&&res.status>=500)throw Error('服务暂不可用，请核对存储状态后重试')
 const out=await res.json()
 if(!res.ok)throw Error(out.error)
 return out
}){
 const add=(p,t,s='')=>{const el=document.createElement(t);el.textContent=s;p.append(el);return el}
 const fold=add(card,'details')
 add(fold,'summary',id?'材料保留与档案备份':'从备份恢复人物')
 const body=add(fold,'div'),msg=add(fold,'p')
 msg.setAttribute('role','status')
 function button(label,fn){
 const b=add(body,'button',label)
 b.onclick=async()=>{b.disabled=true;msg.textContent='';try{await fn()}catch(e){msg.textContent=e.message}finally{b.disabled=false}}
 return b
 }
 if(!id){
 add(body,'p','使用本站备份密钥解密，另建未发放档案。原档案不变，不恢复原图、访问权限或旧链接。')
 const input=add(body,'input');input.type='file';input.accept='.soulprint'
 let request=null
 input.onchange=()=>{request=null;restore.textContent='恢复为新档案';msg.textContent=''}
 const bar=add(body,'progress');bar.hidden=true;bar.setAttribute('aria-label','上传并恢复档案')
 const restore=button('恢复为新档案',async()=>{
 const f=input.files[0]
 if(!f)return msg.textContent='请先选择档案备份'
 if(!await paperConfirm('恢复为独立档案？','不会自动调用模型。请在恢复后检查保留期限和资料。',f.name,'恢复档案'))return
 bar.hidden=false;input.disabled=true;msg.textContent='正在上传并恢复…'
 try{
 request??=crypto.randomUUID()
 const result=await api('restore',{file:await f.text(),request})
 if(!result?.person)throw Error('未收到恢复确认')
 msg.textContent=result.duplicate?'已确认此前恢复成功，未重复创建档案':'恢复完成，已新建独立档案'
 if(document.getElementById('refreshProfiles'))document.dispatchEvent(new Event('soulprint:profiles'))
 }catch(e){
 restore.textContent='重试恢复'
 const reason=['TimeoutError','TypeError','SyntaxError','AbortError'].includes(e.name)?'未收到恢复确认':e.message
 throw Error(reason+'。保留本页并直接重试不会重复建档。')
 }
 finally{bar.hidden=true;input.disabled=false}
 request=null;restore.textContent='恢复为新档案';input.value=''
 })
 return
 }
 async function load(){
 const {policy,rows,digest}=await api('preview')
 body.replaceChildren()
 add(body,'small','按天设置，0 表示保留。到期仅提醒，保存期限不会删除内容。')
 let clean
 const fields={}
 for(const [k,title] of Object.entries({images:'截图原图',text:'聊天及转写文字',evidence:'原话证据',reports:'人格版本及试聊'})){
 const line=add(body,'label',title);line.style.cssText='display:flex;align-items:center;justify-content:space-between'
 const x=fields[k]=add(line,'input');x.type='number';x.min=0;x.max=36500;x.value=policy[k];x.style.width='7em'
 x.oninput=()=>{if(clean)clean.disabled=true;msg.textContent='期限已修改，保存后重新核对清单'}
 }
 button('保存并预览',async()=>{
 if(Object.values(fields).some(x=>!x.value||!x.checkValidity()))throw Error('保留期限请填写 0 到 36500 的整数，0 表示保留')
 await api('policy',{policy:Object.fromEntries(Object.entries(fields).map(([k,x])=>[k,x.valueAsNumber]))})
 await load();msg.textContent='期限已保存，请核对到期清单'
 })
 button('导出加密文字档案',async()=>{
 const {file}=await api('backup')
 const a=document.createElement('a')
 a.download='SOULPRINT-'+id.slice(-6)+'-'+Date.now()+'.soulprint'
 a.href=URL.createObjectURL(new Blob([file],{type:'application/octet-stream'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }).className='secondary'
 add(body,'p','备份含私有备注、答卷、聊天文字、版本与试聊，不含截图原图。请妥善保管文件及独立备份密钥。')
 add(body,'h3','到期清单 · '+rows.length+' 项')
 const list=add(body,'div');list.style.cssText='max-height:36vh;overflow:auto'
 for(const row of rows)add(list,'p',row.label+' · '+String(row.key).slice(-8)+' · '+new Date(row.stamp).toLocaleDateString())
 if(!rows.length)return
 add(body,'small','清理聊天会使联合分析失效。保留的人格正文、试聊和已下载备份仍可能包含原话。')
 clean=button('核对并清理',async()=>{
 const counts=new Map()
 for(const row of rows)counts.set(row.label,(counts.get(row.label)||0)+1)
 if(!await paperConfirm('永久清理 '+rows.length+' 项？','仅处理当前档案清单中的材料。已删除的原图无法从文字备份恢复。',Array.from(counts,([k,v])=>k+' × '+v).join('\n'),'确认清理'))return
 await api('clean',{digest});await load();msg.textContent='已清理，请刷新页面更新其他面板'
 })
 }
 fold.ontoggle=()=>{if(fold.open)load().catch(e=>msg.textContent=e.message)}
}
