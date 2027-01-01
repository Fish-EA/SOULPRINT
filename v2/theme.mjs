function paperConfirm(title,description,preview='',action='确认'){
 return new Promise(resolve=>{
 const d=document.createElement('dialog')
 d.className='paper-confirm'
 d.setAttribute('aria-label',title)
 d.innerHTML='<small>SOULPRINT　/　操作确认</small><h2></h2><p></p><pre></pre><footer><button autofocus>取消</button><button></button></footer>'
 d.querySelector('h2').textContent=title
 d.querySelector('p').textContent=description
 const sample=d.querySelector('pre');sample.textContent=preview;sample.hidden=!preview
 const [cancel,yes]=d.querySelectorAll('button')
 yes.textContent=action
 cancel.onclick=()=>d.close()
 yes.onclick=()=>d.close('yes')
 d.onclose=()=>{d.remove();resolve(d.returnValue==='yes')}
 document.body.append(d);window.showPaperDialog?window.showPaperDialog(d):d.showModal()
 })
}
import paperUI from './public/ui.js'
export const ui='<script>window.paperConfirm='+paperConfirm+';('+paperUI.toString()+')()</script>'
export const diskModeCSS=`
body label.disk-mode{display:flex;align-items:center;gap:8px;min-height:40px;margin:6px 0;line-height:1.45;cursor:pointer}
label.disk-mode>input[type=checkbox]{order:-1;flex:0 0 18px;width:18px;height:18px;min-height:0;margin:0;padding:0;accent-color:#d94222;cursor:pointer}
`
export const theme=`<style>
${diskModeCSS}
*{box-sizing:border-box}
body{max-width:720px;padding:clamp(14px,4vw,28px);margin:12px auto;background:#f1ebdf;color:#211b16;font:16px/1.65 system-ui;overflow-wrap:anywhere}
main,section,article{background:#fbf6ea;border:1px solid #c8bca7;border-radius:18px;padding:16px;margin:16px 0;min-width:0}
h1{font-size:28px}small{color:#a63f29}summary{font-weight:700;cursor:pointer;padding:12px 0}
input,textarea,button,select{font:inherit;color:inherit;border:1px solid #b9ad98;border-radius:12px;background:#fffdf7;margin:6px 6px 6px 0;max-width:100%;min-width:0;padding:10px 12px}
button{background:#ff653e;border:1px solid #211b16;cursor:pointer;min-height:48px;font-weight:600}
button:disabled{opacity:.6}textarea{resize:vertical;width:100%}pre{white-space:pre-wrap;font:inherit}
.queue{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
.queue article{grid-template-columns:minmax(0,1fr);margin:0;padding:12px;background:#fffaf0;display:grid;gap:12px}
.queue article>button{margin:0;background:#fffdf7}
.queue textarea{margin:0;height:128px}
.actions{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);gap:12px}
.actions button,.actions button.paper-toggle{height:48px;margin:0;padding:6px 10px;width:100%;font:600 15px/1.25 system-ui}
@media(max-width:365px){.actions{grid-template-columns:1fr}}
.paper-confirm{width:min(92vw,430px);max-height:86dvh;border:1px solid #ac977c;background:#fffaf0;color:#261e18;border-radius:22px;padding:22px;box-shadow:0 16px 64px #21180933;overflow:auto;overscroll-behavior:contain}
.paper-confirm::backdrop{background:#241b14a6}
.paper-confirm h2{font-size:22px;line-height:1.3;margin:10px 0}
.paper-confirm small{font-size:12px;letter-spacing:1px;font-weight:700}
.paper-confirm p{font-size:15px;color:#615344;margin:10px 0}
.paper-confirm pre{border-left:3px solid #e65830;padding:12px;background:#f5ebda;border-radius:4px 12px 12px 4px;overflow-wrap:anywhere;max-height:32dvh;overflow:auto}
.paper-confirm footer{display:grid;grid-template-columns:1fr 1.55fr;gap:10px;margin-top:20px}
.paper-confirm button{margin:0;padding:9px 4px}
.paper-confirm button:first-child,.secondary{background:#fffaf0;border-color:#c7b9a5}
</style>`
