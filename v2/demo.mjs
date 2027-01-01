import {ui,theme} from './theme.mjs'
import {writeFileSync} from 'node:fs'
import {review} from './review.mjs'
function demo(){
 const row={source:'admin',id:'example',body:'',target:''}
 const raw='小林：到家了没？\n小安：刚到，累坏了\n小林：先歇着\n小林：饭我给你点了'
 const canvas=document.createElement('canvas');canvas.width=570;canvas.height=390
 const ctx=canvas.getContext('2d')
 ctx.fillStyle='#ebe7dd';ctx.fillRect(0,0,570,390)
 ctx.font='24px sans-serif'
 raw.split('\n').forEach((line,i)=>{
 const x=i===1?20:206
 ctx.fillStyle=i===1?'#fff':'#ffcfac';ctx.fillRect(x,20+90*i,340,65)
 ctx.fillStyle='#24201d';ctx.fillText(line,x+15,62+90*i)
 })
 const questions=['朋友很累时，你更习惯说几句安慰的话，还是直接帮忙？','关心别人时，你通常怎样确认对方需要什么？']
 const rows=[];let report=null
 window.fetch=async(url,opts)=>{
 if(opts.headers['X-Person'])return Response.json({error:'离线演示仅使用内置示例图'},{status:400})
 const {action,key,label,chapter,body,target,count}=JSON.parse(opts.body)
 if(action==='recommend')return report?Response.json({count:2}):Response.json({error:'请先完成联合分析'},{status:400})
 if(action==='report')return Response.json(report)
 if(action==='analyse'||action==='joint'){
 if(row.target!=='小林'||row.body!==raw)return Response.json({error:'演示请确认小林并保留原始示例文字'},{status:400})
 report={stamp:Date.now(),summary:'示例 · 两份材料中，小林都倾向于先询问近况或提供具体帮助。',sources:[{...row},{id:'demo02',source:'text',target:'小林'}],excluded:0,duplicates:0,sections:[[{ref:'1.1.1',quote:'到家了没？',note:'用短问句确认近况。'}],[{ref:'2.1.1',quote:'我来接你',note:'直接提供行动上的帮助。'}]]}
 if(action==='analyse')return Response.json(report)
 }
 if(action==='pool')return Response.json({rows})
 if(action==='list')return Response.json([row])
 if(action==='image')return new Response(await new Promise(resolve=>canvas.toBlob(resolve)))
 if(action==='ocr')return Response.json({text:raw})
 if(action==='confirm'){
 const lines=body.split(/\r?\n/).filter(x=>x.trim()).map(x=>x.match(/^([^:：]{1,40})[:：](.+)$/))
 if(!target||target==='未知'||!lines.every(x=>x?.[1].trim()&&x[2].trim())||!lines.some(x=>x[1].trim()===target))return Response.json({error:'每行按 昵称：消息 填写，并指定有发言的本人'},{status:400})
 Object.assign(row,{target,body})
 }
 if(action==='questions'||action==='joint'){
 if(action!=='joint'&&(row.target!=='小林'||target!==row.target||body!==row.body))return Response.json({error:'演示请先确认小林为本人，并保存编辑内容'},{status:400})
 for(const label of questions.slice(0,count||2))if(!rows.some(q=>q.original===label))rows.push({label,original:label,id:String(rows.length),draft:true,chapter:'情境'})
 return Response.json({analysis:'示例分析 · 小林用短句询问近况，主动提供帮助。是否总这样表达关心，还需要进一步了解。',questions:questions.slice(0,count||2)})
 }
 const q=rows.find(x=>x.id===key)
 if(action==='return')q.draft=true
 if(action==='edit'||action==='adopt'){
 if(!label.trim()||label.length>180||rows.some(r=>r!==q&&r.label===label.trim()))return Response.json({error:'请检查题目内容和重复项'},{status:400})
 Object.assign(q,{chapter,label:label.trim(),draft:action==='edit'})
 }
 return Response.json({ok:true})
 }
 const main=document.querySelector('main')
 review(main,'demo',true)
 const box=main.querySelector('details')
 box.querySelector('label').remove()
 box.querySelector('input[type=file]').hidden=true
 box.querySelector('button').hidden=true
 box.open=true
}
writeFileSync('../SOULPRINT-后台校对演示.html',`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>聊天校对 · 离线演示</title>${theme}<small>SOULPRINT / 2.0.2 · 本机演示</small><h1>小林的专属题单</h1><p>展开示例图 → 识别截图 → 输入“小林”并确认 → 生成并采用候选题。</p><p>联合分析附带一条已核对的模拟文本「小林：我来接你」。示例图片和模型输出均为预设，最多演示两道候选题，无网络请求，刷新即重置。</p><main></main><script>const review=${review.toString()};(${demo.toString()})()</script>${ui}`)
