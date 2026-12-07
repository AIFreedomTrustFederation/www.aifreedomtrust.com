import { inspectRun } from './github-run.mjs';
import { digest } from './policy.mjs';
import { ISSUER } from './github-oidc.mjs';
import { MAX_ATTEMPTS } from './coordination.mjs';
const SCOPE='workflow-run-metadata-only';
const TTL=60000;
const BATCH=3;
const DUE_FROM=" FROM github_admission_v1 a JOIN receipts r ON r.execution_id=a.execution_id JOIN receipt_fingerprints f ON f.execution_id=a.execution_id LEFT JOIN execution_leases_v1 l ON l.execution_id=a.execution_id LEFT JOIN github_run_observation_v1 v ON v.execution_id=a.execution_id WHERE r.environment='github-submission' AND r.outcome='submitted' AND r.verification_outcome='pending' AND a.identity_hash=f.fingerprint AND COALESCE(l.attempts,0)<5 AND COALESCE(l.state,'idle') NOT IN ('complete','exhausted') AND COALESCE(v.state,'retry')='retry'";
function matchesPolicy(x,p){
  if(!x||!p||p.branch!=='main'||!Array.isArray(p.events))return false;
  return x.version===1&&x.scope===SCOPE&&x.issuer===ISSUER&&x.audience===p.audience&&x.subject===p.subject&&x.owner_id===p.owner_id&&x.repository===p.repository&&x.repository_id===p.repository_id&&x.workflow_id===p.workflow_id&&x.workflow_sha===p.workflow_sha&&x.commit_sha===p.workflow_sha&&x.workflow_ref===p.repository+'/'+p.workflow_path+'@refs/heads/'+p.branch&&p.events.includes(x.event);
}
export class RunDispatcher {
  constructor(storage,leases,{clock=Date.now,inspect=inspectRun}={}){
    this.storage=storage;this.sql=storage.sql;this.leases=leases;this.clock=clock;this.inspect=inspect;
    this.sql.exec("CREATE TABLE IF NOT EXISTS github_run_observation_v1 (execution_id TEXT PRIMARY KEY, state TEXT NOT NULL, next_ms INTEGER NOT NULL, observed_at TEXT NOT NULL, observation_json TEXT NOT NULL)");
  }
  nextWake(){
    const r=this.sql.exec("SELECT MIN(MAX(COALESCE(v.next_ms,0),CASE WHEN l.state='leased' THEN l.expires_ms ELSE 0 END)) AS due"+DUE_FROM).toArray()[0];return r?.due??null;
  }
  candidates(now){
    return this.sql.exec("SELECT a.execution_id,a.identity_json,a.identity_hash,r.repository,r.commit_sha,r.workflow_run_id"+DUE_FROM+" AND COALESCE(v.next_ms,0)<=? AND (l.state IS NULL OR l.state!='leased' OR l.expires_ms<=?) ORDER BY COALESCE(v.next_ms,0),a.admitted_at,a.execution_id LIMIT ?",now,now,BATCH).toArray();
  }
  async poll(policy,token){
    if(!policy||typeof token!=='string'||!token.trim())return {state:'disabled'};
    const results=[];
    for(const row of this.candidates(this.clock())){
      const lease=this.leases.acquire(row.execution_id,TTL);
      if(lease.state!=='leased')continue;
      let observation={state:'retry',reason:'verification_unavailable'};
      try{
        const x=JSON.parse(row.identity_json);
        if(!matchesPolicy(x,policy)||await digest(x)!==row.identity_hash||row.execution_id!=='ghrun-'+x.repository_id+'-'+x.run_id+'-'+x.run_attempt||row.repository!==x.repository||row.commit_sha!==x.commit_sha||row.workflow_run_id!==x.run_id){
          observation={state:'rejected',reason:'admission_or_policy_mismatch'};
        }else{
          const m=await this.inspect(x,policy,{token,signal:AbortSignal.timeout(10000)});
          if(m.state==='pending')observation={state:'retry',reason:'run_not_completed'};
          else if(m.state==='not_successful')observation={state:'not_successful',reason:'run_not_successful'};
          else if(m.state==='run_metadata_matched'&&m.repository===x.repository&&m.repository_id===x.repository_id&&m.workflow_id===x.workflow_id&&m.run_id===x.run_id&&m.run_attempt===x.run_attempt&&m.commit_sha===x.commit_sha&&m.event===x.event&&m.head_branch===policy.branch&&m.workflow_path===policy.workflow_path&&m.conclusion==='success'){
            observation={state:'metadata_matched',scope:SCOPE,identity_hash:row.identity_hash,metadata:m,artifact_verified:false,acceptance:'not-established'};
          }else observation={state:'rejected',reason:'run_identity_mismatch'};
        }
      }catch(e){if(e?.message==='run_identity_mismatch'||e?.message==='invalid_run_claim'||e?.message==='invalid_trusted_policy')observation={state:'rejected',reason:'run_identity_mismatch'};}
      results.push(this.finish(row,lease,observation));
    }
    return {state:'processed',results};
  }
  finish(row,lease,observation){
    return this.storage.transactionSync(()=>{
      const now=this.clock(),l=this.leases.get(row.execution_id);
      const a=this.sql.exec("SELECT identity_hash,identity_json FROM github_admission_v1 WHERE execution_id=?",row.execution_id).toArray()[0];
      const r=this.sql.exec("SELECT repository,commit_sha,workflow_run_id,verification_outcome,outcome,environment FROM receipts WHERE execution_id=?",row.execution_id).toArray()[0];
      const fp=this.sql.exec("SELECT fingerprint FROM receipt_fingerprints WHERE execution_id=?",row.execution_id).toArray()[0];
      if(!l||l.state!=='leased'||l.fence!==lease.fence||l.token!==lease.token||l.expires_ms<=now||!a||a.identity_hash!==row.identity_hash||a.identity_json!==row.identity_json||fp?.fingerprint!==row.identity_hash||r?.repository!==row.repository||r?.commit_sha!==row.commit_sha||r?.workflow_run_id!==row.workflow_run_id||r?.verification_outcome!=='pending'||r?.outcome!=='submitted'||r?.environment!=='github-submission')return {execution_id:row.execution_id,state:'stale'};
      if(observation.state==='retry'&&l.attempts>=MAX_ATTEMPTS)observation={state:'exhausted',reason:observation.reason};
      const state=observation.state,next=state==='retry'?now+Math.min(3600000,300000*2**(l.attempts-1)):0;
      const stamp=new Date(now).toISOString();
      this.sql.exec("INSERT INTO github_run_observation_v1(execution_id,state,next_ms,observed_at,observation_json) VALUES(?,?,?,?,?) ON CONFLICT(execution_id) DO UPDATE SET state=excluded.state,next_ms=excluded.next_ms,observed_at=excluded.observed_at,observation_json=excluded.observation_json",row.execution_id,state,next,stamp,JSON.stringify(observation));
      this.sql.exec("UPDATE execution_leases_v1 SET state=?,token=NULL,checkpoint=? WHERE execution_id=?",state==='retry'?'idle':state==='exhausted'?'exhausted':'complete',JSON.stringify({state,observed_at:stamp}),row.execution_id);
      return {execution_id:row.execution_id,state};
    });
  }
}
