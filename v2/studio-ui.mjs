export function studioUI(card,id,api=async(action,data={},path='/studio')=>{
 const r=await fetch(path,{method:'POST',body:JSON.stringify({id,action,...data})})
 if(r.status===403&&r.headers?.get('X-Soulprint-Login')==='required')throw Error('登录已失效，请重新登录')
 const x=await r.json()
 if(!r.ok)throw Error(x.error)
 return x
}){
 function el(parent,tag,value,fn){
 const n=document.createElement(tag);n.textContent=value||'';parent.append(n)
 if(fn)n.onclick=async()=>{n.disabled=true;try{await fn()}catch(e){(window.paperMessage||window.alert)(e.message)}finally{n.disabled=false}}
 return n
 }
 function panel(parent,title,load){
 const fold=el(parent,'details');el(fold,'summary',title)
 const body=el(fold,'div')
 if(load)fold.ontoggle=()=>{if(fold.open)load(body).catch(e=>(window.paperMessage||window.alert)(e.message))}
 return body
 }
 function choose(parent,list){
 const select=el(parent,'select')
 for(const v of list)select.add(new Option(v,v))
 return select
 }
 let opening=0
 panel(card,'人格测试室 · 对话与反馈',async body=>{
 const opened=++opening
 body.replaceChildren()
 const {rows}=await api('list',{},'/skills')
 if(opened!==opening)return
 if(!rows.length)return el(body,'p','请先生成人格')
 const version=choose(body,rows.map(x=>'#'+x.seq+' · '+x.kind))
 const edition=choose(body,['标准版','详细版','精简版'])
 const chat=el(body,'div')
 let pending=0
 async function refresh(){
 const request=++pending
 const context={seq:rows[version.selectedIndex].seq,edition:edition.value}
 const active=()=>request===pending&&opening===opened
 chat.replaceChildren()
 el(chat,'p','正在读取试聊记录…')
 let turns
 try{turns=await api('history',context)}catch(e){
 if(!active())return
 chat.replaceChildren()
 el(chat,'button','重试读取试聊记录',refresh)
 throw e
 }
 if(!active())return
 chat.replaceChildren()
 for(const t of turns){
 const bubble=el(chat,'article')
 el(bubble,'small','我 · '+t.message)
 el(bubble,'pre',t.reply)
 if(t.feedback)el(bubble,'small','已采用 · '+t.feedback)
 else{
 const f=panel(bubble,'反馈与修正'),input=el(f,'textarea')
 input.placeholder='哪里不像？写下希望保留的表达或行为规则';input.maxLength=1000
 el(f,'button','确认追加补充并生成新版',async()=>{
 if(!input.value.trim()||!await paperConfirm('采用这条反馈？','反馈将追加到融合补充，使用最新答卷生成新版。历史版本会保留。',input.value,'采用并生成'))return
 if(!active())return
 await api('feedback',{...context,key:t.seq,feedback:input.value});if(active())await refresh()
 })
 }
 }
 const input=el(chat,'textarea');input.maxLength=2000;input.placeholder='输入试聊场景，例如：今天又搞砸了，怎么办？'
 el(chat,'button','发送试聊',async()=>{
 if(!active()||!input.value.trim())return
 input.disabled=true
 try{await api('talk',{...context,message:input.value});if(active())await refresh()}
 finally{input.disabled=false}
 })
 }
 version.onchange=edition.onchange=()=>refresh().catch(e=>(window.paperMessage||window.alert)(e.message))
 await refresh()
 })
 panel(card,'题单管理 · 公共题库与追问',async function load(body){
 const {items,locked,cap,titles,library}=await api('open')
 body.replaceChildren()
 el(body,'h3','动态追问')
 el(body,'p','每条链接累计生成上限，填 0 关闭。答题人可在章末主动选择。')
 const limit=el(body,'input');limit.type='number';limit.min=0;limit.value=cap
 el(body,'button','保存上限',async()=>{
 if(!Number.isSafeInteger(limit.valueAsNumber)||!limit.checkValidity())throw Error('追问上限请填写非负整数，0 表示关闭')
 await api('limit',{cap:limit.valueAsNumber});el(body,'small','已保存')
 })
 const list=panel(body,(locked?'已锁定 · 查看':'逐题勾选与预览')+' · 已选 '+items.filter(x=>!x.draft).length+' 题')
 const checks=[]
 for(const title of titles){
 const group=items.filter(x=>x.chapter===title)
 if(!group.length)continue
 const area=panel(list,title)
 for(const x of group){
 const row=el(area,'label');row.style.display='block'
 const c=el(row,'input');c.type='checkbox';c.checked=!x.draft;c.disabled=locked||x.id==='name'
 row.append(x.label);checks.push([c,x.id])
 if(x.options||x.left)el(row,'small',' · '+(x.options||[x.left,x.right]).join(' / '))
 }
 }
 async function change(action,d){
 await api(action,d);await load(body)
 const target={recycle:'候选池',restore:'公共题库',collect:'公共题库'}[action]
 if(target){
 const summary=[...body.querySelectorAll('summary')].find(x=>x.textContent.startsWith(target))
 if(summary){summary.parentNode.open=true;summary.scrollIntoView?.({block:'nearest'})}
 }
 el(body,'small','已保存')
 }
 if(!locked){
 el(list,'button','保存题单',()=>change('select',{selected:checks.filter(([c])=>c.checked).map(x=>x[1])}))
 const extra=panel(body,'手动加入专属开放题'),title=choose(extra,titles),input=el(extra,'textarea')
 input.maxLength=180
 el(extra,'button','加入题单',()=>change('add',{chapter:title.value,label:input.value}))
 }
 const active=library.filter(x=>!x.stamp)
 const pool=panel(body,'公共题库 · '+active.length+' 题')
 const trash=panel(body,'候选池 · '+(library.length-active.length)+' 题')
 el(trash,'small','恢复后可再次选用。已加入的题单和历史答卷始终保留。')
 for(const x of library){
 const area=el(x.stamp?trash:pool,'article')
 el(area,'p',x.chapter+' · '+x.label)
 if(x.stamp){
 el(area,'button','恢复到题库',()=>change('restore',{key:x.id}))
 continue
 }
 el(area,'button','移回候选池',async()=>{
 if(await paperConfirm('将这道题移回候选池？','其他题单将无法再选用。已加入的题目和历史答卷不受影响，可随时恢复。',x.label,'移回候选池'))await change('recycle',{key:x.id})
 }).className='secondary'
 if(!locked&&!items.some(y=>y.label===x.label))el(area,'button','加入此题单',()=>change('import',{key:x.id}))
 }
 const collect=panel(body,'收录专属题')
 el(collect,'small','请先改写为通用题，移除姓名、原话及可识别经历。仅收录题干和章节。')
 for(const x of items.filter(x=>x.id.startsWith('extra_'))){
 const area=el(collect,'article'),title=choose(area,titles),input=el(area,'textarea',x.label)
 title.value=x.chapter;input.maxLength=180
 el(area,'button','预览并收录',async()=>{
 if(await paperConfirm('收录到公共题库？','请确认已移除姓名、聊天原话和可识别经历。其他题单将可选用此题。',title.value+' · '+input.value,'确认收录'))return change('collect',{key:x.id,label:input.value,chapter:title.value})
 })
 }
 })
}
