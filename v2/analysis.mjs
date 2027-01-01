export function splitEvidence(sources){
 const chunks=[],seen=new Set()
 let part=[],size=0,excluded=0,duplicates=0
 function flush(){if(part.length)chunks.push(part);part=[];size=0}
 for(const [index,s] of sources.entries()){
 if(!s.target||s.target==='未知'){excluded++;continue}
 const local=new Set()
 const lines=s.body.split(/\r?\n/)
 for(const [i,line] of lines.entries()){
 const m=line.match(/^([^:：]+)[:：](.+)$/)
 if(!m||m[1].trim()!==s.target)continue
 const text=m[2].trim()
 if(!text)continue
 if(seen.has(text)){duplicates++;continue}
 local.add(text)
 const chars=Array.from(text)
 for(let j=0;j<chars.length;j+=1500){
 const raw=chars.slice(j,j+1500).join('')
 if(size+raw.length>3400||part.length>=60)flush()
 part.push({ref:[index+1,i+1,1+j/1500].join('.'),raw})
 size+=raw.length
 }
 }
 for(const x of local)seen.add(x)
 }
 flush()
 return {chunks,excluded,duplicates}
}
function evidenceError(code,message){
 return Object.assign(Error(message),{code})
}
export async function analyse(sources,ask){
 const {chunks,excluded,duplicates}=splitEvidence(sources)
 if(!chunks.length)throw evidenceError('NO_SPEAKER','请先核对至少一份材料中的本人')
 if(chunks.length>32)throw evidenceError('TOO_MANY_CHUNKS','本次超过 32 段，请减少所选材料')
 const sections=[]
 let failure="EMPTY_EVIDENCE"
 for(const chunk of chunks){
 const result=await ask('只分析本人消息。按语言习惯、文字结构、情绪、社交习惯、表达风格、代表原话、特殊习惯提取证据，缺乏证据就略过。仅返回 JSON 数组，每项格式 {"ref":"原编号","quote":"连续原文片段","note":"观察及适用场景"}，最多七项。ref 必须逐字复制输入的 ref 字符串（含所有点号），quote 必须逐字复制同一行 raw 中的连续文字，保留原标点，不加昵称、引号或省略号。不要改写。输入：'+JSON.stringify(chunk))
 let data
 try{
 data=JSON.parse(result.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''))
 if(!Array.isArray(data))throw Error()
 }catch{throw evidenceError('BAD_EVIDENCE','聊天分析未返回有效的证据列表')}
 const evidence=[]
 for(const item of data){
 const src=chunk.find(x=>x.ref===item?.ref)
 if(!src){if(failure==='EMPTY_EVIDENCE')failure='BAD_REF';continue}
 if(typeof item.quote==='string'&&item.quote.trim()&&src.raw.includes(item.quote)){
 if(typeof item.note!=='string'||!item.note.trim()){failure='NO_NOTE';continue}
 evidence.push({ref:src.ref,quote:item.quote.slice(0,180),note:item.note.slice(0,200)})
 if(evidence.length===7)break
 }else if(failure!=='NO_NOTE')failure='NO_QUOTES'
 }
 sections.push(evidence)
 }
 const verified=sections.flat()
 if(!verified.length)throw evidenceError(failure,'没有可核验的原话，未生成分析')
 const merge=async notes=>ask('将已核对来源的观察归并为语言指纹。注明证据编号，区分情境和矛盾，禁止编造或推断隐私。控制在600字。'+JSON.stringify(notes))
 let notes=sections.filter(x=>x.length)
 while(notes.length>4){
 const next=[]
 for(let i=0;i<notes.length;i+=4)next.push(await merge(notes.slice(i,i+4)))
 notes=next
 }
 return {summary:await merge(notes),sections,excluded,duplicates,sources:sources.map(s=>({id:s.id,target:s.target,source:s.source}))}
}
