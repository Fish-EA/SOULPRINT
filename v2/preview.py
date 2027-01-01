from pathlib import Path
import base64
import re
p=Path(__file__).parent/'public'
s=(p/'index.html').read_text().replace('<link rel="stylesheet" href="./styles.css">','<style>'+(p/'styles.css').read_text()+'</style>')
s=s.replace('./favicon.svg','data:image/svg+xml;base64,'+base64.b64encode((p/'favicon.svg').read_bytes()).decode())
def inline(m):
 a=(p/m[1]).read_text()
 if m[1]=='assist.js':
  check="const r=await fetch('/availability',{cache:'no-store',signal:controller.signal})"
  if a.count(check)!=1: raise ValueError('请检查前台预览版的离线状态模拟')
  a=a.replace(check,"const r={ok:true,json:async()=>({paused:false,remaining:70,storage:'35 GB（模拟）'})}")
 return '<script>'+a.replace('</script>','<\\/script>')+'</script>'
s=re.sub(r'<script src="./([^"]+)"></script>',inline,s)
Path('SOULPRINT-前台预览版.html').write_text(s)
