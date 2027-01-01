const demoMode=false
const root=document.querySelector('#app'),msg=document.querySelector('#msg')
let photos=false
const pics=document.createElement('details')
pics.className='assist'
pics.innerHTML='<summary>＋ 选填 · 上传聊天截图</summary><p>请先征得对话参与者同意，遮盖姓名、头像和敏感信息。PNG 或 JPEG，每张最多 3 MB。点击上传即交给邀请人，可用于 AI 识别，独立于答卷提交。</p><input type="file" accept="image/png,image/jpeg" multiple><button type="button" class="btn ghost">上传所选截图</button><p role="status"></p>'
const imageInput=pics.querySelector('input'),sendImages=pics.querySelector('button'),report=pics.querySelector('[role=status]')
const diskMode=document.createElement('label')
diskMode.className='disk-mode'
diskMode.innerHTML='<input type="checkbox">从文件选择（相册找不到时勾选）'
diskMode.firstElementChild.onchange=e=>{imageInput.accept=e.target.checked?'':'image/png,image/jpeg'}
imageInput.before(diskMode)
function transferBar(label){
 const bar=document.createElement('progress')
 bar.style.cssText='width:100%;height:12px;accent-color:var(--accent,#e95b22)'
 bar.setAttribute('aria-label',label)
 return bar
}
const imageBar=transferBar('截图上传进度')
imageBar.hidden=true
report.before(imageBar)
const backToSubmit=document.createElement('button')
backToSubmit.type='button'
backToSubmit.className='btn ghost small'
backToSubmit.id='back-to-submit'
backToSubmit.textContent='回到交卷处'
backToSubmit.hidden=true
backToSubmit.onclick=()=>{
 const target=root.querySelector('.nav-next')
 target?.focus({preventScroll:true})
 target?.scrollIntoView?.({block:'center',behavior:'instant'})
}
report.after(backToSubmit)
let remainingImages=[],uploadedCount=0,skippedCount=0,duplicateCount=0,pickedCount=0
const imageButtonLabel=sendImages.textContent
function uploadSummary(){
 const result=[]
 if(demoMode)result.push('模拟上传，未发送 · '+uploadedCount+' 张')
 else if(duplicateCount===uploadedCount&&duplicateCount)result.push('已确认 '+duplicateCount+' 张截图已保存，无需重复上传')
 else if(duplicateCount)result.push('新上传 '+(uploadedCount-duplicateCount)+' 张，另有 '+duplicateCount+' 张已保存，未重复上传')
 else if(uploadedCount)result.push('已上传 '+uploadedCount+' 张')
 if(skippedCount)result.push('跳过 '+skippedCount+' 张格式或大小不符的图片')
 return result.join('。')
}
function stopped(reason,canRetry=true){
 const summary=uploadSummary()
 report.textContent=(summary?summary+'。':'')+reason+(canRetry?'。可直接重试，无需重新选图。重新选择会替换待传列表。':'。')
}
imageInput.onchange=()=>{
 if(!imageInput.files.length)return
 remainingImages=[]
 pickedCount=imageInput.files.length
 imageBar.hidden=true
 sendImages.textContent=imageButtonLabel
 report.textContent='已选择 '+imageInput.files.length+' 张，点击上传后才会发送。'
}
sendImages.onclick=async()=>{
 if(sendImages.disabled)return
 if(!remainingImages.length){
 remainingImages=Array.from(imageInput.files)
 uploadedCount=skippedCount=duplicateCount=0
 }
 if(!remainingImages.length)return report.textContent='请先选择截图'
 pickedCount=0
 sendImages.disabled=imageInput.disabled=diskMode.firstElementChild.disabled=true
 const total=remainingImages.length+uploadedCount+skippedCount
 imageBar.max=total
 imageBar.hidden=false
 try{
 while(remainingImages.length){
 const f=remainingImages[0],position=total-remainingImages.length+1
 if(!['image/jpeg','image/png'].includes(f.type)||!f.size||f.size>3145728){
 skippedCount++
 remainingImages.shift()
 continue
 }
 if(position===1)imageBar.removeAttribute('value')
 else imageBar.value=position-1
 sendImages.textContent='上传中…'
 report.textContent='正在上传 '+position+' / '+total
 if(!demoMode){
 const controller=new AbortController()
 const timeout=setTimeout(()=>controller.abort(),60000)
 try{
 const response=await fetch(location.pathname,{method:'POST',headers:{'X-Shot':'1'},body:f,signal:controller.signal,redirect:'error'})
 if(response.status===503){
 stopped('服务暂不可用，请稍后再试',false)
 return
 }
 const data=await response.json()
 if(!response.ok&&response.status<500&&data?.error){
 if(data.code==='INVALID_IMAGE'){
 skippedCount++
 remainingImages.shift()
 continue
 }
 stopped('第 '+position+' 张未完成，'+data.error,response.status!==403&&data.code!=='PHOTO_LIMIT')
 return
 }
 if(!response.ok||data?.ok!==true)throw Error()
 if(data.duplicate===true)duplicateCount++
 }catch{
 stopped('第 '+position+' 张上传结果未知')
 return
 }finally{clearTimeout(timeout)}
 }
 uploadedCount++
 remainingImages.shift()
 }
 report.textContent=uploadSummary()+(skippedCount?'。请检查格式和大小后重新选择。':'')
 }finally{
 imageBar.value=total-remainingImages.length
 imageBar.hidden=!uploadedCount
 sendImages.textContent=remainingImages.length?'重试剩余 '+remainingImages.length+' 张':imageButtonLabel
 if(!remainingImages.length)imageInput.value=''
 sendImages.disabled=imageInput.disabled=diskMode.firstElementChild.disabled=false
 }
}
const state={chapterIndex:0,screen:'survey',answers:{},mode:'invite'}
let items=[],groups=[],enabled=false
const $$=(s,p=document)=>p.querySelectorAll(s)
const E={
 getQuestions:()=>items,getChapters:()=>groups,getQuestion:id=>items.find(q=>q.id===id),
 hasAnswer:(q,x)=>typeof x==='number'||!!(typeof x==='string'?x.trim():x?.length),
 countAnswered:()=>items.filter(q=>E.hasAnswer(q,state.answers[q.id])).length,
 MODES:{invite:{label:'专属问卷'}}
}
const footer=()=>'',updateSaveStatus=()=>{},toast=message=>(window.paperMessage||window.alert)(message)
function topbar(){
 return '<header class="topbar"><div class="brand"><span class="brand-seal">拓</span><span class="brand-word">人格拓印机<small>SOULPRINT</small></span></div><span class="kicker">专属问卷</span></header>'
}
function setAnswerAndRefresh(q,v){
 if(v==null||v===''||v.length===0)delete state.answers[q.id]
 else state.answers[q.id]=v
 if(follow.some(f=>f.parent===q.id)){follow=follow.filter(f=>f.parent!==q.id);root.querySelector("#follow-area")?.remove();followBox()}
 updateProgressUI()
}
const combined=document.createElement('details')
combined.className='assist'
combined.innerHTML='<summary>＋ 选填 · 加入聊天记录</summary>'
function confirmPending(count){
 return new Promise(resolve=>{
 const dialog=document.createElement('dialog')
 dialog.className='paper-menu'
 dialog.setAttribute('aria-label','截图尚未确认')
 const note=document.createElement('p')
 note.textContent='还有 '+count+' 张截图未确认上传。只交答卷不会发送待传图片，已经上传的截图会保留。'
 dialog.append(note)
 let chosen=false
 for(const [title,value] of [['返回检查截图','review'],['只交答卷','submit']]){
 const button=document.createElement('button')
 button.className='paper-option'
 button.textContent=title
 button.onclick=()=>{
 chosen=true
 // Allow the dialog's Back step to restore the scroll position first.
 window.finishPaperDialog(dialog,()=>setTimeout(()=>resolve(value),0))
 }
 dialog.append(button)
 }
 dialog.onclose=()=>{dialog.remove();if(!chosen)resolve('cancel')}
 document.body.append(dialog)
 window.showPaperDialog(dialog)
 })
}
function draw(){
 backToSubmit.hidden=true
 root.innerHTML=surveyHtml()
 followBox()
 if(photos&&enabled){
 if(!combined.querySelector('section')){
 for(const [node,title] of [[pics,'上传聊天截图'],[helper,'粘贴文字或选择 TXT']]){
 const section=document.createElement('section')
 section.className='material-section'
 const h=document.createElement('h3');h.textContent=title
 section.append(h)
 for(const el of Array.from(node.children))if(el.tagName!=='SUMMARY')section.append(el)
 combined.append(section)
 }
 }
 root.querySelector('.survey-layout').before(combined)
 }else if(photos)root.querySelector('.survey-layout').before(pics)
 if(enabled&&!photos)root.querySelector('.survey-layout').before(helper)
 updateProgressUI()
 const active=root.querySelector('.rail-item.current')
 active.parentNode.scrollLeft=Math.max(0,active.offsetLeft-active.parentNode.offsetLeft-35)
 msg.textContent=''
 window.scrollTo({top:0,left:0,behavior:'instant'})
}
let lastSubmission=null
async function request(action,button){
 if(button.disabled||root.inert)return
 const payload={action}
 if(action==='submit'){
 if(sendImages.disabled)return toast('请等截图上传完成')
 if(!state.answers.name?.trim()){state.chapterIndex=0;draw();root.querySelector('#input-name').focus();return toast('请填写昵称')}
 payload.answers=state.answers
 // The server ignores unanswered follow-ups. A late question must not turn
 // a retry of the same answers into a second submission.
 payload.follow=follow.filter(f=>f.answer?.trim())
 if(enabled&&chatImportIssue()){
 const section=photos?combined:helper
 section.open=true;section.scrollIntoView?.({block:'center'})
 return toast(chatImportIssue())
 }
 if(enabled&&chat.value.trim()){
 if(!who.value||parseChat(chat.value).includes(null)){combined.open=helper.open=true;chat.focus();return toast('请核对消息格式并选择本人')}
 payload.chat={target:who.value,text:chat.value}
 }
 const count=remainingImages.length||pickedCount
 if(photos&&count){
 button.disabled=true
 let choice
 try{choice=await confirmPending(count)}finally{button.disabled=false}
 if(choice==='review'){
 const section=enabled?combined:pics
 section.open=true
 backToSubmit.hidden=false
 imageInput.focus({preventScroll:true})
 imageInput.scrollIntoView?.({block:'center',behavior:'instant'})
 }
 if(choice!=='submit')return
 }
 if(!demoMode){
 const serialized=JSON.stringify(payload)
 if(lastSubmission?.serialized!==serialized)lastSubmission={serialized,id:crypto.randomUUID()}
 payload.request=lastSubmission.id
 }
 }
 const submitting=action==='submit'
 msg.textContent=''
 const bar=transferBar('答卷及材料上传进度')
 if(submitting){button.parentElement.before(bar);button.textContent='正在提交…'}
 root.inert=true;button.disabled=true
 const controller=new AbortController()
 const timeout=setTimeout(()=>controller.abort(),60000)
 try{
 // Begin online answer exchange
 if(action==='start')payload.checkDevice=true
 async function exchange(){
 const res=await fetch(location.pathname,{method:'POST',body:JSON.stringify(payload),signal:controller.signal,redirect:'error',credentials:'same-origin',cache:'no-store'})
 if(res.status===503)throw Error('前台服务已暂停，请稍后重试')
 const data=await res.json()
 if(!res.ok)throw Error(data.error||'请求未完成，请稍后重试')
 return data
 }
 let data=await exchange()
 if(action==='start'&&data?.checkDevice===true){
 data=await exchange()
 if(data?.checkDevice===true)throw Error('浏览器未保留设备信息，本次没有绑定链接。请允许本站使用 Cookie，或在系统浏览器中打开原链接。')
 }
 // End online answer exchange
 if(action==='start'){
 cap=data.cap||0;follow=data.follow||[]
 photos=data.photos===true;items=data.items;state.answers=data.answers;enabled=data.enabled===true
 groups=meta.map(c=>({...c,questions:items.filter(q=>q.chapter===c.title)})).filter(c=>c.questions.length)
  .map((c,i)=>({...c,no:String(i+1).padStart(2,'0')}))
 if(enabled&&data.chat){chat.value=data.chat.text;chat.oninput();who.value=data.chat.target}
 draw()
 }else{
 if(!demoMode&&data?.ok!==true)throw Error('未收到答卷保存确认，请重试')
 lastSubmission=null
 remainingImages=[];pickedCount=0;imageInput.value=''
 sendImages.textContent=imageButtonLabel;imageBar.hidden=true;report.textContent=''
 root.innerHTML='<section class="invite-card"><h2>答卷已提交</h2><p>需要修改时，请在此浏览器打开原链接。</p><button class="btn primary" id="again">再次修改</button></section>'
 window.scrollTo({top:0,left:0,behavior:'instant'})
 }
 }catch(e){
 if(submitting)button.textContent='重试提交'
 const unknown=['AbortError','SyntaxError','TypeError'].includes(e.name)
 const reason=unknown?(submitting?'未收到提交确认。请保留本页并重试，同一次提交不会重复保存。':'暂时无法连接，请检查网络后重试。'):e.message
 msg.textContent=reason;toast(reason)
 }
 finally{clearTimeout(timeout);bar.remove();root.inert=false;button.disabled=false}
}
root.oninput=e=>{
 const q=E.getQuestion(e.target.dataset.qid)
 if(q?.type==='textarea')setAnswerAndRefresh(q,e.target.value)
}
root.onclick=e=>{
 const b=e.target.closest('button')
 if(!b)return
 if(b.id==='begin')return request('start',b)
 if(b.id==='again'){state.chapterIndex=0;return draw()}
 const a=b.dataset.action
 if(a?.startsWith('choose-'))return handleChoice(b)
 if(a==='goto-chapter')state.chapterIndex=Number(b.dataset.index)
 else if(a==='prev')state.chapterIndex--
 else if(a==='next'){
 if(state.chapterIndex===groups.length-1)return request('submit',b)
 state.chapterIndex++
 }else return
 draw()
}

let cap=0,follow=[]
function followBox(){
 if(!cap)return
 const box=document.createElement('section')
 box.id='follow-area';box.className='assist'
 root.querySelector('.nav-next').parentElement.before(box)
 const group=groups[state.chapterIndex]
 const render=()=>{
 box.replaceChildren()
 const itemsHere=follow.filter(f=>group.questions.some(q=>q.id===f.parent))
 for(const f of itemsHere){
 const label=document.createElement('p'),t=document.createElement('textarea')
 label.textContent='选答 · '+f.label;t.value=f.answer||'';t.maxLength=500
 t.oninput=()=>f.answer=t.value;box.append(label,t)
 }
 const b=document.createElement('button'),hint=document.createElement('p')
 b.className='btn ghost';b.textContent='＋ 本章可选追问'
 hint.textContent='本链接最多 '+cap+' 题。点击后将本章最后一道可追问的已答题目及答案交给 AI。可直接跳过。'
 box.append(hint,b)
 b.onclick=async()=>{
 const q=[...group.questions].reverse().find(x=>x.id!=='name'&&E.hasAnswer(x,state.answers[x.id])&&!follow.some(f=>f.parent===x.id))
 if(!q)return toast('暂无可追问的答案，请继续答题')
 const value=state.answers[q.id],snapshot=JSON.stringify(value)
 b.disabled=true;b.textContent='正在生成…'
 try{
 let f
 if(demoMode)f={id:q.id,label:'如果换成和熟悉的朋友相处，你会怎么做？'}
 else{
 const r=await fetch(location.pathname,{method:'POST',body:JSON.stringify({action:'follow',key:q.id,value})})
 f=await r.json();if(!r.ok)throw Error(f.error)
 }
 if(snapshot===JSON.stringify(state.answers[q.id])&&box.isConnected){
 follow.push({...f,parent:q.id});render()
 }
 }catch(err){toast(err.message)}
 finally{b.disabled=false;b.textContent='＋ 本章可选追问'}
 }
 b.disabled=follow.length>=cap
 }
 render()
}
