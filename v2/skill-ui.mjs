export function skillUI(card,id,api=async data=>{
 const r=await fetch('/skills',{method:'POST',body:JSON.stringify({...data,id})})
 if(r.status===403&&r.headers?.get('X-Soulprint-Login')==='required')throw Error('登录已失效，请重新登录')
 if(!r.ok)throw Error('读取或保存失败，请检查内容并重试')
 return r.json()
}){
 function add(parent,tag,text,fn){
 const el=document.createElement(tag)
 el.textContent=text||''
 if(fn)el.onclick=async()=>{el.disabled=true;try{await fn()}catch(err){(window.paperMessage||window.alert)(err.message)}finally{el.disabled=false}}
 parent.append(el)
 return el
 }
 const box=add(card,'details')
 add(box,'summary','人格融合 · Skill 与历史版本')
 const body=add(box,'div')
 let draftNote,loading=0
 const drafts=new Map()
 box.ontoggle=()=>{if(box.open&&!body.children.length)load().catch(e=>(window.paperMessage||window.alert)(e.message))}
 async function load(){
 const currentLoad=++loading
 const info=await api({action:'list'})
 if(currentLoad!==loading)return
 body.replaceChildren()
 add(body,'p',info.latest?'最新答卷 #'+info.latest+' · '+(info.state||'等待首次生成'):'等待提交答卷')
 if(info.unconfirmed)add(body,'p','另有 '+info.unconfirmed+' 份档案材料待核对')
 add(body,'button','刷新进度',load)
 const busy=['等待生成','生成中'].includes(info.state)
 if(busy)add(body,'p','系统每分钟检查队列。生成中断后会自动接续，稍后请刷新进度。')
 if(info.latest&&!busy)add(body,'button','生成 / 重试',async()=>{await api({action:'retry'});await load()})
 add(body,'p','融合补充 · 会发给模型。可在这里裁定冲突，私有备注不会参与。')
 const note=add(body,'textarea');note.value=draftNote??info.note??'';note.maxLength=5000;note.style.width='100%'
 note.oninput=()=>{draftNote=note.value}
 add(body,'button','保存补充并自动融合',async()=>{
 const value=note.value
 await api({action:'save',note:value})
 if(draftNote===value)draftNote=undefined
 await load()
 })
 add(body,'h3','历史版本 · '+info.rows.length)
 const viewer=add(body,'div')
 let request=0,firstLabel
 for(const row of info.rows){
 const label='#'+row.seq+' '+row.kind+' · 答卷 #'+row.revision+' · '+new Date(row.stamp).toLocaleString()
 firstLabel??=label
 const btn=add(body,'button',label,()=>show(row.seq,label))
 btn.style.display='block'
 }
 async function show(seq,label){
 const current=++request
 const p=await api({action:'view',seq})
 if(current!==request)return
 viewer.replaceChildren()
 add(viewer,'h3',label)
 add(viewer,'p',(p.evidence?'已使用核准证据':'聊天证据不足')+' · 待核对 '+p.pending+' 份')
 add(viewer,'p','重大冲突 · '+p.result.重大冲突)
 if(info.rows.length>1){
 const pick=add(viewer,'select')
 pick.setAttribute('aria-label','选择对照版本')
 for(const row of info.rows.filter(r=>r.seq!==seq))
 add(pick,'option','#'+row.seq+' · '+row.kind+' · 答卷 #'+row.revision).value=row.seq
 const diff=add(viewer,'div')
 pick.onchange=()=>diff.replaceChildren()
 const compare=add(viewer,'button','对比已保存版本',async()=>{
 const other=Number(pick.value)
 const prior=await api({action:'view',seq:other})
 if(other!==Number(pick.value))return
 diff.replaceChildren()
 add(diff,'h4','对照 #'+other+' → 当前 #'+seq)
 for(const key of ['融合补充',...Object.keys(p.result)]){
 const value=x=>key==='融合补充'?x.note||'':x.result[key]
 const a=value(prior),b=value(p)
 if(a===b){add(diff,'p',key+' · 相同');continue}
 const fold=add(diff,'details')
 add(fold,'summary',key+' · 有变化')
 fold.open=['融合补充','标准版','重大冲突'].includes(key)
 for(const [n,v] of [[other,a],[seq,b]]){
 add(fold,'strong','#'+n)
 const t=add(fold,'pre',v||'（空）')
 t.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere'
 }
 }
 })
 viewer.insertBefore(compare,diff)
 }
 const inputs={}
 function download(parent,name,value){
 add(parent,'button','下载 '+name,()=>{
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([value()],{type:'text/plain;charset=utf-8'}))
 a.download='SOULPRINT-'+seq+'-'+name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
 })
 }
 for(const [k,v] of Object.entries(p.result)){
 if(k==='重大冲突')continue
 const fold=add(viewer,'details');add(fold,'summary',k+' · '+v.length+' 字')
 fold.open=k==='详细版'
 if(['详细版','标准版','精简版','轻量版'].includes(k)){
 const t=inputs[k]=add(fold,'textarea');t.value=drafts.get(seq)?.[k]??v;t.rows=12;t.style.width='100%'
 t.oninput=()=>drafts.set(seq,{...drafts.get(seq),[k]:t.value})
 download(fold,k+'-SKILL.md',()=>t.value)
 }else{add(fold,'pre',v);download(fold,k+'.md',()=>v)}
 }
 const evidence=add(viewer,'details');add(evidence,'summary','证据库与本版补充')
 add(evidence,'pre',JSON.stringify({补充:p.note,证据:p.evidence},null,2))
 download(viewer,'完整存档.json',()=>JSON.stringify(p,null,2))
 add(viewer,'button','保存编辑为新版',async()=>{
 const draft=drafts.get(seq)
 await api({action:'edit',seq,result:Object.fromEntries(Object.entries(inputs).map(([k,t])=>[k,t.value]))})
 if(drafts.get(seq)===draft)drafts.delete(seq)
 await load()
 })
 add(viewer,'button','恢复此版为新版',async()=>{await api({action:'restore',seq});await load()})
 }
 if(info.rows.length)await show(info.rows[0].seq,firstLabel)
 }
}
