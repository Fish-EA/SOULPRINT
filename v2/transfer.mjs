// A retry reuses the same identifier until acknowledgement or a new selection.
export function isTransferId(value){
 return typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
}
export function uploadRequest(r){
 const id=r.headers.get('x-upload-id')
 return isTransferId(id)?id:null
}
export async function fileKey(scope,bytes){
 const prefix=new TextEncoder().encode(scope)
 const data=new Uint8Array(prefix.length+bytes.length)
 data.set(prefix);data.set(bytes,prefix.length)
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('')
}
