import { verifyIdentity, ISSUER } from './github-oidc.mjs';
import { digest } from './policy.mjs';

// Only a verified GitHub JWT can produce this admission. This is not execution acceptance.
export function readAdmissionPolicy(value){
  if(typeof value!=='string'||!value||value.length>8192)throw new Error('admission_disabled');
  let policy;try{policy=JSON.parse(value);}catch{throw new Error('oidc_policy_invalid');}
  if(!policy||typeof policy!=='object'||Array.isArray(policy))throw new Error('oidc_policy_invalid');
  return policy;
}
export function oidcBearer(request){
  const header=request.headers.get('authorization')??'';
  if(header.length>16391||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(header))return null;
  return header.slice(7);
}
export class GitHubAdmission {
  constructor(storage,{clock=()=>Math.floor(Date.now()/1000),uuid=()=>crypto.randomUUID(),fetcher=fetch}={}){
    this.storage=storage;this.sql=storage.sql;this.clock=clock;this.uuid=uuid;this.fetcher=fetcher;
    this.sql.exec('CREATE TABLE IF NOT EXISTS github_admission_v1 (execution_id TEXT PRIMARY KEY, identity_json TEXT NOT NULL, identity_hash TEXT NOT NULL, admitted_at TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS github_admission_jti_v1 (jti TEXT PRIMARY KEY, execution_id TEXT NOT NULL, identity_hash TEXT NOT NULL, expires_at INTEGER NOT NULL)');
  }
  async admit(token,policy){
    const identity=await verifyIdentity(token,policy,{fetcher:this.fetcher,now:this.clock()});
    const id='ghrun-'+identity.repository_id+'-'+identity.run_id+'-'+identity.run_attempt;
    const envelope={version:1,issuer:ISSUER,audience:policy.audience,subject:policy.subject,
      owner_id:policy.owner_id,repository:identity.repository,repository_id:identity.repository_id,
      workflow_id:identity.workflow_id,workflow_ref:identity.workflow_ref,workflow_sha:policy.workflow_sha,
      run_id:identity.run_id,run_attempt:identity.run_attempt,commit_sha:identity.commit_sha,event:identity.event,
      scope:'workflow-run-metadata-only'};
    const hash=await digest(envelope),serialized=JSON.stringify(envelope);
    return this.storage.transactionSync(()=>{
      const now=this.clock();if(!Number.isSafeInteger(now)||identity.expires_at<=now)throw new Error('oidc_claim_mismatch');
      const spent=this.sql.exec('SELECT execution_id FROM github_admission_jti_v1 WHERE jti=?',identity.jti).toArray()[0];
      if(spent)return {state:'replayed'};
      const old=this.sql.exec('SELECT id,repository,commit_sha,workflow_run_id,environment,outcome,verification_outcome FROM receipts WHERE execution_id=?',id).toArray()[0];
      const admission=this.sql.exec('SELECT identity_json,identity_hash FROM github_admission_v1 WHERE execution_id=?',id).toArray()[0];
      const fp=this.sql.exec('SELECT fingerprint FROM receipt_fingerprints WHERE execution_id=?',id).toArray()[0];
      if(old||admission||fp){
        if(!old||!admission||!fp||admission.identity_hash!==hash||admission.identity_json!==serialized||fp.fingerprint!==hash||
           old.repository!==identity.repository||old.commit_sha!==identity.commit_sha||old.workflow_run_id!==identity.run_id||
           old.environment!=='github-submission'||old.outcome!=='submitted'||old.verification_outcome!=='pending')return {state:'conflict'};
        // A fresh token for the same run acknowledges an existing record without changing it.
        // Only the original admission token is consumed, so ledger size is one entry per run.
        return {state:'duplicate',execution_id:id,id:old.id};
      }
      const rid=this.uuid(),stamp=new Date(now*1000).toISOString();
      this.sql.exec('INSERT INTO receipts (id,execution_id,repository,commit_sha,workflow_run_id,job_id,environment,outcome,artifact_checksum,verification_outcome,created_at,updated_at) VALUES (?,?,?,?,?,NULL,?,?,NULL,?,?,?)',rid,id,identity.repository,identity.commit_sha,identity.run_id,'github-submission','submitted','pending',stamp,stamp);
      this.sql.exec('INSERT INTO receipt_fingerprints(execution_id,fingerprint) VALUES(?,?)',id,hash);
      this.sql.exec('INSERT INTO github_admission_v1(execution_id,identity_json,identity_hash,admitted_at) VALUES(?,?,?,?)',id,serialized,hash,stamp);
      this.sql.exec('INSERT INTO github_admission_jti_v1(jti,execution_id,identity_hash,expires_at) VALUES(?,?,?,?)',identity.jti,id,hash,identity.expires_at);
      return {state:'admitted',execution_id:id,id:rid};
    });
  }
}
