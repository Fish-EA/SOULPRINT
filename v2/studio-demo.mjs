import chapters from './bank.mjs'
import {studioUI} from './studio-ui.mjs'
import {theme,ui} from './theme.mjs'
import {writeFileSync} from 'node:fs'
function demo(render,titles){
 const items=[{id:'name',chapter:'底片',label:'如何称呼你？'},{id:'extra_1',chapter:'情境',label:'朋友向你倾诉时，你通常先做什么？'}]
 let cap=5
 const library=[{id:'lib_demo',chapter:'情境',label:'临时改变计划时，你会怎么和朋友商量？'}],turns=[],rows=[{seq:1,kind:'模拟生成'}]
 render(document.querySelector('section'),'demo',async(a,d)=>{
 if(a==='list')return {rows:rows.slice()}
 if(a==='open')return {titles,items,cap,library}
 if(a==='history')return turns.filter(t=>t.skill===d.seq&&t.edition===d.edition)
 if(a==='talk')turns.push({seq:turns.length+1,skill:d.seq,edition:d.edition,message:d.message,reply:'等一下，先别急。你想我陪你聊聊，还是一起想办法？'})
 if(a==='feedback'){turns[d.key-1].feedback=d.feedback;rows.unshift({seq:rows.length+1,kind:'模拟反馈修正'})}
 if(a==='limit')cap=d.cap
 if(a==='select')items.forEach(x=>x.draft=!d.selected.includes(x.id))
 if(a==='add'||a==='collect'){
 const label=d.label?.trim(),collect=a==='collect',target=collect?library:items
 if(!label||label.length>180)throw Error('请填写 1 到 180 字的题目')
 if(target.some(x=>x.label===label))throw Error(collect?'题库或候选池已有同名题':'题单已有同名题')
 target.push({id:(collect?'lib_':'extra_')+target.length,label,chapter:d.chapter})
 }
 if(a==='recycle'||a==='restore')library.find(x=>x.id===d.key).stamp=a==='recycle'?Date.now():null
 if(a==='import')items.push({...library.find(x=>x.id===d.key)})
 })
}
writeFileSync('../SOULPRINT-测试室与题库演示.html','<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>测试室与题库</title>'+theme+'<small>SOULPRINT / 2.0.2 · 本机演示</small><h1>测试室与题库</h1><p>离线模拟 · 回复固定，确认反馈后重新展开测试室查看新版。刷新清空。</p><section></section><script>('+demo+')('+studioUI+','+JSON.stringify(chapters.map(x=>x.title))+')</script>'+ui)
