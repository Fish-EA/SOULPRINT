// Exercise the generated HTML files directly, with no network or account data.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM,VirtualConsole} from 'jsdom'
import chapters from './bank.mjs'
function sample(t,name){
 const html=readFileSync(new URL('../SOULPRINT-'+name+'演示.html',import.meta.url),'utf8')
 const errors=[],messages=[]
 const dom=new JSDOM(html,{url:'file:///demo.html',runScripts:'dangerously',virtualConsole:new VirtualConsole().on('jsdomError',e=>errors.push(e.message)),beforeParse(w){
  w.fetch=async()=>{errors.push('unexpected fetch');throw Error()}
  w.Response=Response
  w.HTMLElement.prototype.scrollIntoView=()=>{}
  w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},fillText(){}})
 }})
 const w=dom.window,d=w.document
 t.after(()=>{w.close();assert.deepEqual(errors,[])})
 w.paperMessage=s=>messages.push(s)
 w.paperConfirm=async()=>true
 assert.match(d.body.textContent,/本机演示/)
 assert.doesNotMatch(d.body.textContent,/ALPHA [0-9]/)
 assert.equal(d.querySelector('script[src]'),null)
 const all=(css,root=d)=>Array.from(root.querySelectorAll(css))
 const one=(css,root=d)=>root.querySelector(css)
 const label=(selector,text)=>all(selector).find(n=>n.textContent.startsWith(text))
 const expand=text=>{const box=label('summary',text).parentNode;box.open=true;return box}
 const click=async(text,root=d)=>{
  const button=all('button',root).find(n=>n.textContent===text)
  assert.ok(button&&!button.disabled,text)
  await button.onclick()
 }
 const input=(node,value)=>{node.value=value;node.dispatchEvent(new w.Event('input',{bubbles:true}))}
 const wait=fn=>t.waitFor(()=>assert.ok(fn()),{interval:10,timeout:3000})
 return {all,one,label,expand,click,input,wait,messages}
}
test('offline site settings reject invalid values, then retain the corrected brand and history',async t=>{
 const {one,label,click,input,wait}=sample(t,'网站设置')
 await wait(()=>one('input'))
 const name=label('label','站名').querySelector('input')
 input(name,'   ')
 await click('保存并生效')
 assert.match(one('[role=status]').textContent,/站名/)
 input(name,'模拟站名')
 const hosted=label('label','开放站主 AI').querySelector('input')
 hosted.checked=true
 await click('重试保存')
 assert.match(one('[role=status]').textContent,/每月调用次数/)
 input(one('input[type=number]'),'5')
 await click('重试保存')
 assert.equal(one('[role=status]').textContent,'已保存')
 assert.equal(one('input').value,'模拟站名')
 assert.ok(label('summary','设置历史 · 最近 1 版'))
})
test('offline question edits use the seven real chapter names and reject blank or duplicate questions',async t=>{
 const {one,all,label,click,input,wait,expand,messages}=sample(t,'测试室与题库')
 expand('题单管理')
 await wait(()=>label('summary','手动加入'))
 let panel=expand('手动加入')
 assert.deepEqual(all('select option',panel).map(n=>n.value),chapters.map(c=>c.title))
 input(one('textarea',panel),'  ')
 await click('加入题单',panel)
 assert.match(messages.pop(),/请填写/)
 assert.match(label('summary','逐题勾选').textContent,/已选 2 题/)
 input(one('textarea',panel),'  临时下雨会怎么办？  ')
 await click('加入题单',panel)
 panel=expand('手动加入')
 input(one('textarea',panel),'临时下雨会怎么办？')
 await click('加入题单',panel)
 assert.match(messages.pop(),/同名题/)
 assert.match(label('summary','逐题勾选').textContent,/已选 3 题/)
})
test('offline review requires a completed analysis for recommendations and a real speaker message',async t=>{
 const {one,label,click,input,wait,messages}=sample(t,'后台校对')
 await wait(()=>label('button','识别截图'))
 await click('根据已保存分析推荐题数')
 assert.match(messages.pop(),/请先完成联合分析/)
 const target=one('input[placeholder*=本人昵称]')
 input(target,'小林')
 input(one('textarea'),'小林：   ')
 await click('确认文字与本人')
 assert.match(messages.pop(),/指定有发言的本人/)
 await click('识别截图')
 await click('确认文字与本人')
 await click('仅分析')
 await click('根据已保存分析推荐题数')
 assert.equal(one('input[placeholder*=题数]').value,'2')
 assert.ok(one('article').textContent.includes('到家了没'))
})
test('offline AI demos reject invalid prompts and prices without using keys or paid services',async t=>{
 const {one,all,click,input,wait}=sample(t,'AI管理')
 await wait(()=>one('input[type=password]'))
 assert.ok(all('input[type=password]').every(n=>n.disabled))
 input(one('input[type=number]'),'-2')
 await click('保存接口')
 assert.match(one('[role=status]').textContent,/单价/)
 input(one('textarea'),' ')
 await click('保存任务设置与预算')
 assert.match(one('[role=status]').textContent,/提示词/)
})
test('offline Skill cannot be blank and an accepted edit creates a named version',async t=>{
 const {one,expand,wait,input,click,label,messages}=sample(t,'人格融合')
 expand('人格融合')
 await wait(()=>label('button','保存编辑为新版'))
 const edition=one('details details textarea')
 input(edition,'  ')
 await click('保存编辑为新版')
 assert.match(messages.pop(),/每个版本/)
 input(edition,'仅用于演示的详细版本')
 await click('保存编辑为新版')
 assert.ok(label('h3','历史版本 · 2'))
 assert.match(label('h3','#2').textContent,/编辑自 #1/)
})
test('offline cleanup affects only the sample list and offline login uses a fixed demo account',async t=>{
 const {one,expand,wait,click,label}=sample(t,'档案管理')
 expand('材料保留与档案')
 await wait(()=>label('button','核对并清理'))
 await click('核对并清理')
 assert.equal(one('h3').textContent,'到期清单 · 0 项')
 const login=sample(t,'邮箱登录')
 assert.equal(login.one('#owner-email').readOnly,true)
 assert.equal(login.one('#owner-email').value,'demo@example.test')
 assert.match(login.one('main').textContent,/不发邮件/)
})
