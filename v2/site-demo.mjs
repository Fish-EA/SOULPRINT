import {siteUI,defaults} from './site.mjs'
import {theme,ui} from './theme.mjs'
import {writeFileSync} from 'node:fs'
function simulate(render,defaults){
 let current=defaults
 const rows=[],logs=[]
 render(document.querySelector('details'),async d=>{
 if(d.action==='save'){
 const s=d.settings
 if(!Number.isSafeInteger(s.calls)||s.calls<0||(s.hosted&&!s.calls))throw Error('每月调用次数请填非负整数。开放站主 AI 时至少填 1 次。')
 if(s.logo&&!/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(s.logo))throw Error('请检查图片印章')
 if(!s.name.trim()||!s.seal.trim()||Object.entries({logo:48000,name:20,seal:2,intro:160,notice:300,statement:1200}).some(([k,n])=>s[k].length>n))throw Error('请检查站名、印章和文字长度')
 current=s
 logs.unshift({stamp:Date.now(),event:'模拟更新网站设置'})
 rows.unshift({seq:rows.length+1,stamp:Date.now(),settings:JSON.stringify(current)})
 }
 return {current,rows:rows.slice(0,30),logs:logs.slice(0,60)}
 })
}
writeFileSync('../SOULPRINT-网站设置演示.html',`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>网站设置</title>${theme}<small>SOULPRINT / 2.0.2 · 本机演示</small><h1>网站设置</h1><p>离线演示 · 保存仅在当前页面生效，刷新清空。</p><section><details open></details></section><script>(${simulate})(${siteUI},${JSON.stringify(defaults)})</script>${ui}`)
