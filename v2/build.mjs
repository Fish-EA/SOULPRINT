// Generate the same templates and offline examples used by the release tests.
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const v2=fileURLToPath(new URL('.',import.meta.url))
for(const page of ['build-invite','demo','ai-demo','skill-demo','studio-demo','site-demo','vault-demo','login-demo']){
 execFileSync(process.execPath,[page+'.mjs'],{cwd:v2,stdio:'inherit'})
}
const root=fileURLToPath(new URL('..',import.meta.url))
const python=process.env.PYTHON||(process.platform==='win32'?'python':'python3')
execFileSync(python,['v2/preview.py'],{cwd:root,stdio:'inherit'})
