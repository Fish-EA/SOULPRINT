function paperUI(){
 // Give the open dialog its own Back step, without rebuilding the underlying form.
 const layers=[]
 let origin=null,serial=0
 const topLayer=()=>layers[layers.length-1]
 function remove(entry){
   const i=layers.indexOf(entry)
   if(i<0)return
   layers.splice(i,1)
   entry.after?.()
 }
 window.showPaperDialog=d=>{
   if(d.open)return
   d.showModal()
   const entry={d,id:++serial}
   layers.push(entry)
   try{history.pushState({...history.state,paperDialog:entry.id},'')}catch{entry.local=true}
   d.addEventListener('close',()=>{
     if(!layers.includes(entry))return
     if(!entry.local&&topLayer()===entry&&history.state?.paperDialog===entry.id)history.back()
     else remove(entry)
   },{once:true})
 }
 window.addEventListener('popstate',event=>{
   const entry=topLayer()
   if(!entry)return
   event.stopImmediatePropagation()
   if(entry.d.open)entry.d.close()
   remove(entry)
 },true)
 window.finishPaperDialog=(d,after)=>{
   const entry=topLayer()
   if(entry?.d===d){entry.after=after;d.close()}
   else{d.close();after()}
 }
 window.paperMessage=(text,confirm=false)=>new Promise(resolve=>{
   const d=document.createElement('dialog')
   d.className='paper-menu'
   d.setAttribute('aria-label',confirm?'操作确认':'提示')
   const p=document.createElement('p')
   p.textContent=text
   d.append(p)
   const button=(label,result)=>{
     const b=document.createElement('button')
     b.className='paper-option'
     b.textContent=label
     b.onclick=()=>d.close(result)
     d.append(b)
   }
   if(confirm)button('取消','cancel')
   button(confirm?'确认清空':'知道了','yes')
   d.onclose=()=>{d.remove();resolve(d.returnValue==='yes')}
   document.body.append(d)
   window.showPaperDialog(d)
 })
 document.addEventListener('touchstart',e=>{
   const t=e.touches[0]
   origin=topLayer()?.d.open&&e.touches.length===1&&t.clientX>=12&&!e.target.closest('input,textarea,select')?[t.clientX,t.clientY,Date.now()]:null
 },{passive:true})
 document.addEventListener('touchcancel',()=>{origin=null})
 document.addEventListener('touchend',e=>{
   const start=origin;origin=null
   if(!start||!topLayer()?.d.open||e.touches.length||Date.now()-start[2]>750)return
   const t=e.changedTouches[0],dx=t.clientX-start[0]
   if(dx>80&&dx>2.5*Math.abs(t.clientY-start[1])){const entry=topLayer();if(entry.local)entry.d.close();else history.back()}
 },{passive:true})
 const style=document.createElement('style')
 style.textContent=`
 *{-webkit-tap-highlight-color:transparent;accent-color:#d94222}
 button,summary,button *,summary *,input[type=file]::file-selector-button{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
 ::selection{background:#ffdac7;color:#241e18}
 :focus-visible{outline:2px solid #cf4323;outline-offset:3px}
 input[type=file]::file-selector-button{border:1px solid #241e18;background:#fff9ee;color:#241e18;border-radius:12px;padding:9px 12px;margin-right:8px}
 .paper-menu{width:min(90vw,420px);max-height:75dvh;overscroll-behavior:contain;overflow:auto;border:2px solid #211b16;border-radius:20px;padding:16px;background:#fbf6ea;color:#211b16;box-shadow:4px 5px #211b16;box-sizing:border-box}
 .paper-menu::backdrop{background:#211b1666}
 .paper-menu header{display:flex;justify-content:space-between;align-items:center;font-weight:bold;margin:0 0 12px}
 .paper-menu header button{margin:0;padding:4px 12px;background:transparent;border:0;font-size:22px;color:inherit}
 button.paper-toggle,.paper-menu button.paper-option{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0;padding:10px 14px;border:1px solid #b9ad98;border-radius:12px;background:#fffdf7;color:#211b16;min-height:48px;font:inherit;overflow-wrap:anywhere;text-align:left}
 button.paper-toggle:after{content:'⌄';color:#b33218}
 .paper-menu button.paper-option{width:100%;margin-top:7px}
 .paper-menu button.paper-option[aria-pressed=true]{background:#ffe4d8;border-color:#211b16}
 .paper-option[aria-pressed=true]:after{content:'✓';color:#b33218}
 html:has(.paper-menu[open]),body:has(.paper-menu[open]){overflow:hidden}
 .assist .material-section{padding-top:14px;margin-top:14px;border-top:1px solid #cfbfaa}
 .assist .material-section h3{font: bold 16px/1.5 var(--sans)}
 .assist input,.assist textarea{box-sizing:border-box;max-width:100%}
 `
 document.head.append(style)
 const menu=document.createElement('dialog')
 menu.className='paper-menu'
 document.body.append(menu)
 const seen=new WeakSet()
 function upgrade(select){
 if(seen.has(select)||select.id==='ai-format'||select.id==='ai-preset')return
 seen.add(select)
 const trigger=document.createElement('button')
 trigger.type='button';trigger.className='paper-toggle';trigger.setAttribute('aria-haspopup','dialog')
 select.hidden=true;select.after(trigger)
 const update=()=>{trigger.textContent=select.selectedOptions[0]?.text||'请选择';trigger.disabled=select.disabled}
 update()
 select.addEventListener('change',update)
 new MutationObserver(update).observe(select,{childList:true,attributes:true,attributeFilter:['disabled']})
 trigger.onclick=e=>{
 e.preventDefault()
 menu.innerHTML='<header><span></span><button type="button" aria-label="关闭">×</button></header>'
 menu.querySelector('span').textContent=select.getAttribute('aria-label')||'请选择'
 menu.querySelector('button').onclick=()=>menu.close()
 for(const o of select.options){
 const b=document.createElement('button')
 b.type='button';b.textContent=o.text;b.className='paper-option';b.disabled=o.disabled
 b.setAttribute('aria-pressed',String(o.selected))
 b.onclick=()=>{select.value=o.value;select.dispatchEvent(new Event('change',{bubbles:true}));menu.close()}
 menu.append(b)
 }
 window.showPaperDialog(menu);menu.scrollTop=0
 }
 }
 const scan=node=>{
 if(node.nodeType!==1)return
 if(node.matches('select'))upgrade(node)
 node.querySelectorAll('select').forEach(upgrade)
 }
 scan(document.body)
 new MutationObserver(changes=>changes.forEach(c=>c.addedNodes.forEach(scan))).observe(document.body,{subtree:true,childList:true})
}
if(typeof document!=='undefined')paperUI()
if(typeof module!=='undefined')module.exports=paperUI
