import {readFileSync,writeFileSync} from 'node:fs'
import chapters from './bank.mjs'
import {diskModeCSS} from './theme.mjs'
const read=p=>readFileSync(p,'utf8')
const app=read('public/app.js'),assist=read('public/assist.js')
function part(start,end){
 const i=app.indexOf(start),j=app.indexOf(end,i)
 if(i<0||j<i)throw Error(start)
 return app.slice(i,j)
}
const shared=[part('function esc(','function hhmm('),part('function qValue(','function showQuestionError('),part('function handleChoice(','let accepted=false;')].join('\n').replace('检查答卷 →','提交答卷 →').replace('不必一次写完。<br>答案自动保存在这台设备。','提交后可用原链接修改。')
const meta=chapters.map(({questions,...c})=>c)
const chat=assist.slice(0,assist.indexOf('async function evidence')).replace('选好本人后继续答题。点击生成时，分段分析聊天，再将摘要与答卷融合。对方仅作背景。清空文本可取消分析。','文本与本人标记将随答卷交给邀请人。请先取得授权并脱敏。清空文本可取消本次附加。')
const css=read('public/styles.css')+read('public/index.html').split('<style>')[1].split('</style>')[0]
const html=`<!doctype html><html lang="zh-CN"><meta charset=utf-8><meta name="application-version" content="2.0.2"><meta name=viewport content="width=device-width,initial-scale=1"><title>专属问卷 · 人格拓印机</title><style>${css}
${diskModeCSS}
.invite-card{max-width:550px;margin:10vh auto;background:var(--paper-light);padding:28px;border:2px solid;border-radius:22px;box-shadow:5px 5px}
.invite-card p{margin:20px 0;line-height:1.9}.assist select{max-width:100%}
</style><div id="app" class="app"><section class="invite-card"><p class="kicker">SOULPRINT / 专属邀请</p><h1>人格拓印机</h1><p>请用昵称填写。每次提交的答卷及自愿附加的材料将交给邀请人，用于人格分析。请勿提供敏感信息。</p><p>开始后绑定此浏览器。提交后可用原链接修改，换设备请联系邀请人。未提交的内容刷新后会丢失。</p><button id="begin" class="btn primary">我已了解，开始或继续</button></section></div><p id="msg" role=status></p>
<script>const meta=${JSON.stringify(meta)}
${chat}
${shared}
${read('invite.js')}</script><script>${read('public/ui.js')}</script></html>`
writeFileSync('survey.mjs','export const survey='+JSON.stringify(html))
const items=chapters.flatMap(c=>c.questions.map(q=>({...q,chapter:c.title})))
// Exercise the same progress and retry UI without sending answers or reading image bytes.
const demoOptions=`本机演示，答卷、聊天和截图都不会发送，刷新后清空。</p>
<small>SOULPRINT 2.0.2 · 本机演示</small>
<label class="disk-mode"><input id="offlineDemo" type="checkbox" checked>允许上传截图</label>
<label class="disk-mode"><input id="demoDisconnect" type="checkbox">模拟一次上传中断</label>
<label class="disk-mode"><input id="demoChat" type="checkbox">开启聊天文本</label>
<label class="disk-mode"><input id="demoLostReceipt" type="checkbox">模拟一次交卷丢回执</label>
<p>上传中断时可重试剩余图片，多张时在第二张暂停。交卷没收到确认时，点「重试提交」即可。</p><button id=`
const demo=html
 .replace('<title>',`<meta http-equiv="Content-Security-Policy" content="connect-src 'none'"><title>`)
 .replace('const demoMode=false',`const demoMode=true
 const interruptOnce=document.querySelector('#demoDisconnect')
 const loseReceiptOnce=document.querySelector('#demoLostReceipt')
 const demoSubmissions=new Set()
 document.querySelector('#offlineDemo').onchange=e=>{interruptOnce.disabled=!e.target.checked}
 `)
 .replace('答卷已提交','模拟提交成功 · 未上传')
 .replace('需要修改时，请在此浏览器打开原链接。',"本页已模拟收到 '+demoSubmissions.size+' 份答卷。重试不会重复保存。再次修改后提交会新增一份。")
 .replace(/请用昵称填写。.*?<button id=/s,demoOptions)
 .replace('提交后可用原链接修改。','提交后可点「再次修改」，刷新后清空。')
 .replace('文本与本人标记将随答卷交给邀请人。','演示中的聊天文本和本人标记不会发送。')
 .replace('点击后将本章最后一道可追问的已答题目及答案交给 AI。','本机模拟追问，不会发送答案。')
 .replace('点击上传即交给邀请人，可用于 AI 识别，独立于答卷提交。','本机演示只模拟上传进度，不会发送截图。')
 .replace('点击上传后才会发送。','仅演示进度，不会上传。')
 .replace('只交答卷不会发送待传图片，已经上传的截图会保留','选「只交答卷」将跳过待传图片。本机演示不会发送图片')
 .replace(/ if\(!demoMode\)\{[^]*?finally\{clearTimeout\(timeout\)\}\s*\}/,`
 await new Promise(resolve=>setTimeout(resolve,1100))
 if(interruptOnce.checked&&position===Math.min(2,total)){
 interruptOnce.checked=false
 stopped('模拟中断，第 '+position+' 张未完成')
 return
 }
 `)
 // Keep the real request ID, acknowledgement check, retry and edit paths.
 .replace(/if\(!demoMode\)(?=\{\s*const serialized=)/,'')
 .replace('crypto.randomUUID()', "window.crypto?.randomUUID?.() ?? 'demo-'+(demoSubmissions.size+1)")
 .replace('!demoMode&&data?.ok','data?.ok')
 .replace(/ \/\/ Begin online answer exchange[^]*?\/\/ End online answer exchange/,`
 const data=submitting?{ok:true}:{cap:5,answers:{},photos:document.querySelector("#offlineDemo")?.checked,enabled:document.querySelector("#demoChat")?.checked,items:${JSON.stringify(items)}}
 if(submitting){
 // Only keep request IDs in memory. Simulate acceptance before losing the response.
 demoSubmissions.add(payload.request)
 if(loseReceiptOnce.checked){
 loseReceiptOnce.checked=false
 throw new TypeError('模拟交卷丢回执')
 }
 }
 `)
 .replace(/ else\{\s*const r=await fetch\(location\.pathname,[^]*?throw Error\(f\.error\)\s*\}/,'')
if(/\bfetch\s*\(|XMLHttpRequest|sendBeacon\s*\(|WebSocket|EventSource/.test(demo))throw Error('离线演示仍含网络请求')
if(demo.includes('if(!demoMode')||!demo.includes('模拟中断，第 ')||!demo.includes('payload.request=lastSubmission.id')||!demo.includes('demoSubmissions.add(payload.request)'))throw Error('请检查离线演示的上传与交卷模拟')
writeFileSync('../SOULPRINT-专属问卷演示.html',demo)
