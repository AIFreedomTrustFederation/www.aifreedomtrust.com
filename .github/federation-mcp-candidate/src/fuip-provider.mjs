// Server-only FUIP HTTP/DO adapter. Disabled unless explicitly commissioned.
// This is a JSON application-grant API, not an OIDC discovery or SSO claim.
import { FuipGrantStore } from './fuip-grants.mjs';
import { pruneFuipRetention } from './fuip-retention.mjs';
import { PolicyError, sha256Hex, constantTimeEqual, json } from './policy.mjs';
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const id=v=>typeof v==='string'&&ID.test(v);
const scopes=v=>Array.isArray(v)&&v.length<=32&&v.every(s=>typeof s==='string')&&new Set(v).size===v.length;
const deny=()=>new PolicyError(403,'fuip_denied','authorization denied');
const unavailable=()=>new PolicyError(503,'fuip_unavailable','identity provider unavailable');
const ISSUER='https://identity.aifreedomtrust.com';
const ROLES=Object.freeze({
 'aift-cloud':{member:['cloud:workspace:read','cloud:workspace:create','cloud:storage:read','cloud:storage:write'],operator:['cloud:workspace:read','cloud:compute:inspect','cloud:deployments:inspect','cloud:logs:read'],administrator:['cloud:members:manage','cloud:policy:manage','cloud:sessions:revoke']},
 'aift-booksmith':{member:['booksmith:read','booksmith:write','booksmith:export'],operator:['booksmith:read','booksmith:publish:review'],administrator:['booksmith:members:manage','booksmith:policy:manage']}
});
export function providerConfig(env){
 if(env.FUIP_ENABLED!=='true')return null;
 try{
  const clients=JSON.parse(env.FUIP_CLIENTS_JSON||'[]');
  const enabled=JSON.parse(env.FUIP_ENABLED_AUDIENCES_JSON||'[]');
  if(!Array.isArray(clients)||!clients.length||clients.length>20||!Array.isArray(enabled)||!enabled.length||new Set(enabled).size!==enabled.length||enabled.some(a=>!Object.hasOwn(ROLES,a)))return null;
  if(new Set(clients.map(c=>c.id)).size!==clients.length||new Set(clients.map(c=>c.resource_server)).size!==clients.length)return null;
  for(const c of clients){
   if(!id(c.id)||!enabled.includes(c.audience)||!id(c.resource_server)||!Array.isArray(c.redirect_uris)||!c.redirect_uris.length||c.redirect_uris.length>10||!TOKEN.test(c.client_secret||'')||!TOKEN.test(c.resource_secret||''))return null;
   for(const uri of c.redirect_uris){const u=new URL(uri);if(u.protocol!=='https:'||u.username||u.password||u.hash||u.href!==uri)return null;}
  }
  if(!TOKEN.test(env.FUIP_MEMBERSHIP_ADMIN_SECRET||''))return null;
  const secrets=[env.FUIP_MEMBERSHIP_ADMIN_SECRET,...clients.flatMap(c=>[c.client_secret,c.resource_secret])];
  if(new Set(secrets).size!==secrets.length)return null;
  const booksmithClient=env.FUIP_BOOKSMITH_BFF_ENABLED==='true'&&env.FUIP_BROWSER_ENABLED==='true'&&env.FUIP_OIDC_ENABLED==='true'&&TOKEN.test(env.FUIP_BOOKSMITH_SESSION_KEY||'')&&!secrets.includes(env.FUIP_BOOKSMITH_SESSION_KEY)
    ?clients.find(c=>c.id===env.FUIP_BOOKSMITH_CLIENT_ID&&c.audience==='aift-booksmith'&&c.redirect_uris.some(uri=>uri==='https://booksmith.aifreedomtrust.com/federation/booksmith/callback')):null;
  return {clients,booksmithClient,admin:env.FUIP_MEMBERSHIP_ADMIN_SECRET,registry:{schema:'aift.fuip.authorization.v1',issuer:ISSUER,status:'active',issuer_commissioned:true,applications:enabled.map(a=>({audience:a,enabled:true,roles:ROLES[a]}))}};
 }catch{return null;}
}
const match=(provided,expected)=>typeof provided==='string'&&TOKEN.test(provided)&&constantTimeEqual(provided,expected);
export async function fuipHttp(request,env,call,verifyLogin){
 const config=providerConfig(env),url=new URL(request.url);
 if(!config||url.origin!==ISSUER)throw unavailable();
 if(request.method!=='POST')throw new PolicyError(405,'method_not_allowed','use POST');
 const action=url.pathname.slice('/identity/v1/'.length);
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new PolicyError(415,'invalid_content_type','JSON required');
 const reader=request.body?.getReader();
 if(!reader)throw deny();
 const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();throw new PolicyError(413,'body_too_large','request body exceeds 8192 bytes');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 let body;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new PolicyError(400,'invalid_json','invalid JSON');}
 if(!body||typeof body!=='object'||Array.isArray(body))throw deny();
 const bearer=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')||'')?.[1]||'';
 if(action==='login'){
  await verifyLogin(body);
  return json(await call('login',{username:body.username,password:body.password}));
 }
 if(action==='membership'){
  if(!match(bearer,config.admin))throw deny();
  return json(await call('membership',{subject:body.subject,clientId:body.clientId,tenant:body.tenant,resource:body.resource,role:body.role,allowed:body.allowed,active:body.active}));
 }
 if(action==='exchange'||action==='refresh'){
  const client=config.clients.find(c=>c.id===body.clientId);
  if(!client||!match(bearer,client.client_secret))throw deny();
  return json(await call(action,{clientId:client.id,code:body.code,redirectUri:body.redirectUri,verifier:body.verifier,refreshToken:body.refreshToken}));
 }
 if(action==='introspect'){
  const client=config.clients.find(c=>c.resource_server===body.resourceServerId);
  if(!client||!match(bearer,client.resource_secret))throw deny();
  return json(await call('introspect',{token:body.token,resourceServerId:client.resource_server,audience:client.audience}));
 }
 if(!bearer)throw deny();
 if(action==='revoke-all'||action==='revoke-others')return json(await call(action,{bearer,password:body.password}));
 if(!['consent','authorize','revoke','logout','memberships','overview'].includes(action))throw new PolicyError(404,'not_found','unknown identity action');
 // Only hash the presented actual credential; never trust a claimed anchor hash.
 const anchor=await sha256Hex(bearer);
 return json(await call(action,{anchor,clientId:body.clientId,audience:body.audience,tenant:body.tenant,resource:body.resource,scopes:body.scopes,challenge:body.challenge,redirectUri:body.redirectUri}));
}
export class FuipProvider{
 constructor(storage,accounts,config){
  this.storage=storage;this.sql=storage.sql;this.accounts=accounts;this.config=config;
  this.sql.exec(`CREATE TABLE IF NOT EXISTS fuip_memberships_v1(
   account_id TEXT NOT NULL,client_id TEXT NOT NULL,audience TEXT NOT NULL,tenant TEXT NOT NULL,resource TEXT NOT NULL,
   role TEXT NOT NULL,allowed TEXT NOT NULL,consented TEXT NOT NULL,active INTEGER NOT NULL,
   PRIMARY KEY(account_id,client_id,tenant,resource))`);
  this.grants=new FuipGrantStore(storage,{registry:config.registry,clients:config.clients,clock:accounts.clock,readMembership:({subject,client_id,audience,tenant,resource})=>{
   const row=this.sql.exec('SELECT * FROM fuip_memberships_v1 WHERE account_id=? AND client_id=? AND audience=? AND tenant=? AND resource=?',subject,client_id,audience,tenant,resource).toArray()[0];
   return row?{active:row.active===1,subject,audience,tenant,resource,resource_tenant:tenant,role:row.role,allowed_scopes:JSON.parse(row.allowed),consented_scopes:JSON.parse(row.consented)}:null;
  }});
 }
 _client(clientId){const c=this.config.clients.find(x=>x.id===clientId);if(!c)throw deny();return c;}
 _anchor(hash){const a=this.grants._anchor(hash,this.accounts.clock());if(!a)throw deny();return a;}
 _clear(subject,audience){for(const t of ['fuip_grants_v1','fuip_refresh_v1','fuip_replay_v1'])this.sql.exec(`DELETE FROM ${t} WHERE account_id=? AND audience=?`,subject,audience);}
 async dispatch(action,args,ip){
  pruneFuipRetention(this.sql,this.accounts.clock());
  this.accounts._takeClientSlot('fuip',ip,120,60000);
  if(action==='login')return this.accounts.login({username:args.username,password:args.password},ip,true);
  if(action==='revoke-all'||action==='revoke-others')return this.accounts.revokeSessions(args.bearer,{password:args.password,includeCurrent:action==='revoke-all'},'aift-identity');
  if(action==='revoke-token')return this.grants.revokeToken(args);
  if(action==='booksmith-resource'){
   const c=this.config.booksmithClient;
   if(!c)throw deny();
   const g=await this.grants.introspect({token:args.access,resourceServerId:c.resource_server,audience:'aift-booksmith',internalAccount:true});
   if(g.active!==true||g.subject!==args.subject||g.client_id!==c.id||g.tenant!=='self'||g.resource!=='workspace'||g.scopes.length!==1||g.scopes[0]!=='booksmith:read')throw deny();
   return {accountId:g.account_id,scopes:['booksmith:read']};
  }
  if(action==='exchange')return this.grants.exchange(args);
  if(action==='refresh')return this.grants.refresh(args);
  if(action==='introspect')return this.grants.introspect(args);
  if(action==='authorize'){
   const c=this._client(args.clientId);
   return this.grants.issueCode({identitySessionHash:args.anchor,clientId:c.id,audience:c.audience,tenant:args.tenant,resource:args.resource,scopes:args.scopes,challenge:args.challenge,redirectUri:args.redirectUri,oidcNonce:args.oidcNonce});
  }
  return this.storage.transactionSync(()=>{
   if(action==='membership'){
    const c=this._client(args.clientId),roles=ROLES[c.audience];
    if(!id(args.subject)||!id(args.tenant)||!id(args.resource)||!Object.hasOwn(roles,args.role)||!scopes(args.allowed)||!args.allowed.every(s=>roles[args.role].includes(s))||typeof args.active!=='boolean')throw deny();
    const account=this.sql.exec('SELECT id FROM accounts_v1 WHERE id=? AND deleted_at IS NULL AND email_verified_at IS NOT NULL',args.subject).toArray()[0];
    if(!account)throw deny();
    const count=this.sql.exec('SELECT count(*) AS n FROM fuip_memberships_v1 WHERE account_id=?',args.subject).toArray()[0];
    const old=this.sql.exec('SELECT account_id FROM fuip_memberships_v1 WHERE account_id=? AND client_id=? AND tenant=? AND resource=?',args.subject,c.id,args.tenant,args.resource).toArray()[0];
    if(!old&&Number(count.n)>=128)throw deny();
    this.sql.exec(`INSERT INTO fuip_memberships_v1 VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(account_id,client_id,tenant,resource) DO UPDATE SET role=excluded.role,allowed=excluded.allowed,consented='[]',active=excluded.active`,args.subject,c.id,c.audience,args.tenant,args.resource,args.role,JSON.stringify(args.allowed),'[]',Number(args.active));
    this._clear(args.subject,c.audience);
    return {updated:true};
   }
   const a=this._anchor(args.anchor);
   if(action==='memberships'||action==='overview'){
    const memberships=this.sql.exec('SELECT client_id,audience,tenant,resource,role,allowed,consented,active FROM fuip_memberships_v1 WHERE account_id=? ORDER BY audience,client_id,tenant,resource',a.account_id).toArray().map(r=>({...r,allowed:JSON.parse(r.allowed),consented:JSON.parse(r.consented),active:r.active===1}));
    if(action==='memberships')return {memberships};
    const now=this.accounts.clock();
    const profile=this.sql.exec('SELECT username,email_verified_at FROM accounts_v1 WHERE id=? AND deleted_at IS NULL',a.account_id).toArray()[0];
    if(!profile)throw deny();
    const activeCount=Number(this.sql.exec('SELECT count(*) AS n FROM tokens_v1 WHERE account_id=? AND revoked_at IS NULL AND expires_ms>?',a.account_id,now).toArray()[0].n);
    const sessions=this.sql.exec('SELECT token_hash,audience,created_at,expires_ms FROM tokens_v1 WHERE account_id=? AND revoked_at IS NULL AND expires_ms>? ORDER BY created_at DESC,token_hash LIMIT 100',a.account_id,now).toArray().map(row=>({current:row.token_hash===args.anchor,audience:row.audience,createdAt:row.created_at,expiresAt:new Date(row.expires_ms).toISOString()}));
    return {profile:{username:profile.username,emailVerified:!!profile.email_verified_at},memberships,activeCount,sessions,truncated:activeCount>sessions.length};
   }
   if(action==='logout'){
    this.sql.exec('UPDATE tokens_v1 SET revoked_at=? WHERE token_hash=?',new Date(this.accounts.clock()).toISOString(),args.anchor);
    for(const t of ['fuip_grants_v1','fuip_refresh_v1'])this.sql.exec(`DELETE FROM ${t} WHERE anchor_hash=?`,args.anchor);
    return {revoked:true};
   }
   if(action==='revoke'){
    const c=this._client(args.clientId);
    this.sql.exec("UPDATE fuip_memberships_v1 SET consented='[]' WHERE account_id=? AND audience=?",a.account_id,c.audience);
    this._clear(a.account_id,c.audience);return {revoked:true};
   }
   if(action==='consent'){
    const c=this._client(args.clientId);
    const row=this.sql.exec('SELECT allowed FROM fuip_memberships_v1 WHERE account_id=? AND client_id=? AND tenant=? AND resource=? AND active=1',a.account_id,c.id,args.tenant,args.resource).toArray()[0];
    if(!row||!scopes(args.scopes)||!args.scopes.every(s=>JSON.parse(row.allowed).includes(s)))throw deny();
    this.sql.exec('UPDATE fuip_memberships_v1 SET consented=? WHERE account_id=? AND client_id=? AND tenant=? AND resource=?',JSON.stringify(args.scopes),a.account_id,c.id,args.tenant,args.resource);
    this._clear(a.account_id,c.audience);return {consented:true};
   }
   throw deny();
  });
 }
}
