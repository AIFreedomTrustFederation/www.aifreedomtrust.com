import {digest} from './policy.mjs';
import {ISSUER} from './github-oidc.mjs';
import {persistReceipt} from './d1-receipt.mjs';
const SCOPE='workflow-run-metadata-only', OUTCOME='verified_run_metadata', MAX=5, TTL=60000, BATCH=3;
const BASE=" FROM github_run_observation_v1 v JOIN github_admission_v1 a ON a.execution_id=v.execution_id JOIN receipt_fingerprints f ON f.execution_id=a.execution_id JOIN receipts r ON r.execution_id=a.execution_id LEFT JOIN verified_metadata_outbox_v1 o ON o.execution_id=a.execution_id WHERE v.state='metadata_matched' AND o.execution_id IS NULL";
const SELECT="SELECT a.execution_id,a.identity_json,a.identity_hash,f.fingerprint,r.id,r.repository,r.commit_sha,r.workflow_run_id,r.job_id,r.artifact_checksum,r.environment,r.outcome,r.verification_outcome,v.observation_json,v.observed_at";
export function metadataPolicy(p){
  if(!p||p.receipt_scope!==SCOPE||p.artifact_requirement!=='none'||p.job_requirement!=='none'||p.branch!=='main'||!Array.isArray(p.events)||!p.events.length||!p.events.every(e=>['push','schedule','workflow_dispatch'].includes(e)))return null;
  const fields=['repository','repository_id','owner_id','workflow_id','workflow_path','workflow_sha','branch','audience','subject','receipt_scope','artifact_requirement','job_requirement'];
  if(fields.some(k=>typeof p[k]!=='string'||!p[k]))return null;
  return {...Object.fromEntries(fields.map(k=>[k,p[k]])),events:[...new Set(p.events)].sort()};
}
function envelope(row,p){
  if(!p||row.identity_hash!==row.fingerprint||row.environment!=='github-submission'||row.outcome!=='submitted'||row.verification_outcome!=='pending'||row.job_id!==null||row.artifact_checksum!==null)return null;
  let x,v;try{x=JSON.parse(row.identity_json);v=JSON.parse(row.observation_json);}catch{return null;}
  if(!x||!v||x.version!==1||x.scope!==SCOPE||x.issuer!==ISSUER||x.audience!==p.audience||x.subject!==p.subject||x.owner_id!==p.owner_id||x.repository!==p.repository||x.repository_id!==p.repository_id||x.workflow_id!==p.workflow_id||x.workflow_sha!==p.workflow_sha||x.commit_sha!==p.workflow_sha||x.workflow_ref!==p.repository+'/'+p.workflow_path+'@refs/heads/main'||!p.events.includes(x.event)||row.execution_id!=='ghrun-'+x.repository_id+'-'+x.run_id+'-'+x.run_attempt||row.repository!==x.repository||row.commit_sha!==x.commit_sha||row.workflow_run_id!==x.run_id)return null;
  const m=v.metadata;
  if(v.state!=='metadata_matched'||v.scope!==SCOPE||v.identity_hash!==row.identity_hash||v.artifact_verified!==false||v.acceptance!=='not-established'||!m||m.state!=='run_metadata_matched'||m.repository!==x.repository||m.repository_id!==x.repository_id||m.workflow_id!==x.workflow_id||m.workflow_path!==p.workflow_path||m.run_id!==x.run_id||m.run_attempt!==x.run_attempt||m.commit_sha!==x.commit_sha||m.event!==x.event||m.head_branch!==p.branch||m.conclusion!=='success')return null;
  return {version:1,scope:SCOPE,identity:x,identity_hash:row.identity_hash,metadata:m,observed_at:row.observed_at,policy:p,artifact_verification:'not-required-by-policy',job_verification:'not-required-by-policy',operational_acceptance:'not-established'};
}
export class MetadataOutbox{
  constructor(storage,{clock=Date.now,uuid=()=>crypto.randomUUID(),persist=persistReceipt}={}){
    this.storage=storage;this.sql=storage.sql;this.clock=clock;this.uuid=uuid;this.persist=persist;
    this.sql.exec("CREATE TABLE IF NOT EXISTS verified_metadata_outbox_v1 (execution_id TEXT PRIMARY KEY, payload TEXT, evidence_json TEXT, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, fence INTEGER NOT NULL DEFAULT 0, token TEXT, expires_ms INTEGER NOT NULL DEFAULT 0, next_ms INTEGER NOT NULL DEFAULT 0, reason TEXT)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS metadata_outbox_due_v1 ON verified_metadata_outbox_v1(state,next_ms,expires_ms)");
  }
  nextWake(){
    const staged=this.sql.exec("SELECT 1 AS due"+BASE+" LIMIT 1").toArray()[0];
    if(staged)return 0;
    return this.sql.exec("SELECT MIN(CASE WHEN state='leased' THEN expires_ms ELSE next_ms END) AS due FROM verified_metadata_outbox_v1 WHERE state IN ('pending','leased')").toArray()[0]?.due??null;
  }
  async stage(policy){
    const p=metadataPolicy(policy);if(!p)return [];
    const results=[];
    for(const row of this.sql.exec(SELECT+BASE+" ORDER BY v.observed_at,a.execution_id LIMIT ?",BATCH).toArray()){
      const e=envelope(row,p);
      const valid=e&&await digest(e.identity)===row.identity_hash;
      const hash=valid?await digest(e):null;
      const payload=valid?JSON.stringify({id:row.id,execution_id:row.execution_id,repository:row.repository,commit_sha:row.commit_sha,workflow_run_id:row.workflow_run_id,outcome:OUTCOME,verified_at:row.observed_at,evidence_hash:hash}):null;
      results.push(this.storage.transactionSync(()=>{
        const current=this.sql.exec(SELECT+BASE+" AND a.execution_id=?",row.execution_id).toArray()[0];
        if(!current||JSON.stringify(current)!==JSON.stringify(row))return {execution_id:row.execution_id,state:'stale'};
        const state=valid?'pending':'quarantined';
        this.sql.exec("INSERT INTO verified_metadata_outbox_v1(execution_id,payload,evidence_json,state,reason) VALUES(?,?,?,?,?)",row.execution_id,payload,valid?JSON.stringify(e):null,state,valid?null:'scope_or_evidence_mismatch');
        return {execution_id:row.execution_id,state};
      }));
    }
    return results;
  }
  claim(){
    return this.storage.transactionSync(()=>{
      const now=this.clock();
      this.sql.exec("UPDATE verified_metadata_outbox_v1 SET state='exhausted',token=NULL,reason='retry_limit_unconfirmed' WHERE state='leased' AND expires_ms<=? AND attempts>=?",now,MAX);
      const r=this.sql.exec("SELECT * FROM verified_metadata_outbox_v1 WHERE attempts<? AND ((state='pending' AND next_ms<=?) OR (state='leased' AND expires_ms<=?)) ORDER BY next_ms,execution_id LIMIT 1",MAX,now,now).toArray()[0];
      if(!r)return null;
      const token=this.uuid(),fence=r.fence+1;
      this.sql.exec("UPDATE verified_metadata_outbox_v1 SET state='leased',attempts=attempts+1,fence=?,token=?,expires_ms=? WHERE execution_id=?",fence,token,now+TTL,r.execution_id);
      return {...r,token,fence,attempts:r.attempts+1,expires_ms:now+TTL};
    });
  }
  owns(r){const row=this.sql.exec("SELECT state,fence,token,expires_ms,payload,evidence_json FROM verified_metadata_outbox_v1 WHERE execution_id=?",r.execution_id).toArray()[0];return row?.state==='leased'&&row.fence===r.fence&&row.token===r.token&&row.expires_ms>this.clock()&&row.payload===r.payload&&row.evidence_json===r.evidence_json;}
  finish(r,state,reason){
    return this.storage.transactionSync(()=>{
      if(!this.owns(r))return {execution_id:r.execution_id,state:'stale'};
      if(state==='pending'&&r.attempts>=MAX){state='exhausted';reason='retry_limit_unconfirmed';}
      const next=state==='pending'?this.clock()+Math.min(3600000,60000*2**(r.attempts-1)):0;
      this.sql.exec("UPDATE verified_metadata_outbox_v1 SET state=?,reason=?,next_ms=?,token=NULL WHERE execution_id=?",state,reason,next,r.execution_id);
      return {execution_id:r.execution_id,state};
    });
  }
  async poll(policy,db){
    const p=metadataPolicy(policy);if(!p||!db)return {state:'disabled'};
    const staged=await this.stage(p),results=[];
    for(let i=0;i<BATCH;i++){
      const row=this.claim();if(!row)break;
      let state='pending',reason='d1_unconfirmed';
      try{
        const e=JSON.parse(row.evidence_json),r=JSON.parse(row.payload);
        const valid=e?.scope===SCOPE&&e.version===1&&e.operational_acceptance==='not-established'&&e.artifact_verification==='not-required-by-policy'&&e.job_verification==='not-required-by-policy'&&JSON.stringify(e.policy)===JSON.stringify(p)&&r?.outcome===OUTCOME&&r.execution_id===row.execution_id&&r.repository===e.identity.repository&&r.commit_sha===e.identity.commit_sha&&r.workflow_run_id===e.identity.run_id&&r.verified_at===e.observed_at&&r.evidence_hash===await digest(e)&&e.identity_hash===await digest(e.identity);
        if(!valid){state='quarantined';reason='immutable_evidence_or_policy_mismatch';}
        else if(!this.owns(row)){results.push({execution_id:row.execution_id,state:'stale'});continue;}
        else{
          const result=await this.persist(db,r);
          if(result.state==='persisted'&&result.id===r.id&&result.execution_id===r.execution_id){state='persisted';reason=null;}
          else if(result.state==='conflict'){state='quarantined';reason='d1_conflict';}
        }
      }catch(e){if(e?.message==='invalid_receipt'){state='quarantined';reason='invalid_receipt';}}
      results.push(this.finish(row,state,reason));
    }
    return {state:'processed',staged,results};
  }
}
