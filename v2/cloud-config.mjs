import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const host=/^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const slug=/^[a-z0-9][a-z0-9-]{0,62}$/
const rules={PUBLIC_HOST:host,ADMIN_HOST:host,OWNER:/^[^\s@]+@[^\s@]+\.[^\s@]+$/,ACCESS_TEAM:slug,ACCESS_AUD:/^[a-zA-Z0-9_-]{8,256}$/,BUCKET:slug,REGION:slug,S3_HOST:host,D1_ID:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i}
export function cloudConfig(env){
 const active={...rules}
 if(env.AUTH_MODE==='email'){delete active.ACCESS_TEAM;delete active.ACCESS_AUD;active.AUTH_MODE=/^email$/}
 const invalid=Object.entries(active).filter(([k,re])=>!re.test(env[k]||'')).map(([k])=>k)
 if(invalid.length)throw Error('待配置或格式错误 '+invalid.join('、'))
 if(env.PUBLIC_HOST===env.ADMIN_HOST)throw Error('前台与后台必须使用不同域名')
 const base=readFileSync(new URL('wrangler.toml',import.meta.url),'utf8')
 const vars=Object.keys(active).filter(k=>k!=='D1_ID').map(k=>k+'='+JSON.stringify(env[k])).join('\n')
 const routes=[env.PUBLIC_HOST,env.ADMIN_HOST].map(x=>'[[routes]]\npattern='+JSON.stringify(x)+'\ncustom_domain=true').join('\n')
 return base.replace('"REPLACE"',JSON.stringify(env.D1_ID))+'\n'+routes+'\n[vars]\n'+vars+'\n'
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
 if(existsSync('.env.cloud'))process.loadEnvFile('.env.cloud')
 const config=cloudConfig(process.env)
 writeFileSync('wrangler.cloud.toml',config,{mode:0o600})
 console.log('已生成本地部署配置，未发布')
 }catch(err){console.error(err.message);process.exitCode=1}
}
