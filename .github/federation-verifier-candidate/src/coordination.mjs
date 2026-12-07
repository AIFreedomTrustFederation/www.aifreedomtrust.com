import { validId } from './policy.mjs';
export const MAX_ATTEMPTS=5, MAX_TTL=300000, MAX_LEASE_AGE=1800000;
const TIME=/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{3}Z)?$/;
export function pageArgs(limit='20',cursor=null){
  if(typeof limit!=='string'||!/^[1-9]\d?$/.test(limit)||Number(limit)>50)throw new Error('invalid_page');
  let after=null;
  if(cursor!==null){
    if(typeof cursor!=='string'||cursor.length>200)throw new Error('invalid_page');
    try{after=JSON.parse(cursor);}catch{throw new Error('invalid_page');}
    if(!Array.isArray(after)||after.length!==2||typeof after[0]!=='string'||!TIME.test(after[0])||!validId(after[1]))throw new Error('invalid_page');
  }
  return {limit:Number(limit),after};
}
export function provenance(env){
  const sha=env.SOURCE_COMMIT,repo=env.SOURCE_REPOSITORY;
  return typeof sha==='string'&&/^[0-9a-f]{40}$/.test(sha)&&repo==='AIFreedomTrustFederation/www.aifreedomtrust.com'?{repository:repo,commit_sha:sha}:null;
}
export function listPage(sql,limit='20',cursor=null){
  const p=pageArgs(limit,cursor),fields='id,execution_id,repository,commit_sha,environment,outcome,created_at';
  const rows=p.after?sql.exec(`SELECT ${fields} FROM receipts WHERE (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC,id DESC LIMIT ?`,p.after[0],p.after[0],p.after[1],p.limit+1).toArray():sql.exec(`SELECT ${fields} FROM receipts ORDER BY created_at DESC,id DESC LIMIT ?`,p.limit+1).toArray();
  const receipts=rows.slice(0,p.limit),last=receipts.at(-1);
  return {receipts,next_cursor:rows.length>p.limit?JSON.stringify([last.created_at,last.id]):null};
}
function validTime(now){if(!Number.isSafeInteger(now)||now<0||now>Number.MAX_SAFE_INTEGER-MAX_LEASE_AGE)throw new Error('invalid_clock');}
function validTTL(ttl){if(!Number.isSafeInteger(ttl)||ttl<1000||ttl>MAX_TTL)throw new Error('invalid_ttl');}
// Coordination only; a lease or checkpoint never authorizes a verification receipt.
export class LeaseStore {
  constructor(storage,{clock=Date.now,token=()=>crypto.randomUUID()}={}){this.storage=storage;this.sql=storage.sql;this.clock=clock;this.token=token;
    this.sql.exec('CREATE TABLE IF NOT EXISTS execution_leases_v1 (execution_id TEXT PRIMARY KEY, fence INTEGER NOT NULL, token TEXT, expires_ms INTEGER NOT NULL, started_ms INTEGER NOT NULL, attempts INTEGER NOT NULL, state TEXT NOT NULL, checkpoint TEXT)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS execution_leases_v1_due ON execution_leases_v1(state,expires_ms)');
  }
  get(id){return this.sql.exec('SELECT * FROM execution_leases_v1 WHERE execution_id=?',id).toArray()[0]??null;}
  acquire(id,ttl=60000){
    if(!validId(id)||id.startsWith('cron-'))throw new Error('invalid_id');validTTL(ttl);
    return this.storage.transactionSync(()=>{
      const now=this.clock();validTime(now);
      const eligible=this.sql.exec("SELECT execution_id FROM receipts WHERE execution_id=? AND environment='github-submission' AND outcome='submitted' AND verification_outcome='pending'",id).toArray()[0];
      if(!eligible)return {state:'not_eligible'};
      const old=this.get(id);
      if(old?.state==='leased'&&old.expires_ms>now)return {state:'busy'};
      if(old?.state==='complete'||old?.state==='exhausted')return {state:old.state};
      if(old&&old.attempts>=MAX_ATTEMPTS){this.sql.exec("UPDATE execution_leases_v1 SET state='exhausted',token=NULL WHERE execution_id=?",id);return {state:'exhausted'};}
      const fence=(old?.fence??0)+1,attempts=(old?.attempts??0)+1,token=this.token(),expires=now+ttl;
      if(!Number.isSafeInteger(fence)||!validId(token))throw new Error('invalid_lease');
      this.sql.exec("INSERT INTO execution_leases_v1(execution_id,fence,token,expires_ms,started_ms,attempts,state,checkpoint) VALUES(?,?,?,?,?,?,'leased',?) ON CONFLICT(execution_id) DO UPDATE SET fence=excluded.fence,token=excluded.token,expires_ms=excluded.expires_ms,started_ms=excluded.started_ms,attempts=excluded.attempts,state='leased'",id,fence,token,expires,now,attempts,old?.checkpoint??null);
      return {state:'leased',token,fence,expires_ms:expires,attempts,checkpoint:old?.checkpoint??null};
    });
  }
  change(id,token,fence,operation,value){
    if(!validId(id)||!validId(token)||!Number.isSafeInteger(fence)||fence<1)throw new Error('invalid_lease');
    if(operation==='renew')validTTL(value);
    else if(operation==='checkpoint'){if(typeof value!=='string'||new TextEncoder().encode(value).length>4096)throw new Error('invalid_checkpoint');}
    else if(!['release','complete'].includes(operation))throw new Error('invalid_operation');
    return this.storage.transactionSync(()=>{
      const now=this.clock();validTime(now);const row=this.get(id);
      if(!row||row.state!=='leased'||row.token!==token||row.fence!==fence||row.expires_ms<=now||row.started_ms+MAX_LEASE_AGE<=now)return {state:'stale'};
      if(operation==='renew'){
        const expires=Math.min(row.started_ms+MAX_LEASE_AGE,Math.max(row.expires_ms,now+value));
        this.sql.exec('UPDATE execution_leases_v1 SET expires_ms=? WHERE execution_id=?',expires,id);return {state:'leased',expires_ms:expires,fence};
      }
      if(operation==='checkpoint'){this.sql.exec('UPDATE execution_leases_v1 SET checkpoint=? WHERE execution_id=?',value,id);return {state:'checkpointed',fence};}
      const state=operation==='complete'?'complete':row.attempts>=MAX_ATTEMPTS?'exhausted':'idle';
      this.sql.exec('UPDATE execution_leases_v1 SET state=?,token=NULL WHERE execution_id=?',state,id);return {state};
    });
  }
  expire(){return this.storage.transactionSync(()=>{const now=this.clock();validTime(now);const rows=this.sql.exec("SELECT execution_id,attempts FROM execution_leases_v1 WHERE state='leased' AND expires_ms<=? ORDER BY expires_ms,execution_id LIMIT 50",now).toArray();for(const row of rows)this.sql.exec('UPDATE execution_leases_v1 SET state=?,token=NULL WHERE execution_id=?',row.attempts>=MAX_ATTEMPTS?'exhausted':'idle',row.execution_id);return rows.length;});}
  nextExpiry(){return this.sql.exec("SELECT MIN(expires_ms) AS next FROM execution_leases_v1 WHERE state='leased'").toArray()[0]?.next??null;}
}
