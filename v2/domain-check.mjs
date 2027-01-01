import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {cloudConfig} from './cloud-config.mjs'
process.loadEnvFile('.env.cloud')
const {PUBLIC_HOST,ADMIN_HOST,OWNER,BUCKET,REGION,S3_HOST}=process.env
const config=cloudConfig({PUBLIC_HOST,ADMIN_HOST,OWNER,AUTH_MODE:process.env.AUTH_MODE,ACCESS_TEAM:'localtest',ACCESS_AUD:'local-test',BUCKET,REGION,S3_HOST,D1_ID:'11111111-1111-1111-1111-111111111111'})
const temp=mkdtempSync('.check-')
try{
 const file=temp+'/wrangler.toml'
 writeFileSync(file,config.replace('main="worker.mjs"','main="../worker.mjs"').replace('directory="./public"','directory="../public"'),{mode:0o600})
 execFileSync('node_modules/.bin/wrangler',['deploy','--dry-run','--config',file,'--outdir',process.cwd()+'/.wrangler/beta'],{stdio:'pipe',env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'}})
 console.log('PASS local domain mapping dry run (simulated resources)')
} catch {
 console.error('双域名打包预演失败，未部署')
 process.exitCode=1
}finally{rmSync(temp,{recursive:true,force:true})}
if(!process.exitCode)execFileSync(process.execPath,['beta.mjs','--local-domains'],{stdio:'inherit'})
