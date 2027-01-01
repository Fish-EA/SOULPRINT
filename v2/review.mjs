export function review(card,id,demo=false){
 const add=(p,t,s='')=>{const node=document.createElement(t);node.textContent=s;p.append(node);return node}
 const box=add(card,'details')
 add(box,'summary','聊天材料 · 校对与出题')
 const file=add(box,'input');file.type='file';file.accept='image/png,image/jpeg'
 const mode=add(box,'label','从文件选择（相册找不到时勾选）')
 const disk=add(mode,'input');disk.type='checkbox'
 mode.className='disk-mode';mode.prepend(disk)
 disk.onchange=()=>{file.accept=disk.checked?'':'image/png,image/jpeg'}
 box.insertBefore(mode,file)
 const list=document.createElement('div')
 const button=(p,s,task)=>{
 const b=add(p,'button',s)
 b.onclick=async()=>{
 b.disabled=true
 try{await task()}catch(err){(window.paperMessage||window.alert)(err.message)}
 finally{b.disabled=false}
 }
 return b
 }
 async function api(action,data={},image,signal,request){
 const headers=image?{'X-Person':id}:{}
 if(request)headers['X-Upload-Id']=request
 const response=await fetch('/materials',{method:'POST',signal,headers,body:image||JSON.stringify({id,action,...data}),redirect:'error'})
 if(response.status===403&&response.headers?.get('X-Soulprint-Login')==='required')throw Error('登录已失效，请重新登录')
 if(response.ok&&action==='image')return response.blob()
 const value=await response.json()
 if(!response.ok)throw Error(value.error)
 return value
 }
 function uploadControl(parent,label,controls,validate,send,clear){
 let request=null
 const trigger=button(parent,label,async()=>{
 validate()
 request??=crypto.randomUUID()
 controls.forEach(el=>el.disabled=true)
 bar.hidden=false;bar.removeAttribute('value')
 status.textContent='正在上传…'
 const controller=new AbortController()
 const timer=setTimeout(()=>controller.abort(),60000)
 try{
 const result=await send(controller.signal,request)
 if(!result?.ok)throw Error('未收到保存确认')
 status.textContent=demo?'模拟上传完成':result.duplicate?'已确认保存，无需重复上传':'上传完成，待核对'
 }catch(err){
 bar.hidden=true
 trigger.textContent='重试上传'
 status.textContent=(err instanceof TypeError||err.name==='AbortError'||err instanceof SyntaxError?'上传结果未知。可直接重试，无需重新选择。':err.message+'。请重试。')
 return
 }finally{
 clearTimeout(timer)
 controls.forEach(el=>el.disabled=false)
 }
 clear()
 request=null
 bar.value=1
 trigger.textContent=label
 try{await load()}catch{status.textContent+='。列表刷新失败，请点击刷新列表。'}
 })
 const bar=add(parent,'progress')
 bar.hidden=true
 bar.style.cssText='width:100%;height:12px;accent-color:var(--accent,#e95b22)'
 bar.setAttribute('aria-label',label+'进度')
 const status=add(parent,'div')
 status.setAttribute('role','status')
 const changed=()=>{request=null;bar.hidden=true;trigger.textContent=label;status.textContent=''}
 controls[0].addEventListener('change',changed)
 controls.find(el=>el.tagName==='TEXTAREA')?.addEventListener('input',changed)
 return trigger
 }
 uploadControl(box,'管理员上传',[file,disk],()=>{
 if(!file.files[0]?.size||!['image/png','image/jpeg'].includes(file.files[0].type)||file.files[0].size>3145728)throw Error('请选非空 PNG 或 JPEG 图片，每张不超过 3 MB')
 },(signal,request)=>api('upload',{},file.files[0],signal,request),()=>{file.value=''})
 button(box,'刷新列表',()=>load())
 if(!demo){
 const importBox=add(box,'details')
 add(importBox,'summary','补充聊天文字或 TXT')
 const txt=add(importBox,'textarea');txt.rows=6;txt.placeholder='昵称：消息，每行一条';txt.maxLength=60000
 const input=add(importBox,'input');input.type='file';input.accept='.txt'
 const readBar=add(importBox,'progress')
 readBar.setAttribute('aria-label','读取聊天文本')
 const retryRead=button(importBox,'重试读取 TXT',()=>readText())
 readBar.hidden=retryRead.hidden=true
 async function readText(){
 const f=input.files[0];if(!f)return
 input.disabled=txt.disabled=submitText.disabled=true
 readBar.hidden=false;retryRead.hidden=true
 try{
 if(f.size>240000)throw Error()
 const value=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())
 if(!value.trim()||value.length>60000||value.includes('\0'))throw Error()
 txt.value=value
 }catch{
 retryRead.hidden=false
 ;(window.paperMessage||window.alert)('读取失败，请选择 6 万字以内的 UTF-8 文本。原有文字已保留。')
 }finally{readBar.hidden=true;input.disabled=txt.disabled=false;submitText.disabled=!retryRead.hidden}
 }
 input.onchange=readText
 txt.oninput=()=>{retryRead.hidden=true;submitText.disabled=false;input.value=''}
 const submitText=uploadControl(importBox,'添加并等待核对',[input,txt],()=>{
 if(!txt.value.trim()||txt.value.length>60000)throw Error('请提供 6 万字以内聊天文本')
 },(signal,request)=>api('text',{body:txt.value},null,signal,request),()=>{txt.value='';input.value=''})
 }
 box.append(list)
 const joint=add(box,'section')
 add(joint,'h3','联合分析')
 add(joint,'p','使用已保存的截图文字、管理员文本和最近一次答卷中的聊天。未确认本人身份的材料会跳过。修改材料后请重新分析。')
 const report=add(joint,'div')
 function show(data){
 report.replaceChildren()
 if(!data?.sections)return
 add(report,'small','历史快照 · '+new Date(data.stamp).toLocaleString())
 add(report,'p',data.summary)
 add(report,'small',data.sections.length+' 段 · 跳过 '+data.excluded+' 份未确认材料 · 跨材料去重 '+data.duplicates+' 条')
 const trace=add(report,'details')
 add(trace,'summary','查看原话证据与来源')
 data.sources.forEach((s,i)=>add(trace,'p',(i+1)+' · '+({text:'管理员文本',revision:'最新答卷',admin:'管理员截图',guest:'填写者截图'}[s.source])+' · '+(s.target||'未确认')+' · '+s.id.slice(-6)))
 add(trace,'small','编号依次表示材料、原始行和分段')
 data.sections.forEach((group,i)=>{
 if(!group.length)add(trace,'p','第 '+(i+1)+' 段无可核验原话')
 group.forEach(x=>{const a=add(trace,'article');add(a,'small',x.ref);add(a,'p','「'+x.quote+'」');add(a,'div',x.note)})
 })
 }
 const amount=add(joint,'input');amount.type='number';amount.min=1;amount.max=8;amount.placeholder='题数 1–8，留空自动推荐'
 function questionCount(input){
 if(!input.checkValidity())throw Error('题数请填写 1 到 8 的整数，或留空自动推荐')
 return Number(input.value)
 }
 const progress=add(joint,'p');progress.setAttribute('role','status')
 button(joint,'根据已保存分析推荐题数',async()=>{
 amount.value=(await api('recommend')).count
 progress.textContent='建议 '+amount.value+' 题，可调整后再生成候选题'
 })
 let running=false
 for(const [action,name] of [['analyse','仅分析'],['joint','分析并生成候选题']])button(joint,name,async()=>{
 if(running)return
 const count=action==='joint'?questionCount(amount):0
 running=true;progress.textContent='正在分段分析，请保持页面打开…'
 try{
 await api(action,{count})
 show(await api('report'))
 await refresh()
 progress.textContent=action==='joint'?'已更新分析和候选池':'报告已保存'
 }finally{running=false;if(progress.textContent.endsWith('…'))progress.textContent='未完成，请检查材料或模型配置'}
 })

 const pool=add(box,'div')
 const edits=new Map()
 const transcripts=new Map()
 async function refresh(){
 const {rows,locked}=await api('pool')
 pool.replaceChildren()
 for(const draft of [true,false]){
 const subset=rows.filter(x=>!!x.draft===draft)
 add(pool,'h3',(draft?'候选池':'已加入本问卷')+' · '+subset.length)
 const queue=add(pool,'div');queue.className='queue'
 if(!subset.length)add(queue,'small',draft?'生成后的题目会出现在这里。':'从候选池选择要加入的题目。')
 for(const row of subset){
 const group=add(queue,'article')
 if(draft&&!locked){
 const edit=add(group,'textarea');edit.value=edits.get(row.id)?.label??row.label;edit.maxLength=180;edit.setAttribute('aria-label','候选题目')
 const actions=add(group,'div');actions.className='actions'
 const chapter=add(actions,'select');chapter.setAttribute('aria-label','选择问卷章节')
 for(const c of ['情境','底片','声音','内核','关系','生活','落款'])chapter.add(new Option(c,c))
 chapter.value=edits.get(row.id)?.chapter??row.chapter
 const save=()=>({key:row.id,chapter:chapter.value,label:edit.value})
 edit.oninput=chapter.onchange=()=>edits.set(row.id,save())
 button(group,'保存候选题',async()=>{await api('edit',save());edits.delete(row.id);await refresh()})
 button(actions,'加入问卷',async()=>{await api('adopt',save());edits.delete(row.id);await refresh()})
 }else{
 add(group,'small',row.chapter);add(group,'div',row.label)
 if(!locked)button(group,'移回候选池',async()=>{await api('return',{key:row.id});await refresh()})
 }
 }
 }
 if(locked)add(pool,'p','已有填写记录，题单已锁定。')
 }

 box.ontoggle=()=>{if(box.open&&!list.childNodes.length)load().catch(e=>(window.paperMessage||window.alert)(e.message))}
 async function load(){
 await refresh()
 show(await api('report'))
 const rows=await api('list')
 for(const key of transcripts.keys())if(!rows.some(row=>row.id===key))transcripts.delete(key)
 list.replaceChildren()
 if(!rows.length)add(list,'p','尚无材料，可在发放链接前添加。')
 for(const row of rows){
 const key=row.id,part=add(list,'details')
 const title=add(part,'summary',row.id.slice(-6)+' · '+(row.source==='text'?'文本 · ':'')+(row.source!=='guest'?'管理员':'填写者')+'上传 · '+(row.target?'已确认 '+row.target:'待核对'))
 if(row.source!=='text'){
 const img=add(part,'img')
 img.style.cssText='display:block;max-width:100%;max-height:55vh;object-fit:contain'
 part.ontoggle=async()=>{
 if(part.open&&!img.src){
 try{img.onload=()=>URL.revokeObjectURL(img.src);img.src=URL.createObjectURL(await api('image',{key}))}
 catch{img.alt='原图暂时无法读取'}
 }
 }
 }
 const draft=transcripts.get(key)
 const text=add(part,'textarea');text.value=draft?.body??row.body;text.rows=9;text.maxLength=row.source==='text'?60000:16000;text.placeholder='每行一条，例如 小夏：刚到家'
 text.style.cssText='width:100%;box-sizing:border-box;display:block;font:inherit'
 if(row.source!=='text')button(part,'识别截图',async()=>{
 if(text.value&&!await paperConfirm('重新识别？','将重新识别并替换编辑框内容，继续吗？'))return
 const before=text.value
 const result=await api('ocr',{key})
 if(!text.isConnected||text.value!==before)return
 text.value=result.text
 remember()
 title.textContent='识别完成，请核对'
 })
 const target=add(part,'input');target.placeholder='本人昵称或左方、右方';target.value=draft?.target??row.target
 function remember(){
 transcripts.set(key,{body:text.value,target:target.value})
 title.textContent=key.slice(-6)+' · 已修改，待确认文字与本人'
 }
 text.oninput=target.oninput=remember
 if(draft)remember()
 const fields=()=>({key,body:text.value,target:target.value.trim()})
 button(part,'确认文字与本人',async()=>{
 const data=fields()
 await api('confirm',data)
 const current=transcripts.get(key)
 if(current&&(current.body!==data.body||current.target.trim()!==data.target))return
 transcripts.delete(key)
 title.textContent=row.id.slice(-6)+' · 已确认 '+data.target
 })
 add(part,'p','出题只使用本份材料中已确认的本人原话。首次填写后题单锁定。')
 const count=add(part,'input');count.type='number';count.min=1;count.max=8;count.placeholder='留空自动推荐，或填 1–8'
 const output=document.createElement('div')
 button(part,'分析并生成候选题',async()=>{
 const data=await api('questions',{...fields(),count:questionCount(count)})
 output.replaceChildren()
 add(output,'p',data.analysis)
 await refresh()
 pool.scrollIntoView?.({block:'start'})
 })
 part.append(output)
 }
 }
}
