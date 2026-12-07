import { DurableObject } from 'cloudflare:workers';
import { authorized, readBoundedJSON, normalize, digest, validId } from './policy.mjs';
const SERVICE='aift-federation-verifier';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'}});
export class VerifierReceipt extends DurableObject {
  constructor(ctx,env){super(ctx,env);
    const sql=ctx.storage.sql;
    // Preserve the exact existing table and namespace. Add a separate local fingerprint table.
    sql.exec(`CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, execution_id TEXT NOT NULL UNIQUE, repository TEXT NOT NULL, commit_sha TEXT NOT NULL, workflow_run_id TEXT, job_id TEXT, environment TEXT, started_at TEXT, completed_at TEXT, outcome TEXT NOT NULL, artifact_checksum TEXT, attestation_ref TEXT, verification_outcome TEXT, publication_status TEXT, deployment_status TEXT, acceptance_status TEXT, checkpoint TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`);
    sql.exec('CREATE TABLE IF NOT EXISTS receipt_fingerprints (execution_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL)');
  }
  record(data,fingerprint){
    const sql=this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(()=>{
      const old=sql.exec('SELECT id FROM receipts WHERE execution_id=?',data.execution_id).toArray()[0];
      if(old){const prior=sql.exec('SELECT fingerprint FROM receipt_fingerprints WHERE execution_id=?',data.execution_id).toArray()[0];return prior?.fingerprint===fingerprint?{created:false,duplicate:true,id:old.id}:{conflict:true};}
      const id=crypto.randomUUID(),now=new Date().toISOString();
      sql.exec('INSERT INTO receipts (id,execution_id,repository,commit_sha,workflow_run_id,job_id,environment,outcome,artifact_checksum,verification_outcome,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',id,data.execution_id,data.repository,data.commit_sha,data.workflow_run_id??null,data.job_id??null,data.environment,data.outcome,data.artifact_checksum??null,data.verification_outcome,now,now);
      sql.exec('INSERT INTO receipt_fingerprints (execution_id,fingerprint) VALUES (?,?)',data.execution_id,fingerprint);
      return {created:true,id};
    });
  }
  get(id){return this.ctx.storage.sql.exec('SELECT id,execution_id,repository,commit_sha,workflow_run_id,job_id,environment,outcome,artifact_checksum,created_at FROM receipts WHERE execution_id=?',id).toArray()[0]??null;}
  list(){return this.ctx.storage.sql.exec('SELECT id,execution_id,repository,commit_sha,environment,outcome,created_at FROM receipts ORDER BY created_at DESC LIMIT 50').toArray();}
}
function stub(env){return env.VERIFIER.get(env.VERIFIER.idFromName('federation-receipts'));}
export default {
  async fetch(request,env){
    const path=new URL(request.url).pathname, method=request.method;
    const route=path==='/evidence'?'evidence':path==='/receipts'||path.startsWith('/receipts/')?'receipts':path==='/health'||path==='/'||path==='/status'?'health':'other';
    const executionId=crypto.randomUUID();
    console.log(JSON.stringify({executionId,component:SERVICE,operation:route,sourceCommit:env.SOURCE_COMMIT||'unknown'}));
    if(route==='health'&&method==='GET')return json({status:'ok',service:SERVICE,executionId,sourceCommit:env.SOURCE_COMMIT||'unknown',verification:'not-established'});
    if(route==='evidence'&&method==='POST'){
      if(!await authorized(request,env.EVIDENCE_WRITE_TOKEN))return json({error:'unauthorized'},401);
      let data;
      try{data=normalize(await readBoundedJSON(request));}catch(e){return json({error:e.message==='too_large'?'too_large':'invalid_body'},e.message==='too_large'?413:400);}
      try{const hash=await digest(data);const result=await stub(env).record({...data,environment:'github-submission',outcome:'submitted',verification_outcome:'pending'},hash);return result.conflict?json({error:'execution_conflict'},409):json({...result,verification:'pending'},result.created?201:200);}catch{ return json({error:'storage_unavailable'},503);}
    }
    if(route==='receipts'&&method==='GET'){
      if(!await authorized(request,env.EVIDENCE_READ_TOKEN))return json({error:'unauthorized'},401);
      try{if(path==='/receipts')return json({receipts:await stub(env).list(),verification:'not-established'}); const id=path.slice('/receipts/'.length);if(!validId(id))return json({error:'invalid_id'},400);const row=await stub(env).get(id);return row?json({receipt:row,verification:'not-established'}):json({error:'not_found'},404);}catch{return json({error:'storage_unavailable'},503);}
    }
    return json({error:'not_found'},404);
  },
  async scheduled(event,env){
    const data={execution_id:`cron-${event.scheduledTime}`,repository:env.SOURCE_REPOSITORY||'unbound',commit_sha:env.SOURCE_COMMIT||'unbound',environment:'cloudflare-cron',outcome:'scheduled',verification_outcome:'self-recorded'};
    const result=await stub(env).record(data,await digest(data));if(result.conflict)throw new Error('scheduled_identity_conflict');console.log(JSON.stringify({component:SERVICE,operation:'scheduled',executionId:data.execution_id,created:result.created}));
  }
};
