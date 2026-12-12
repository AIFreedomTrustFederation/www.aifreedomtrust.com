// FUIP provider-side persistence candidate. Not wired to HTTP or account login.
// Only trusted server code may supply registry, registered clients, membership,
// identity anchor and authenticated resource-server identifiers. Never pass
// caller JSON directly to these methods. No new accounts or password store.
import { PolicyError, sha256Hex, randomToken, b64urlEncode } from './policy.mjs';
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const exact = v => typeof v === 'string' && ID.test(v);
const list = v => Array.isArray(v) && v.length > 0 && v.length <= 32 &&
  v.every(s => typeof s === 'string') && new Set(v).size === v.length;
const denied = () => new PolicyError(403, 'fuip_denied', 'authorization denied');
const invalid = () => new PolicyError(400, 'invalid_grant', 'authorization grant invalid');
const CODE_MS = 60_000, ACCESS_MS = 300_000, MAX_ROWS = 128;

export class FuipGrantStore {
  constructor(storage, { registry, clients, readMembership, clock = Date.now } = {}) {
    this.storage = storage;
    this.sql = storage.sql;
    this.registry = registry;
    this.clients = clients;
    this.readMembership = readMembership;
    this.clock = clock;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS fuip_grants_v1 (
      token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('code','access')),
      account_id TEXT NOT NULL, anchor_hash TEXT NOT NULL, audience TEXT NOT NULL,
      client_id TEXT NOT NULL, data TEXT NOT NULL, expires_ms INTEGER NOT NULL)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS fuip_grants_account_v1 ON fuip_grants_v1(account_id,audience)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS fuip_grants_expiry_v1 ON fuip_grants_v1(expires_ms)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS fuip_replay_v1 (
      token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, audience TEXT NOT NULL,
      client_id TEXT NOT NULL, data TEXT NOT NULL, expires_ms INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS fuip_refresh_v1 (
      token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, anchor_hash TEXT NOT NULL,
      audience TEXT NOT NULL, client_id TEXT NOT NULL, data TEXT NOT NULL,
      expires_ms INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS fuip_refresh_account_v1 ON fuip_refresh_v1(account_id,audience)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS fuip_replay_account_v1 ON fuip_replay_v1(account_id,audience)');
    // Stable opaque subject per account and audience; never expose the internal account id.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS fuip_subjects_v1 (
      account_id TEXT NOT NULL, audience TEXT NOT NULL, subject TEXT NOT NULL UNIQUE,
      PRIMARY KEY(account_id,audience))`);
  }

  _client(clientId, audience) {
    if (this.registry?.schema !== 'aift.fuip.authorization.v1' ||
        this.registry.status !== 'active' || this.registry.issuer_commissioned !== true ||
        !Array.isArray(this.registry.applications) || !Array.isArray(this.clients) ||
        !exact(clientId) || !exact(audience) || audience === 'aift-mcp') return null;
    const apps = this.registry.applications.filter(a => a.audience === audience && a.enabled === true);
    const clients = this.clients.filter(c => c.id === clientId && c.audience === audience);
    if (apps.length !== 1 || clients.length !== 1) return null;
    const client = clients[0];
    if (!exact(client.resource_server) || !Array.isArray(client.redirect_uris)) return null;
    return { app: apps[0], client };
  }

  _anchor(hash, now) {
    if (typeof hash !== 'string' || !HASH.test(hash)) return null;
    // Existing account store is the authority. A legacy Booksmith token is not
    // an identity anchor. Future canonical authentication must issue a separate
    // aift-identity anchor in tokens_v1 after approved authentication.
    return this.sql.exec(
      `SELECT t.account_id,t.expires_ms,t.created_at FROM tokens_v1 t JOIN accounts_v1 a ON a.id=t.account_id
       WHERE t.token_hash=? AND t.audience='aift-identity' AND t.hash_alg='sha256'
         AND t.revoked_at IS NULL AND t.expires_ms>? AND a.deleted_at IS NULL
         AND a.email IS NOT NULL AND a.email_verified_at IS NOT NULL`, hash, now).toArray()[0] ?? null;
  }

  _membership(data, role) {
    const c = this._client(data.client_id, data.audience);
    if (!c || !exact(data.subject) || !exact(data.tenant) || !exact(data.resource) || !list(data.scopes) ||
        typeof this.readMembership !== 'function') return null;
    const m = this.readMembership({subject:data.subject,audience:data.audience,tenant:data.tenant,resource:data.resource,client_id:data.client_id});
    if (!m || m.active !== true || m.subject !== data.subject || m.audience !== data.audience ||
        m.tenant !== data.tenant || m.resource !== data.resource || m.resource_tenant !== data.tenant ||
        (role !== undefined && m.role !== role) || !c.app.roles || !Object.hasOwn(c.app.roles, m.role) ||
        !list(m.allowed_scopes) || !list(m.consented_scopes) ||
        !data.scopes.every(s => c.app.roles[m.role].includes(s) && m.allowed_scopes.includes(s) && m.consented_scopes.includes(s))) return null;
    return {role:m.role,client:c.client};
  }

  async issueCode({identitySessionHash, clientId, audience, redirectUri, tenant, resource, scopes, challenge, oidcNonce}) {
    const c = this._client(clientId,audience);
    if (!c || typeof redirectUri !== 'string' || !c.client.redirect_uris.includes(redirectUri) ||
        typeof challenge !== 'string' || !TOKEN.test(challenge) || (oidcNonce!==undefined&&(typeof oidcNonce!=='string'||!/^[A-Za-z0-9._~-]{22,256}$/.test(oidcNonce)))) throw denied();
    const code = randomToken(), hash = await sha256Hex(code);
    return this.storage.transactionSync(() => {
      const now = this.clock(), anchor = this._anchor(identitySessionHash,now);
      if (!anchor) throw denied();
      const data = {subject:anchor.account_id,client_id:clientId,audience,tenant,resource,scopes,redirect_uri:redirectUri,challenge};
      const membership = this._membership(data);
      if (!membership) throw denied();
      this.sql.exec('DELETE FROM fuip_grants_v1 WHERE expires_ms<=?',now);
      this.sql.exec('DELETE FROM fuip_replay_v1 WHERE expires_ms<=?',now);
      this.sql.exec('DELETE FROM fuip_refresh_v1 WHERE expires_ms<=?',now);
      const count = this.sql.exec('SELECT count(*) AS n FROM fuip_grants_v1 WHERE account_id=?',anchor.account_id).toArray()[0];
      if (!count || Number(count.n)>=MAX_ROWS) throw denied();
      data.role=membership.role;
      if(oidcNonce!==undefined)data.oidc_nonce=oidcNonce;
      const expires=Math.min(now+CODE_MS,anchor.expires_ms);
      this.sql.exec('INSERT INTO fuip_grants_v1 VALUES (?,?,?,?,?,?,?,?)',hash,'code',anchor.account_id,identitySessionHash,audience,clientId,JSON.stringify(data),expires);
      return {code,expires_at_ms:expires};
    });
  }

  _revokeFamily(accountId,audience,family) {
    for(const table of ['fuip_grants_v1','fuip_refresh_v1','fuip_replay_v1'])
      this.sql.exec(`DELETE FROM ${table} WHERE account_id=? AND audience=? AND json_extract(data,'$.session_id')=?`,accountId,audience,family);
  }

  _mint(row,data,anchor,now,token,tokenHash,refresh,refreshHash) {
    const expires=Math.min(now+ACCESS_MS,anchor.expires_ms);
    if(expires-now<1000) throw invalid();
    data.issued_at=Math.floor(now/1000); data.grant_id=randomToken();
    const count=this.sql.exec('SELECT count(*) AS n FROM fuip_refresh_v1 WHERE account_id=?',row.account_id).toArray()[0];
    if(!count||Number(count.n)>=2048) throw denied();
    this.sql.exec('INSERT INTO fuip_grants_v1 VALUES (?,?,?,?,?,?,?,?)',tokenHash,'access',row.account_id,row.anchor_hash,row.audience,row.client_id,JSON.stringify(data),expires);
    this.sql.exec('INSERT INTO fuip_refresh_v1 VALUES (?,?,?,?,?,?,?,0)',refreshHash,row.account_id,row.anchor_hash,row.audience,row.client_id,JSON.stringify(data),anchor.expires_ms);
    return {access_token:token,refresh_token:refresh,token_type:'Bearer',audience:row.audience,expires_in:Math.floor((expires-now)/1000),scope:[...(data.oidc===true?['openid']:[]),...data.scopes].join(' ')};
  }

  async exchange({code,clientId,redirectUri,verifier,allowOidc=false}) {
    if (typeof code !== 'string' || !TOKEN.test(code) || typeof verifier !== 'string' || !VERIFIER.test(verifier)) throw invalid();
    const hash=await sha256Hex(code);
    const challenge=b64urlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    const token=randomToken(), tokenHash=await sha256Hex(token), refresh=randomToken(), refreshHash=await sha256Hex(refresh);
    const result=this.storage.transactionSync(() => {
      const now=this.clock();
      const replay=this.sql.exec('SELECT * FROM fuip_replay_v1 WHERE token_hash=?',hash).toArray()[0];
      if(replay&&replay.expires_ms>now&&replay.client_id===clientId){
        const d=JSON.parse(replay.data);
        if(d.challenge===challenge&&d.redirect_uri===redirectUri)this._revokeFamily(replay.account_id,replay.audience,d.session_id);
        return null;
      }
      const row=this.sql.exec("SELECT * FROM fuip_grants_v1 WHERE token_hash=? AND kind='code'",hash).toArray()[0];
      if (!row || row.expires_ms<=now || row.client_id!==clientId) throw invalid();
      const data=JSON.parse(row.data), anchor=this._anchor(row.anchor_hash,now);
      if (!anchor || anchor.account_id!==row.account_id || data.subject!==row.account_id ||
          data.client_id!==row.client_id || data.audience!==row.audience ||
          data.redirect_uri!==redirectUri || data.challenge!==challenge) throw invalid();
      const membership=this._membership(data,data.role);
      if (!membership || !membership.client.redirect_uris.includes(redirectUri) || (data.oidc_nonce!==undefined&&allowOidc!==true)) throw invalid();
      data.session_id=randomToken();
      this.sql.exec("DELETE FROM fuip_grants_v1 WHERE token_hash=? AND kind='code'",hash);
      this.sql.exec('INSERT INTO fuip_replay_v1 VALUES (?,?,?,?,?,?)',hash,row.account_id,row.audience,row.client_id,JSON.stringify({challenge,redirect_uri:redirectUri,session_id:data.session_id}),anchor.expires_ms);
      delete data.challenge; delete data.redirect_uri;
      const nonce=data.oidc_nonce;delete data.oidc_nonce;
      if(nonce!==undefined)data.oidc=true;
      const minted=this._mint(row,data,anchor,now,token,tokenHash,refresh,refreshHash);
      if(nonce!==undefined){
        const subject=this._pairwise(row.account_id,row.audience),authTime=Math.floor(Date.parse(anchor.created_at)/1000);
        if(!subject||!Number.isSafeInteger(authTime)||authTime>Math.floor(now/1000))throw invalid();
        minted.oidc_claims={issuer:this.registry.issuer,subject,client_id:row.client_id,nonce,auth_time:authTime,issued_at:Math.floor(now/1000),expires_at:Math.floor(Math.min(now+ACCESS_MS,anchor.expires_ms)/1000)};
      }
      return minted;
    });
    if(!result)throw invalid(); // revoke commits before reporting replay
    return result;
  }

  async refresh({refreshToken,clientId}) {
    if(typeof refreshToken!=='string'||!TOKEN.test(refreshToken))throw invalid();
    const hash=await sha256Hex(refreshToken), token=randomToken(), tokenHash=await sha256Hex(token), refresh=randomToken(), refreshHash=await sha256Hex(refresh);
    const result=this.storage.transactionSync(()=>{
      const now=this.clock(),row=this.sql.exec('SELECT * FROM fuip_refresh_v1 WHERE token_hash=?',hash).toArray()[0];
      if(!row||row.client_id!==clientId||row.expires_ms<=now)throw invalid();
      const data=JSON.parse(row.data);
      if(row.used===1){this._revokeFamily(row.account_id,row.audience,data.session_id);return null;}
      const anchor=this._anchor(row.anchor_hash,now);
      if(!anchor||anchor.account_id!==row.account_id||data.subject!==row.account_id||data.client_id!==row.client_id||data.audience!==row.audience||!this._membership(data,data.role))throw invalid();
      this.sql.exec('UPDATE fuip_refresh_v1 SET used=1 WHERE token_hash=?',hash);
      this.sql.exec("DELETE FROM fuip_grants_v1 WHERE account_id=? AND audience=? AND kind='access' AND json_extract(data,'$.session_id')=?",row.account_id,row.audience,data.session_id);
      return this._mint(row,data,anchor,now,token,tokenHash,refresh,refreshHash);
    });
    if(!result)throw invalid();
    return result;
  }

  _pairwise(accountId,audience){
      let pair=this.sql.exec('SELECT subject FROM fuip_subjects_v1 WHERE account_id=? AND audience=?',accountId,audience).toArray()[0];
      if(!pair){
        this.sql.exec('INSERT INTO fuip_subjects_v1(account_id,audience,subject) VALUES (?,?,?)',accountId,audience,randomToken());
        pair=this.sql.exec('SELECT subject FROM fuip_subjects_v1 WHERE account_id=? AND audience=?',accountId,audience).toArray()[0];
      }
      return pair&&TOKEN.test(pair.subject)?pair.subject:null;

  }

  // resourceServerId must be supplied by a separately authenticated service
  // channel. This module is not itself client authentication or an HTTP handler.
  async introspect({token,resourceServerId,audience,internalAccount=false}) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return {active:false};
    const hash=await sha256Hex(token);
    return this.storage.transactionSync(() => {
      const now=this.clock();
      const row=this.sql.exec("SELECT * FROM fuip_grants_v1 WHERE token_hash=? AND kind='access'",hash).toArray()[0];
      if (!row || row.audience!==audience || row.expires_ms<=now) return {active:false};
      const data=JSON.parse(row.data), anchor=this._anchor(row.anchor_hash,now);
      if (!anchor || anchor.account_id!==row.account_id || data.subject!==row.account_id ||
          data.client_id!==row.client_id || data.audience!==row.audience) return {active:false};
      const membership=this._membership(data,data.role);
      if (!membership || membership.client.resource_server!==resourceServerId) return {active:false};
      const subject=this._pairwise(row.account_id,row.audience);
      if(!subject)return {active:false};
      // Explicit response allowlist; internal account identifiers remain provider-only.
      return {active:true,issuer:this.registry.issuer,subject,...(internalAccount===true?{account_id:row.account_id}:{}),client_id:data.client_id,audience:data.audience,tenant:data.tenant,resource:data.resource,scopes:data.scopes,role:data.role,session_id:data.session_id,grant_id:data.grant_id,issued_at:data.issued_at,expires_at:Math.floor(row.expires_ms/1000)};
    });
  }

  async revokeToken({token,clientId}){
    if(typeof token!=='string'||!TOKEN.test(token)||!exact(clientId))return {revoked:true};
    const hash=await sha256Hex(token);
    return this.storage.transactionSync(()=>{
      const row=this.sql.exec("SELECT * FROM fuip_grants_v1 WHERE token_hash=? AND kind='access'",hash).toArray()[0]||this.sql.exec('SELECT * FROM fuip_refresh_v1 WHERE token_hash=?',hash).toArray()[0];
      if(row&&row.client_id===clientId){
        const data=JSON.parse(row.data);
        if(TOKEN.test(data.session_id||''))this._revokeFamily(row.account_id,row.audience,data.session_id);
      }
      return {revoked:true};
    });
  }

  // Called by a trusted account-management service after identity revalidation.
  revokeApplication(identitySessionHash,audience) {
    return this.storage.transactionSync(() => {
      const anchor=this._anchor(identitySessionHash,this.clock());
      if (!anchor || !exact(audience) || audience==='aift-mcp') throw denied();
      for(const table of ['fuip_grants_v1','fuip_refresh_v1','fuip_replay_v1']) this.sql.exec(`DELETE FROM ${table} WHERE account_id=? AND audience=?`,anchor.account_id,audience);
      return {revoked:true};
    });
  }
}
