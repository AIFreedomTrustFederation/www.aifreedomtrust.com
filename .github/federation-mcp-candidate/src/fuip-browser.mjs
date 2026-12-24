// Confidential-client browser authorization candidate with separately gated restricted OIDC; no public-client claim.
import { providerConfig } from './fuip-provider.mjs';
import {oidcConfig,oidcMetadata,signIdentityToken,validNonce} from './fuip-oidc.mjs';
import { turnstilePublic, TURNSTILE_ORIGIN } from './turnstile.mjs';
import { sha256Hex, constantTimeEqual, json } from './policy.mjs';
export const IDENTITY_ORIGIN='https://identity.aifreedomtrust.com';
const COOKIE='__Host-aift_identity';
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const STATE=/^[A-Za-z0-9._~-]{22,256}$/;
const PARAMS=['response_type','client_id','redirect_uri','scope','state','code_challenge','code_challenge_method','fuip_tenant','fuip_resource','nonce','prompt','response_mode'];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const baseHeaders={'cache-control':'no-store','pragma':'no-cache','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-frame-options':'DENY','strict-transport-security':'max-age=31536000','permissions-policy':'camera=(), microphone=(), geolocation=()'};
const input=(name,value)=>'<input type="hidden" name="'+esc(name)+'" value="'+esc(value)+'">';
function html(title,body,{status=200,challenge=false,callbackOrigin='',cookie}={}){
 const csp="default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; form-action 'self'"+(callbackOrigin?' '+callbackOrigin:'')+"; script-src "+(challenge?TURNSTILE_ORIGIN:"'none'")+"; frame-src "+(challenge?TURNSTILE_ORIGIN:"'none'");
 return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>body{font:16px system-ui;background:#10151b;color:#f1f5f9;margin:0}main{max-width:44rem;margin:auto;padding:2rem 1rem}section,form{margin:1rem 0;padding:1rem;background:#19232e;border:1px solid #405163;border-radius:12px}label{display:block;margin:.7rem 0}input:not([type=hidden]),button{box-sizing:border-box;font:inherit;padding:.7rem;border-radius:8px;border:1px solid #64748b}input:not([type=hidden]){width:100%;background:#10151b;color:white}button{cursor:pointer;background:#a7f3d0;color:#10251f;margin:.4rem .2rem .4rem 0}a{color:#a7f3d0}li{margin:.4rem 0;overflow-wrap:anywhere}small{color:#cbd5e1}</style><main><header><small>AI Freedom Trust Federation</small><h1>'+esc(title)+'</h1></header>'+body+'</main></html>',{status,headers:{...baseHeaders,'content-type':'text/html; charset=utf-8','content-security-policy':csp,...(cookie?{'set-cookie':cookie}:{})}});
}
const errorPage=(status=400)=>html('Request unavailable','<p>The request could not be completed. Return to your application or <a href="/">Identity Center</a>.</p>',{status});
const cookieFor=(token,maxAge)=>COOKIE+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+maxAge;
function anchorCookie(request){
 const found=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
 if(found.length!==1)return '';
 const v=found[0].slice(COOKIE.length+1);return TOKEN.test(v)?v:'';
}
function redirect(location,cookie){return new Response(null,{status:303,headers:{...baseHeaders,location,...(cookie?{'set-cookie':cookie}:{})}});}
function unique(params,allowed){
 const seen=new Set();
 for(const [k,v] of params){if(!allowed.includes(k)||seen.has(k)||v.length>2048)throw Error('invalid request');seen.add(k);}
 return Object.fromEntries(params);
}
async function form(request,allowed){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/x-www-form-urlencoded')throw Error('invalid form');
 const reader=request.body?.getReader();if(!reader)throw Error('empty form');
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();throw Error('oversized');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let n=0;for(const b of chunks){bytes.set(b,n);n+=b.byteLength;}
 return unique(new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),allowed);
}
export function authorizationRequest(values,config,oidc=null){
 const c=config.clients.find(x=>x.id===values.client_id);
 if(!c||!c.redirect_uris.includes(values.redirect_uri))return null;
 const uri=new URL(values.redirect_uri);
 if(['code','state','iss','error','error_description'].some(k=>uri.searchParams.has(k)))return null;
 const requested=typeof values.scope==='string'?values.scope.split(' '):[];
 const isOidc=requested.includes('openid');
 if((isOidc&&(!oidc||!validNonce(values.nonce)))||(!isOidc&&(values.nonce!==undefined||values.prompt!==undefined))||(values.response_mode!==undefined&&values.response_mode!=='query')||(values.prompt!==undefined&&!['none','consent','login'].includes(values.prompt))||new Set(requested).size!==requested.length)return null;
 const scopes=requested.filter(s=>s!=='openid');
 if(values.response_type!=='code'||values.code_challenge_method!=='S256'||!TOKEN.test(values.code_challenge||'')||!STATE.test(values.state||'')||!ID.test(values.fuip_tenant||'')||!ID.test(values.fuip_resource||'')||!scopes.length||scopes.length>32||new Set(scopes).size!==scopes.length||scopes.some(s=>!/^[A-Za-z0-9:_-]{1,100}$/.test(s)))return null;
 return {client:c,redirectUri:values.redirect_uri,state:values.state,scopes,tenant:values.fuip_tenant,resource:values.fuip_resource,challenge:values.code_challenge,oidcNonce:isOidc?values.nonce:undefined,prompt:values.prompt,values:Object.fromEntries(PARAMS.filter(k=>values[k]!==undefined).map(k=>[k,values[k]]))};
}
const hidden=a=>a?Object.entries(a.values).map(([k,v])=>input(k,v)).join(''):'';
const authorizePath=a=>'/oauth/authorize?'+new URLSearchParams(a.values).toString();
function responseToClient(a,result){
 const uri=new URL(a.redirectUri);for(const [k,v] of Object.entries(result))uri.searchParams.set(k,v);
 uri.searchParams.set('state',a.state);uri.searchParams.set('iss',IDENTITY_ORIGIN);
 return redirect(uri.href);
}
function loginPage(env,a,retry=false){
 const t=turnstilePublic(env);
 if(t.state==='misconfigured')return errorPage(503);
 const challenge=t.state==='enforced';
 const widget=challenge?'<script src="'+TURNSTILE_ORIGIN+'/turnstile/v0/api.js" async defer></script><div class="cf-turnstile" data-sitekey="'+esc(t.siteKey)+'" data-action="login"></div>':'';
 return html(retry?'Sign-in not accepted — Federation identity':'Sign in to your Federation identity','<p>Use your existing verified Federation account. Your password stays at the identity provider.</p>'+ (retry?'<p id="signin-error" role="alert">Sign-in was not accepted. Check your credentials or verification and try again.</p>':'') +'<form method="post" action="'+(a?'/oauth/authorize':'/')+'">'+input('action','login')+hidden(a)+'<label>Username<input name="username" autocomplete="username" required maxlength="32"'+(retry?' aria-describedby="signin-error"':'')+'></label><label>Password<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label>'+widget+'<button>Sign in</button></form>',{challenge,status:retry?403:200});
}
function consentPage(a,overview){
 const m=overview.memberships.find(m=>m.client_id===a.client.id&&m.audience===a.client.audience&&m.tenant===a.tenant&&m.resource===a.resource&&m.active===true&&a.scopes.every(s=>m.allowed.includes(s)));
 if(!m)return responseToClient(a,{error:'access_denied'});
 const app=a.client.audience==='aift-cloud'?'Sovereign Cloud':'Booksmith AI';
 return html('Authorize '+app,'<p>Signed in as <strong>'+esc(overview.profile.username)+'</strong>.</p><section><p>Application: '+esc(app)+'</p><p>Tenant: '+esc(a.tenant)+'<br>Resource: '+esc(a.resource)+'</p><p>Requested permissions:</p>'+(a.oidcNonce?'<p>Share your application-specific identity identifier to sign in.</p>':'')+'<ul>'+a.scopes.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul></section><form action="/oauth/authorize" method="post">'+hidden(a)+'<button name="action" value="approve">Allow requested access</button><button name="action" value="deny">Deny</button></form><p><a href="/">Manage identity</a></p>',{callbackOrigin:new URL(a.redirectUri).origin});
}
function overviewPage(o){
 const memberships=o.memberships.map(m=>'<section><strong>'+esc(m.audience)+'</strong><p>'+esc(m.tenant)+' / '+esc(m.resource)+' · '+esc(m.role)+' · '+(m.active?'Active':'Disabled')+'</p><p>Consented: '+esc(m.consented.join(', ')||'None')+'</p><form method="post" action="/">'+input('action','revoke')+input('clientId',m.client_id)+'<button>Revoke application access</button></form></section>').join('');
 return html('Federation Identity Center','<p>'+esc(o.profile.username)+' · '+(o.profile.emailVerified?'Verified email':'Email not verified')+'</p><h2>Authorized applications</h2>'+(memberships||'<p>No application memberships.</p>')+'<h2>Active sessions ('+esc(o.activeCount)+')</h2><ul>'+o.sessions.map(s=>'<li>'+esc(s.audience)+(s.current?' · Current session':'')+' · expires '+esc(s.expiresAt)+'</li>').join('')+'</ul>'+(o.truncated?'<p>Showing the first 100 sessions.</p>':'')+'<form method="post" action="/"><label>Confirm password<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label><button name="action" value="revoke-others">Sign out other sessions</button><button name="action" value="revoke-all">Sign out everywhere</button></form><form method="post" action="/">'+input('action','logout')+'<button>Sign out</button></form>');
}
function oauthError(error,status=400){return json({error},status,{...baseHeaders,...(status===401?{'www-authenticate':'Basic realm="Federation OAuth"'}:{})});}
function authenticateClient(request,config){
 const basic=/^Basic ([A-Za-z0-9+/=]{1,512})$/i.exec(request.headers.get('authorization')||'');
 if(!basic)return null;
 try{const decoded=atob(basic[1]),i=decoded.indexOf(':');if(i<1)return null;const user=decodeURIComponent(decoded.slice(0,i)),secret=decodeURIComponent(decoded.slice(i+1));const client=config.clients.find(c=>c.id===user);return client&&TOKEN.test(secret)&&constantTimeEqual(secret,client.client_secret)?client:null;}catch{return null;}
}
async function revokeToken(request,config,call){
 if(request.method!=='POST')return oauthError('invalid_request',405);
 const client=authenticateClient(request,config);if(!client)return oauthError('invalid_client',401);
 let b;try{b=await form(request,['token','token_type_hint']);}catch{return oauthError('invalid_request');}
 if(typeof b.token!=='string'||!b.token)return oauthError('invalid_request');
 try{await call('revoke-token',{token:b.token,clientId:client.id});return new Response(null,{status:200,headers:baseHeaders});}catch{return oauthError('server_error',503);}
}
async function token(request,config,call,oidc){
 if(request.method!=='POST')return oauthError('invalid_request',405);
 let b;try{b=await form(request,['grant_type','code','redirect_uri','code_verifier','refresh_token']);}catch{return oauthError('invalid_request');}
 const client=authenticateClient(request,config);if(!client)return oauthError('invalid_client',401);
 try{
  if(b.grant_type==='authorization_code'){
   if(!b.code||!b.redirect_uri||!b.code_verifier||b.refresh_token)return oauthError('invalid_request');
   const result=await call('exchange',{clientId:client.id,code:b.code,redirectUri:b.redirect_uri,verifier:b.code_verifier,allowOidc:!!oidc});
   const {oidc_claims,...publicResult}=result;
   if(oidc_claims)publicResult.id_token=await signIdentityToken(oidc,oidc_claims,client.id);
   return json(publicResult,200,baseHeaders);
  }
  if(b.grant_type==='refresh_token'){
   if(!b.refresh_token||b.code||b.redirect_uri||b.code_verifier)return oauthError('invalid_request');
   return json(await call('refresh',{clientId:client.id,refreshToken:b.refresh_token}),200,baseHeaders);
  }
  return oauthError('unsupported_grant_type');
 }catch(e){return e?.code==='invalid_grant'||e?.code==='fuip_denied'?oauthError('invalid_grant'):oauthError('server_error',503);}
}
export async function fuipBrowser(request,env,call,verifyLogin){
 const url=new URL(request.url),config=providerConfig(env);
 if(url.origin!==IDENTITY_ORIGIN||env.FUIP_BROWSER_ENABLED!=='true'||!config)return errorPage(503);
 const oidc=await oidcConfig(env,config);
 if(['/.well-known/openid-configuration','/oauth/jwks'].includes(url.pathname)){
  if(!oidc||request.method!=='GET'||url.search)return errorPage(404);
  return json(url.pathname==='/oauth/jwks'?{keys:[oidc.publicJwk]}:oidcMetadata(),200,baseHeaders);
 }
 if(url.pathname==='/oauth/token')return token(request,config,call,oidc);
 if(url.pathname==='/oauth/revoke')return revokeToken(request,config,call);
 if(!['/','/oauth/authorize'].includes(url.pathname))return errorPage(404);
 if(!['GET','POST'].includes(request.method))return errorPage(405);
 if(url.search.length>8192)return errorPage(400);
 // Cross-site top-level GET is allowed for SSO; no mutation on GET other than
 // existing provider's retention/rate counters. All browser writes require exact origin.
 if(request.method==='POST'&&request.headers.get('origin')!==IDENTITY_ORIGIN)return errorPage(403);
 const isAuth=url.pathname==='/oauth/authorize';
 let b,a;
 try{
  b=request.method==='GET'?unique(url.searchParams,isAuth?PARAMS:[]):await form(request,[...(isAuth?PARAMS:[]),'action','username','password','cf-turnstile-response','clientId']);
  a=isAuth?authorizationRequest(b,config,oidc):null;
  if(isAuth&&!a)return errorPage(400);
 }catch{return errorPage(400);}
 const cookie=anchorCookie(request),anchor=cookie?await sha256Hex(cookie):'';
 let overview=null;
 if(anchor){try{overview=await call('overview',{anchor});}catch(e){if(e?.code!=='fuip_denied')return errorPage(503);}}
 try{
  if(request.method==='GET'){
   if(a?.prompt==='none'){
    if(!overview)return responseToClient(a,{error:'login_required'});
    const m=overview.memberships.find(m=>m.client_id===a.client.id&&m.audience===a.client.audience&&m.tenant===a.tenant&&m.resource===a.resource&&m.active===true&&a.scopes.every(s=>m.allowed.includes(s)&&m.consented.includes(s)));
    if(!m)return responseToClient(a,{error:'consent_required'});
    const result=await call('authorize',{anchor,clientId:a.client.id,audience:a.client.audience,tenant:a.tenant,resource:a.resource,scopes:a.scopes,challenge:a.challenge,redirectUri:a.redirectUri,oidcNonce:a.oidcNonce});
    if(!TOKEN.test(result.code))return errorPage(503);
    return responseToClient(a,{code:result.code});
   }
   return !overview||a?.prompt==='login'?loginPage(env,a):isAuth?consentPage(a,overview):overviewPage(overview);
  }
  if(b.action==='login'){
   if(overview&&a?.prompt!=='login')return errorPage(409);
   let result;
   try{
    await verifyLogin(b['cf-turnstile-response']);
    result=await call('login',{username:b.username,password:b.password});
   }catch(e){
    if(e?.status===401||e?.status===403)return loginPage(env,a,true);
    throw e;
   }
   if(result.audience!=='aift-identity'||!TOKEN.test(result.token))return errorPage(503);
   const age=Math.min(86400,Math.floor((Date.parse(result.expiresAt)-Date.now())/1000));
   if(!Number.isFinite(age)||age<=0)return errorPage(503);
   if(overview&&a?.prompt==='login')await call('logout',{anchor});
   if(a?.prompt==='login')delete a.values.prompt;
   return redirect(a?authorizePath(a):'/',cookieFor(result.token,age));
  }
  if(!overview)return errorPage(403);
  if(isAuth){
   if(b.action==='deny')return responseToClient(a,{error:'access_denied'});
   if(b.action!=='approve'||a.prompt==='login'||a.prompt==='none')return errorPage(400);
   const m=overview.memberships.find(m=>m.client_id===a.client.id&&m.audience===a.client.audience&&m.tenant===a.tenant&&m.resource===a.resource&&m.active===true&&a.scopes.every(s=>m.allowed.includes(s)));
   if(!m)return responseToClient(a,{error:'access_denied'});
   const args={anchor,clientId:a.client.id,audience:a.client.audience,tenant:a.tenant,resource:a.resource,scopes:a.scopes,challenge:a.challenge,redirectUri:a.redirectUri,oidcNonce:a.oidcNonce};
   // Persist explicit consent only when necessary; an existing narrower grant
   // must not be expanded silently, and repeat approval need not revoke sessions.
   if(!a.scopes.every(s=>m.consented.includes(s)))await call('consent',args);
   const code=await call('authorize',args);
   if(!TOKEN.test(code.code))return errorPage(503);
   return responseToClient(a,{code:code.code});
  }
  if(b.action==='logout'){await call('logout',{anchor});return redirect('/',cookieFor('',0));}
  if(b.action==='revoke'){await call('revoke',{anchor,clientId:b.clientId});return redirect('/');}
  if(b.action==='revoke-others'||b.action==='revoke-all'){await call(b.action,{bearer:cookie,password:b.password});return redirect('/',b.action==='revoke-all'?cookieFor('',0):undefined);}
  return errorPage(400);
 }catch(e){return errorPage(e?.status===401||e?.status===403?403:503);}
}
