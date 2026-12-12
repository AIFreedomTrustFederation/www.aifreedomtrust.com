// Restricted confidential OpenID Connect profile. Disabled unless commissioned.
import {b64urlEncode,b64urlDecode} from './policy.mjs';
export const OIDC_ISSUER='https://identity.aifreedomtrust.com';
const enc=value=>b64urlEncode(new TextEncoder().encode(JSON.stringify(value)));
export const validNonce=value=>typeof value==='string'&&/^[A-Za-z0-9._~-]{22,256}$/.test(value);
export async function oidcConfig(env,provider){
 if(env.FUIP_OIDC_ENABLED!=='true'||!provider)return null;
 try{
  const byAudience=new Map(),byHost=new Map();
  for(const c of provider.clients)for(const u of c.redirect_uris){
   const host=new URL(u).hostname;
   if((byAudience.has(c.audience)&&byAudience.get(c.audience)!==host)||(byHost.has(host)&&byHost.get(host)!==c.audience))return null;
   byAudience.set(c.audience,host);byHost.set(host,c.audience);
  }
  const j=JSON.parse(env.FUIP_OIDC_SIGNING_JWK||'null');
  if(!j||j.kty!=='RSA'||j.alg!=='RS256'||!/^[A-Za-z0-9_-]{1,80}$/.test(j.kid||'')||j.e!=='AQAB')return null;
  for(const k of ['n','d','p','q','dp','dq','qi'])if(typeof j[k]!=='string'||!/^[A-Za-z0-9_-]+$/.test(j[k])||j[k].length>1024)return null;
  const modulus=b64urlDecode(j.n);
  if(modulus.length<256||modulus.length>512||modulus[0]<128)return null;
  const publicJwk={kty:'RSA',alg:'RS256',use:'sig',kid:j.kid,n:j.n,e:j.e};
  const privateJwk={...publicJwk,d:j.d,p:j.p,q:j.q,dp:j.dp,dq:j.dq,qi:j.qi};
  const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'};
  const key=await crypto.subtle.importKey('jwk',privateJwk,algorithm,false,['sign']);
  const verifyKey=await crypto.subtle.importKey('jwk',publicJwk,algorithm,false,['verify']);
  return {key,verifyKey,publicJwk};
 }catch{return null;}
}
export function oidcMetadata(){
 return {issuer:OIDC_ISSUER,authorization_endpoint:OIDC_ISSUER+'/oauth/authorize',token_endpoint:OIDC_ISSUER+'/oauth/token',jwks_uri:OIDC_ISSUER+'/oauth/jwks',response_types_supported:['code'],response_modes_supported:['query'],grant_types_supported:['authorization_code','refresh_token'],subject_types_supported:['pairwise'],id_token_signing_alg_values_supported:['RS256'],token_endpoint_auth_methods_supported:['client_secret_basic'],code_challenge_methods_supported:['S256'],claims_supported:['iss','sub','aud','exp','iat','auth_time','nonce'],request_parameter_supported:false,request_uri_parameter_supported:false,authorization_response_iss_parameter_supported:true};
}
export async function signIdentityToken(config,claims,clientId){
 if(!config||!claims||claims.issuer!==OIDC_ISSUER||claims.client_id!==clientId||!/^[A-Za-z0-9_-]{43}$/.test(claims.subject||'')||!validNonce(claims.nonce)||!Number.isSafeInteger(claims.auth_time)||!Number.isSafeInteger(claims.issued_at)||!Number.isSafeInteger(claims.expires_at)||claims.auth_time>claims.issued_at||claims.expires_at<=claims.issued_at||claims.expires_at-claims.issued_at>300)throw Error('invalid identity claims');
 const header={alg:'RS256',kid:config.publicJwk.kid,typ:'JWT'};
 const payload={iss:OIDC_ISSUER,sub:claims.subject,aud:clientId,iat:claims.issued_at,exp:claims.expires_at,auth_time:claims.auth_time,nonce:claims.nonce};
 const message=enc(header)+'.'+enc(payload);
 const bytes=new TextEncoder().encode(message);
 const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',config.key,bytes);
 if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',config.verifyKey,signature,bytes))throw Error('signing key mismatch');
 return message+'.'+b64urlEncode(new Uint8Array(signature));
}
