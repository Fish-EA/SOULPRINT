import {loginLayout,loginClient} from './login.mjs'
import {writeFileSync} from 'node:fs'
function demo(start){
 let code='',until=0,signedIn=false
 const request=async(action,data)=>{
  if(action==='prepare')return {ok:true,text:'已准备'}
  if(action==='send'){
   code=String(Math.floor(10000000+90000000*Math.random()))
   until=Date.now()+300000
   return {ok:true,text:'已受理'}
  }
  if(action==='verify')signedIn=Date.now()<until&&data.code===code
  return {ok:signedIn,text:signedIn?'已登录':'验证码错误或已过期'}
 }
 const done=()=>{document.querySelector('main').innerHTML='<small>SOULPRINT / 2.0.2 · 本机演示</small><h1>验证成功</h1><p>本页仅模拟验证，不会进入真实后台。</p><button onclick="location.reload()">退出演示</button>'}
 start(request,done,()=>'模拟验证码 · '+code)
}
const output=loginLayout.replace('<title>',`<meta http-equiv="Content-Security-Policy" content="connect-src 'none'"><title>`)
 .replace(/<p id="safety">.*?<\/p>/,'<p id="safety">模拟验证码 5 分钟内有效。刷新即重置演示，不会进入真实后台。</p>')
 .replace(/<p id="instructions">.*?<\/p>/,'<p><b>2.0.2 · 本机演示 · 不发邮件</b><br>示例邮箱已填好，点击发送后可在下方查看模拟验证码。</p>')
 .replace('type=email','type=email readonly data-fixed value="demo@example.test"')
 +'<script>('+demo.toString()+')('+loginClient.toString()+')<\/script></html>'
if(/fetch\s*\(|XMLHttpRequest/.test(output))throw Error('演示页不能联网')
writeFileSync('../SOULPRINT-邮箱登录演示.html',output)
