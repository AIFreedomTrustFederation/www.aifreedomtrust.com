// Review-stage identity verifier; not an admission or receipt-issuance endpoint.
export const ISSUER='https://token.actions.githubusercontent.com';
export const JWKS=ISSUER+'/.well-known/jwks';
const SHA=/^[0-9a-f]{40}$/;
const NUM=/^[1-9]\d{0,15}$/;
const SAFE=/^[A-Za-z0-9._:-]{1,128}$/;
const enc=new TextEncoder();
function fail(code='oidc_invalid'){throw new Error(code);}
function num(s){return typeof s==='string'&&NUM.test(s)&&Number.isSafeInteger(Number(s));}
function bytes(s,max){
  if(typeof s!=='string'||s.length>max||!s.length||!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)fail();
  let raw;try{raw=atob(s.replace(/-/g,'+').replace(/_/g,'/'));}catch{fail();}
  const canonical=btoa(raw).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  if(canonical!==s)fail();
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
function parse(s,max){try{const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes(s,max)));if(!x||typeof x!=='object'||Array.isArray(x))fail();return x;}catch{fail();}}
function validPolicy(p){
  if(!p||typeof p.repository!=='string'||!/^AIFreedomTrustFederation\/[A-Za-z0-9_.-]{1,100}$/.test(p.repository)||!num(p.repository_id)||!num(p.owner_id)||!num(p.workflow_id)||typeof p.workflow_path!=='string'||!/^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/.test(p.workflow_path)||typeof p.workflow_sha!=='string'||!SHA.test(p.workflow_sha)||p.branch!=='main'||typeof p.audience!=='string'||!p.audience||p.audience.length>256||typeof p.subject!=='string'||!p.subject.startsWith('repo:')||p.subject.length>512||!Array.isArray(p.events)||!p.events.length||!p.events.every(e=>['push','schedule','workflow_dispatch'].includes(e)))fail('oidc_policy_invalid');
}
async function keyset(fetcher){
  let r;try{r=await fetcher(JWKS,{method:'GET',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Accept:'application/json'}});}catch{fail('oidc_keys_unavailable');}
  if(r.status!==200||!r.body)fail('oidc_keys_unavailable');
  const reader=r.body.getReader();let size=0;const chunks=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();fail('oidc_keys_unavailable');}chunks.push(value);}}finally{reader.releaseLock();}
  const data=new Uint8Array(size);let at=0;for(const c of chunks){data.set(c,at);at+=c.byteLength;}
  let k;try{k=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));}catch{fail('oidc_keys_unavailable');}
  if(!Array.isArray(k?.keys)||k.keys.length>32)fail('oidc_keys_unavailable');
  return k.keys;
}
export async function verifyIdentity(jwt,policy,{fetcher=fetch,now=Math.floor(Date.now()/1000)}={}){
  validPolicy(policy);
  if(typeof jwt!=='string'||jwt.length>16384||!Number.isSafeInteger(now)||now<0)fail();
  const parts=jwt.split('.');if(parts.length!==3)fail();
  const h=parse(parts[0],2048),c=parse(parts[1],12288);
  if(h.alg!=='RS256'||typeof h.kid!=='string'||!SAFE.test(h.kid)||(h.typ!==undefined&&h.typ!=='JWT')||['crit','jku','jwk','x5u','b64'].some(k=>Object.hasOwn(h,k)))fail();
  const signature=bytes(parts[2],2048);
  const keys=(await keyset(fetcher)).filter(k=>k?.kid===h.kid);
  if(keys.length!==1)fail('oidc_key_unknown');
  const k=keys[0];
  if(k.kty!=='RSA'||(k.alg!==undefined&&k.alg!=='RS256')||(k.use!==undefined&&k.use!=='sig')||(k.key_ops!==undefined&&(!Array.isArray(k.key_ops)||!k.key_ops.includes('verify')))||bytes(k.n,2048).length<256||bytes(k.e,16).length<1)fail();
  let verified=false;try{const key=await crypto.subtle.importKey('jwk',{kty:'RSA',n:k.n,e:k.e,alg:'RS256',ext:true},{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);verified=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,enc.encode(parts[0]+'.'+parts[1]));}catch{fail();}
  if(!verified)fail('oidc_bad_signature');
  const ref='refs/heads/'+policy.branch,workflow=policy.repository+'/'+policy.workflow_path+'@'+ref;
  if(c.iss!==ISSUER||c.aud!==policy.audience||c.sub!==policy.subject||![c.iat,c.nbf,c.exp].every(Number.isSafeInteger)||c.iat>now+30||c.nbf>now+30||c.exp<=now||c.exp<=c.iat||c.exp<=c.nbf||c.exp-c.iat>900||typeof c.jti!=='string'||!SAFE.test(c.jti)||c.repository!==policy.repository||c.repository_id!==policy.repository_id||c.repository_owner_id!==policy.owner_id||c.ref!==ref||c.ref_type!=='branch'||c.workflow_ref!==workflow||c.workflow_sha!==policy.workflow_sha||!policy.events.includes(c.event_name)||typeof c.sha!=='string'||!SHA.test(c.sha)||c.sha!==policy.workflow_sha||!num(c.run_id)||!num(c.run_attempt))fail('oidc_claim_mismatch');
  // Reusable or otherwise different workflows are deliberately not authorized here.
  if((c.job_workflow_ref!==undefined&&c.job_workflow_ref!==workflow)||(c.job_workflow_sha!==undefined&&c.job_workflow_sha!==policy.workflow_sha))fail('oidc_claim_mismatch');
  return {state:'identity_matched',jti:c.jti,expires_at:c.exp,repository:c.repository,repository_id:c.repository_id,workflow_id:policy.workflow_id,workflow_ref:c.workflow_ref,run_id:c.run_id,run_attempt:c.run_attempt,commit_sha:c.sha,event:c.event_name};
}
