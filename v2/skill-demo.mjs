import {skillUI} from './skill-ui.mjs'
import {theme,ui} from './theme.mjs'
import {writeFileSync} from 'node:fs'
function demo(render){
 let note='',rows=[]
 function create(kind,result){
 rows.unshift({kind,seq:rows.length+1,revision:1,stamp:Date.now(),result,note,pending:1,evidence:{sections:[[{ref:'1.2.1',quote:'等我捋一下',note:'需要时间组织想法'}]]}})
 }
 function generate(){
 create('模拟生成',{详细版:'## 交流方式\n先回应情绪，再拆解问题。熟人间使用短句，遇到复杂问题允许暂停。\n## 边界\n不代替对方决定。\n## 示例\n“等我捋一下。你现在最担心哪一步？”\n'+note,标准版:'先共情，再用短句追问。复杂问题先整理思路。'+note,精简版:'温和简短，先听再问。'+note,轻量版:'用短句回应，留出思考时间。',语感样例:'模拟 · 等我捋一下，咱们慢慢来。',语言指纹:'短句，常用停顿。样本有限。',人格分析:'倾向先梳理再表达。',重大冲突:'无'})
 }
 generate()
 render(document.querySelector('section'),'demo',async d=>{
 const p=rows.find(x=>x.seq===d.seq)
 if(d.action==='list')return {rows:rows.slice(),note,latest:1,state:'离线模拟',unconfirmed:1}
 if(d.action==='view')return p
 if(d.action==='edit'&&Object.values(d.result).some(x=>!x.trim()||x.length>30000))throw Error('每个版本请填写 1 到 30000 字')
 if(p){rows.unshift({...p,seq:rows.length+1,stamp:Date.now(),kind:(d.action==='edit'?'编辑自 #':'恢复自 #')+d.seq,result:{...p.result,...d.result}})}
 else{note=d.note??note;generate()}
 })
}
writeFileSync('../SOULPRINT-人格融合演示.html','<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>人格融合</title>'+theme+'<small>SOULPRINT / 2.0.2 · 本机演示</small><h1>人格融合</h1><p>离线示例 · 固定文案模拟生成，刷新清空</p><section></section><script>('+demo+')('+skillUI+')</script>'+ui)
