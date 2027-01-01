export function aiUI(root,offline=false){
 const names={default:'全局默认',ocr:'截图识别',analysis:'聊天分析',questions:'专属出题',follow:'动态追问',public:'站主自助 AI',trial:'测试室',fusion:'人格融合',test:'连接测试'}
 const el=(p,t,s)=>{const n=document.createElement(t);if(s!=null)n.textContent=s;p.append(n);return n}
 const msg=el(root,'p');msg.setAttribute('role','status')
 const content=el(root,'div')
 const field=(p,title,value,type='text')=>{
 const l=el(p,'div');el(l,'div',title)
 const a=el(l,type==='area'?'textarea':'input')
 if(type==='area')a.rows=4
 else a.type=type
 a.style.width='100%';a.value=value??''
 if(type==='number'){a.step='any';a.min='0'}
 return a
 }
 const select=(p,title,options,value)=>{
 const l=el(p,'div');el(l,'div',title)
 const s=el(l,'select');s.setAttribute('aria-label',title)
 for(const [key,text] of options)s.add(new Option(text,key))
 s.value=value||''
 return s
 }
 async function api(data){
 const r=await fetch('/ai',{method:'POST',body:JSON.stringify(data)})
 if(r.status===403&&r.headers?.get('X-Soulprint-Login')==='required')throw Error('登录已失效，请重新登录')
 const v=await r.json()
 if(!r.ok)throw Error(v.error)
 return v
 }
 const click=(p,title,fn)=>{
 const b=el(p,'button',title)
 b.onclick=async()=>{
 b.disabled=true;msg.textContent='处理中…'
 try{
 const result=await fn()
 if(result!==false)await load()
 msg.textContent=result===false?'连接成功 · 仅验证文字响应':'已保存'
 }catch(err){msg.textContent=err.message}
 finally{b.disabled=false;msg.scrollIntoView?.({block:'nearest'})}
 }
 }
 const money=n=>n==null?'未知':'¥'+n.toFixed(6)
 async function load(){
 const {providers,current,month,day,logs,history,breakdown}=await api({action:'load'})
 content.replaceChildren()
 const usage=el(content,'section')
 el(usage,'h3','用量与预算 · 北京时间')
 for(const [t,v] of [['今天',day],['本月',month]]){
 el(usage,'strong',t+' · '+v.calls+' 次 · '+money(v.cost))
 el(usage,'p','输入 '+v.inp+' / 输出 '+v.outp+' Token · 未计价 '+v.missing+' 次')
 }
 if(current.limit){
 const bar=el(usage,'progress');bar.max=current.limit;bar.value=month.cost;bar.style.width='100%'
 el(usage,'p',(month.cost>=current.limit?'预算已达，暂停新请求':month.cost>=current.limit*.8?'预算已使用八成以上':'本月预算')+' · ¥'+current.limit)
 }
 const groups=el(usage,'details');el(groups,'summary','本月按人物、模型和任务汇总')
 if(!breakdown.length)el(groups,'p','本月暂无调用')
 for(const g of breakdown)el(groups,'p',[g.note||'系统',g.model,names[g.task],g.calls+' 次',money(g.cost),g.missing?'未计价 '+g.missing+' 次':''].filter(Boolean).join(' · '))
 const recent=el(usage,'details');el(recent,'summary','最近调用（最多 40 条）')
 for(const log of logs)el(recent,'p',new Date(log.stamp).toLocaleString()+' · '+(log.note||'系统')+' · '+names[log.task]+' · '+log.model+' · '+(log.inp??'?')+' / '+(log.outp??'?')+' · '+money(log.cost))
 el(content,'h3','模型接口')
 el(content,'p','每条配置对应一个模型。请核对服务商地址。连接测试会发起一次文字请求，可能计费。')
 for(const row of [...providers,{}]){
 const box=el(content,'details');el(box,'summary',row.id?row.name+' · '+row.model:'＋ 新增模型接口')
 const name=field(box,'接口名称',row.name)
 const format=select(box,'协议',[['openai','OpenAI 兼容'],['anthropic','Anthropic'],['gemini','Gemini']],row.format||'openai')
 const base=field(box,'HTTPS 接口地址',row.baseUrl,'url')
 const model=field(box,'模型名称',row.model)
 const key=field(box,row.id?'新密钥（留空保留原密钥）':'API 密钥','','password')
 key.autocomplete='new-password'
 if(offline){key.disabled=true;key.placeholder='演示不接收真实密钥'}
 const priceIn=field(box,'输入单价（元 / 百万 Token）',row.priceIn,'number')
 const priceOut=field(box,'输出单价（元 / 百万 Token）',row.priceOut,'number')
 click(box,'保存接口',()=>api({action:'provider',id:row.id,name:name.value.trim(),format:format.value,model:model.value.trim(),baseUrl:base.value.trim(),key:key.value,priceIn:priceIn.value===''?null:+priceIn.value,priceOut:priceOut.value===''?null:+priceOut.value}))
 if(row.id)click(box,'测试已保存接口',async()=>{await api({action:'test',id:row.id});return false})
 }
 const config=el(content,'section')
 el(config,'h3','任务分配与提示词')
 el(config,'p','截图识别请选支持图片的模型。任务留空沿用默认设置。提示词可以调整分析要求，系统保留输出格式约束。')
 const routes={},prompts={}
 for(const task of ['default','ocr','analysis','questions','fusion','follow','trial','public']){
 routes[task]=select(config,names[task],[['',task==='default'?'使用部署配置':'跟随全局默认'],...providers.map(x=>[x.id,x.name+' · '+x.model])],current.routes[task])
 if(task!=='default')prompts[task]=field(config,names[task]+'提示词',current.prompts[task],'area')
 }
 const limit=field(config,'每月预估预算（元，0 为不限制）',current.limit,'number')
 el(config,'small','累计已知费用达到预算后暂停下一次请求。并发、未知费用和计价差异可能造成超支。')
 const values=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,v.value]))
 click(config,'保存任务设置与预算',()=>{
 if(!Number.isFinite(limit.valueAsNumber)||limit.valueAsNumber<0)throw Error('请填写月预算，输入 0 表示不限制')
 return api({action:'save',settings:{routes:values(routes),prompts:values(prompts),limit:limit.valueAsNumber}})
 })
 click(config,'恢复默认提示词',()=>api({action:'reset'}))
 const versions=el(config,'details');el(versions,'summary','任务设置历史 · 含预算与提示词')
 for(const h of history)click(versions,'恢复 #'+h.seq+' · '+new Date(h.stamp).toLocaleString(),()=>api({action:'restore',seq:h.seq}))
 }
 load().catch(err=>msg.textContent=err.message)
}
