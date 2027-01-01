import {aiUI} from './ai-ui.mjs'
import {prompts} from './ai.mjs'
import {theme,ui} from './theme.mjs'
import {writeFileSync} from 'node:fs'
function simulate(prompts){
 const providers=[{id:'1',name:'语气分析',format:'openai',model:'demo-text',baseUrl:'https://demo.example/v1',priceIn:2,priceOut:8},{id:'2',name:'读图',format:'gemini',model:'demo-vision',baseUrl:'https://demo.example',priceIn:3,priceOut:12}]
 const versions=[{routes:{default:'1',ocr:'2'},prompts,limit:10}]
 const history=[]
 window.fetch=async(_,opt)=>{
 const {action,id,settings,seq,key,...v}=JSON.parse(opt.body)
 if(action==='provider'){
 let url
 try{url=new URL(v.baseUrl)}catch{}
 if(!v.name||!v.model||url?.protocol!=='https:'||url.username||url.password||url.search||url.hash)return Response.json({error:'请填写名称、模型及 HTTPS 地址'},{status:400})
 if([v.priceIn,v.priceOut].some(n=>n!=null&&(!Number.isFinite(n)||n<0)))return Response.json({error:'单价不能为负数'},{status:400})
 if(id)Object.assign(providers.find(x=>x.id===id),v)
 else providers.push({...v,id:String(providers.length+1)})
 }
 if(['save','restore','reset'].includes(action)){
 if(action==='save'&&Object.values(settings.prompts).some(x=>!x.trim()||x.length>6000))return Response.json({error:'提示词需要 1 至 6000 字'},{status:400})
 versions.push(action==='save'?settings:action==='restore'?versions[seq]:{...versions.at(-1),prompts})
 history.unshift({seq:versions.length-1,stamp:Date.now()})
 }
 return Response.json({providers,current:versions.at(-1),history,day:{calls:6,inp:6000,outp:2000,cost:.028,missing:0},month:{calls:90,inp:1500000,outp:700000,cost:8.6,missing:0},breakdown:[{note:"小林",task:"analysis",model:"demo-text",calls:90,cost:8.6,missing:0}],logs:[{task:'analysis',note:'小林',model:'demo-text',cost:.012,inp:2000,outp:1000,stamp:Date.now()}]})
 }
}
writeFileSync('../SOULPRINT-AI管理演示.html',`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>AI 管理中心</title>${theme}<small>SOULPRINT / 2.0.2 · 本机演示</small><h1>AI 管理中心</h1><p>使用示例费用和模型，测试连接为模拟，不会发起模型请求或计费。请勿填写真实信息，刷新后重置。</p><div id="center"></div><script>(${simulate.toString()})(${JSON.stringify(prompts)});(${aiUI.toString()})(document.querySelector('#center'),true)</script>${ui}`)
