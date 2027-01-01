import {vaultUI} from './vault-ui.mjs'
import {theme,ui} from './theme.mjs'
import {writeFileSync} from 'node:fs'
function demo(render){
 let policy={images:30,text:90,evidence:0,reports:0}
 let samples=[['images','截图原图',48],['text','答卷附带聊天',112],['evidence','版本证据库',81],['reports','人格版本及 2 条试聊',81]]
 async function api(action,d){
 if(action==='policy')policy=d.policy
 const due=samples.filter(([k,,age])=>policy[k]&&age>=policy[k])
 if(action==='clean')samples=samples.filter(x=>!due.includes(x))
 if(action==='backup')throw Error('离线演示不导出档案，正式版需配置备份密钥')
 return {policy,rows:due.map(([,label,age],i)=>({label,key:i+1,stamp:Date.now()-age*86400000}))}
 }
 render(document.querySelector('section'),'demo',api)
}
writeFileSync('../SOULPRINT-档案管理演示.html',`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>材料与档案</title>${theme}<small>SOULPRINT / 2.0.2 · 本机演示</small><h1>材料保留与清理</h1><p>离线模拟 · 仅操作示例清单，刷新重置。正式版各项默认长期保留。</p><section><strong>小林 · 示例档案</strong></section><script>(${demo})(${vaultUI})</script>${ui}`)
