import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {AccountsLogic} from '../src/accounts.mjs';
import {TestEmailSender} from '../src/email.mjs';
import {FuipProvider,providerConfig,fuipHttp} from '../src/fuip-provider.mjs';
import {fuipBrowser,IDENTITY_ORIGIN} from '../src/fuip-browser.mjs';
import {runFederationRp} from '../src/fuip-rp.mjs';
import {randomToken} from '../src/policy.mjs';
test('two relying parties reuse real identity anchor, exchange signed codes, isolate and revoke resources',async()=>{
 const db=new DatabaseSync(':memory:');
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]};}},transactionSync(fn){db.exec('BEGIN');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}};
 try{
  const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
  const jwk={...await crypto.subtle.exportKey('jwk',keys.privateKey),kid:'fixture-rp',alg:'RS256'};
  const make=(id,audience,origin,path,scope,resource)=>({enabled:true,title:id,origin,path,redirectUri:origin+path+'/callback',clientId:id,clientSecret:randomToken(),resourceServerId:id+'-api',resourceSecret:randomToken(),sessionKey:randomToken(),audience,tenant:'self',resource,scope});
  const books=make('books-web','aift-booksmith','https://booksmith.aifreedomtrust.com','/federation/booksmith','booksmith:read','workspace');
  const cloud=make('cloud-web','aift-cloud','https://vps.aifreedomtrust.com','/cloud/federation','cloud:workspace:read','preview');
  const clients=[books,cloud].map(c=>({id:c.clientId,audience:c.audience,resource_server:c.resourceServerId,redirect_uris:[c.redirectUri],client_secret:c.clientSecret,resource_secret:c.resourceSecret}));
  const env={FUIP_ENABLED:'true',FUIP_BROWSER_ENABLED:'true',FUIP_OIDC_ENABLED:'true',FUIP_OIDC_SIGNING_JWK:JSON.stringify(jwk),FUIP_CLIENTS_JSON:JSON.stringify(clients),FUIP_ENABLED_AUDIENCES_JSON:JSON.stringify([books.audience,cloud.audience]),FUIP_MEMBERSHIP_ADMIN_SECRET:randomToken(),FUIP_BOOKSMITH_BFF_ENABLED:'true',FUIP_BOOKSMITH_CLIENT_ID:books.clientId,FUIP_BOOKSMITH_SESSION_KEY:books.sessionKey,TURNSTILE_MODE:'disabled'};
  const mail=new TestEmailSender(),password='fixture-strong-password';
  const accounts=new AccountsLogic(storage,{emailSender:mail,emailBaseUrl:'https://mail.example.test',iterations:100000});
  await accounts.register({username:'rp-alice',password,email:'rp@example.test'},'203.0.113.9');
  await accounts.verifyEmail({token:new URL(mail.latest('rp@example.test').url).hash.split('=')[1]});
  const legacy=await accounts.login({username:'rp-alice',password});
  const provider=new FuipProvider(storage,accounts,providerConfig(env));
  const call=(action,args)=>provider.dispatch(action,args,'203.0.113.9');
  for(const c of [books,cloud])await call('membership',{subject:legacy.accountId,clientId:c.clientId,tenant:c.tenant,resource:c.resource,role:'member',allowed:[c.scope],active:true});
  let logins=0;const verify=async()=>{logins++;};
  const issuer=req=>new URL(req.url).pathname.startsWith('/identity/v1/')?fuipHttp(req,env,call,verify):fuipBrowser(req,env,call,verify);
  const cookies=r=>r.headers.getSetCookie().map(s=>s.split(';')[0]);
  const get=(url,cookie='')=>new Request(url,{headers:cookie?{cookie}:{}});
  const post=(url,body,origin,cookie='')=>new Request(url,{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded',...(cookie?{cookie}:{})},body:new URLSearchParams(body)});
  const accesses=new Map();
  const network=async req=>{const path=new URL(req.url).pathname;const code=path==='/oauth/token'?new URLSearchParams(await req.clone().text()).get('code'):null;const response=await issuer(req);if(code&&response.ok)accesses.set(code,(await response.clone().json()).access_token);return response;};
  const read=c=>async ({access,subject,grant})=>{
   assert.equal(grant.audience,c.audience);
   if(c===books){assert.deepEqual(await call('booksmith-resource',{access,subject}),{accountId:legacy.accountId,scopes:['booksmith:read']});return ['Private library fixture'];}
   return ['Read-only cloud preview'];
  };
  const rp=(c,req)=>runFederationRp(req,c,network,read(c));
  let identityCookie='';
  async function signIn(c){
   const start=await rp(c,post(c.origin+c.path,{action:'start'},c.origin));assert.equal(start.status,303);
   const pending=cookies(start)[0],authUrl=start.headers.get('location');assert.match(pending,/__Host-/);
   const params=Object.fromEntries(new URL(authUrl).searchParams);
   if(!identityCookie){
    const login=await issuer(get(authUrl));assert.match(await login.text(),/Sign in/);
    const rejected=await issuer(post(IDENTITY_ORIGIN+'/oauth/authorize',{...params,action:'login',username:'rp-alice',password:'wrong-fixture-password'},IDENTITY_ORIGIN));
    assert.equal(rejected.status,403);assert.equal(rejected.headers.get('set-cookie'),null);
    const retry=await rejected.text();assert.match(retry,/<form method="post" action="\/oauth\/authorize">/);assert.match(retry,/role="alert"/);assert.match(retry,/<title>Sign-in not accepted/);assert.match(retry,/id="signin-error"/);assert.match(retry,/aria-describedby="signin-error"/);assert.ok(retry.includes(params.state));assert.ok(retry.includes(params.code_challenge));assert.ok(!retry.includes('wrong-fixture-password'));
    const signed=await issuer(post(IDENTITY_ORIGIN+'/oauth/authorize',{...params,action:'login',username:'rp-alice',password},IDENTITY_ORIGIN));
    assert.equal(signed.status,303);identityCookie=cookies(signed)[0];
   }
   const consent=await issuer(get(authUrl,identityCookie));assert.equal(consent.status,200);assert.match(await consent.text(),/Allow requested access/);
   const approved=await issuer(post(IDENTITY_ORIGIN+'/oauth/authorize',{...params,action:'approve'},IDENTITY_ORIGIN,identityCookie));
   const callback=approved.headers.get('location');assert.ok(callback.startsWith(c.redirectUri));
   const tampered=new URL(callback);tampered.searchParams.set('state',randomToken());
   assert.equal((await rp(c,get(tampered.href,pending))).status,503);
   const result=await rp(c,get(callback,pending));assert.equal(result.status,303);
   const session=cookies(result).find(v=>v.includes('_federation='));
   assert.ok(session);const raw=accesses.get(new URL(callback).searchParams.get('code'));assert.ok(raw);assert.equal(session.includes(raw),false);
   const view=await rp(c,get(c.origin+c.path,session));assert.equal(view.status,200);const html=await view.text();assert.match(html,/Federation identity verified/);assert.equal(html.includes(raw),false);
   return {session,raw};
  }
  const b=await signIn(books),c=await signIn(cloud);assert.equal(logins,2);
  const rootRejected=await issuer(post(IDENTITY_ORIGIN+'/',{action:'login',username:'rp-alice',password:'wrong-root-fixture-password'},IDENTITY_ORIGIN));
  assert.equal(rootRejected.status,403);assert.equal(rootRejected.headers.get('set-cookie'),null);
  const rootRetry=await rootRejected.text();assert.match(rootRetry,/<form method="post" action="\/">/);assert.match(rootRetry,/<title>Sign-in not accepted/);assert.match(rootRetry,/role="alert"/);assert.match(rootRetry,/aria-describedby="signin-error"/);assert.ok(!rootRetry.includes('wrong-root-fixture-password'));
  assert.notEqual(b.session,c.session);
  assert.equal((await rp(books,get(books.origin+books.path,c.session))).status,200);
  await assert.rejects(()=>call('booksmith-resource',{access:c.raw,subject:randomToken()}));
  const out=await rp(books,post(books.origin+books.path,{action:'logout'},books.origin,b.session));assert.equal(out.status,303);
  assert.equal((await rp(books,get(books.origin+books.path,b.session))).status,503);
  assert.equal((await rp(cloud,get(cloud.origin+cloud.path,c.session))).status,200);
  await issuer(post(IDENTITY_ORIGIN+'/',{action:'revoke-all',password},IDENTITY_ORIGIN,identityCookie));
  assert.equal((await rp(cloud,get(cloud.origin+cloud.path,c.session))).status,503);
 }finally{db.close();}
});

test('Booksmith BFF requires the exact registered HTTPS callback',()=>{
 const exact='https://booksmith.aifreedomtrust.com/federation/booksmith/callback';
 const client={id:'books-web',audience:'aift-booksmith',resource_server:'books-api',client_secret:randomToken(),resource_secret:randomToken()};
 const env={FUIP_ENABLED:'true',FUIP_BROWSER_ENABLED:'true',FUIP_OIDC_ENABLED:'true',FUIP_BOOKSMITH_BFF_ENABLED:'true',FUIP_BOOKSMITH_CLIENT_ID:client.id,FUIP_BOOKSMITH_SESSION_KEY:randomToken(),FUIP_MEMBERSHIP_ADMIN_SECRET:randomToken(),FUIP_ENABLED_AUDIENCES_JSON:JSON.stringify([client.audience])};
 const config=redirect_uris=>providerConfig({...env,FUIP_CLIENTS_JSON:JSON.stringify([{...client,redirect_uris}])});
 assert.equal(config([exact]).booksmithClient.id,client.id);
 assert.equal(config([exact+'/other',exact]).booksmithClient.id,client.id);
 for(const uri of [exact+'/',exact+'/other',exact+'?extra=1','https://booksmith.aifreedomtrust.com/other','https://booksmith.aifreedomtrust.com.evil.example/federation/booksmith/callback']){
  const candidate=config([uri]);
  assert.ok(candidate,'valid HTTPS client configuration');
  assert.ok(!candidate.booksmithClient,'near-miss callback must not enable BFF');
 }
 assert.equal(config([exact.replace('https:','http:')]),null);
});
