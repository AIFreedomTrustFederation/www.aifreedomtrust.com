import { DurableObject } from 'cloudflare:workers';
import { authorized, readBoundedJSON, normalize, digest, validId, emptyBody } from './policy.mjs';
import { LeaseStore, pageArgs, listPage, provenance } from './coordination.mjs';
import { GitHubAdmission, readAdmissionPolicy, oidcBearer } from './admission.mjs';
import { RunDispatcher } from './dispatch.mjs';
import { MetadataOutbox, metadataPolicy } from './metadata-outbox.mjs';
const SERVICE='aift-federation-verifier';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'}});
export class VerifierReceipt extends DurableObject {
  constructor(ctx,env){super(ctx,env);
    const sql=ctx.storage.sql;
    // Preserve the exact existing table and namespace. Add a separate local fingerprint table.
    sql.exec(`CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, execution_id TEXT NOT NULL UNIQUE, repository TEXT NOT NULL, commit_sha TEXT NOT NULL, workflow_run_id TEXT, job_id TEXT, environment TEXT, started_at TEXT, completed_at TEXT, outcome TEXT NOT NULL, artifact_checksum TEXT, attestation_ref TEXT, verification_outcome TEXT, publication_status TEXT, deployment_status TEXT, acceptance_status TEXT, checkpoint TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`);
    sql.exec('CREATE TABLE IF NOT EXISTS receipt_fingerprints (execution_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL)');
    sql.exec('CREATE INDEX IF NOT EXISTS receipts_page_v1 ON receipts(created_at,id)');
    this.leases=new LeaseStore(ctx.storage);
    this.admission=new GitHubAdmission(ctx.storage);
    this.dispatcher=new RunDispatcher(ctx.storage,this.leases);
    this.outbox=new MetadataOutbox(ctx.storage);
  }
  async admitGitHubRun(token){
    const policy=readAdmissionPolicy(this.env.OIDC_POLICY_JSON);
    const result=await this.admission.admit(token,policy);
    if(result.state==='admitted'||result.state==='duplicate')await this.armLeaseAlarm();
    return result;
  }
  record(data,fingerprint){
    if(data.execution_id.startsWith('ghrun-'))return {conflict:true};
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
  get(id){return this.ctx.storage.sql.exec('SELECT id,execution_id,repository,commit_sha,workflow_run_id,job_id,environment,outcome,artifact_checksum,verification_outcome,created_at FROM receipts WHERE execution_id=?',id).toArray()[0]??null;}
  list(limit,cursor){return listPage(this.ctx.storage.sql,limit,cursor);}
  dispatchConfig(){try{const policy=readAdmissionPolicy(this.env.OIDC_POLICY_JSON),token=this.env.GITHUB_READ_TOKEN;if(typeof token!=='string'||!token.trim()||/[\r\n]/.test(token))return null;return {policy,token};}catch{return null;}}
  async armLeaseAlarm(){const times=[this.leases.nextExpiry()];if(this.dispatchConfig())times.push(this.dispatcher.nextWake());const persistence=this.persistenceConfig();if(persistence)times.push(this.outbox.nextWake());const due=times.filter(x=>Number.isSafeInteger(x));if(!due.length)return;const next=Math.max(Date.now()+1000,Math.min(...due));const current=await this.ctx.storage.getAlarm();if(current===null||current>next)await this.ctx.storage.setAlarm(next);}
  persistenceConfig(){try{const policy=metadataPolicy(readAdmissionPolicy(this.env.OIDC_POLICY_JSON));return policy&&this.env.DB?{policy,db:this.env.DB}:null;}catch{return null;}}
  async dispatchPending(){const config=this.dispatchConfig();const dispatch=config?await this.dispatcher.poll(config.policy,config.token):{state:'disabled'};const persistence=this.persistenceConfig();const outbox=persistence?await this.outbox.poll(persistence.policy,persistence.db):{state:'disabled'};return {dispatch,outbox};}
  async acquireLease(id,ttl){const result=this.leases.acquire(id,ttl);await this.armLeaseAlarm();return result;}
  async changeLease(id,token,fence,operation,value){const result=this.leases.change(id,token,fence,operation,value);await this.armLeaseAlarm();return result;}
  async alarm(){try{this.leases.expire();await this.dispatchPending();}finally{await this.armLeaseAlarm();}}
  async recoverLeases(){const expired=this.leases.expire();try{return {expired,dispatch:await this.dispatchPending()};}finally{await this.armLeaseAlarm();}}
}
function stub(env){return env.VERIFIER.get(env.VERIFIER.idFromName('federation-receipts'));}
export default {
  async fetch(request,env){
    const path=new URL(request.url).pathname, method=request.method;
    const route=path==='/evidence/oidc'?'oidc-admission':path==='/evidence'?'evidence':path==='/receipts'||path.startsWith('/receipts/')?'receipts':path==='/health'||path==='/'||path==='/status'?'health':'other';
    const executionId=crypto.randomUUID();
    console.log(JSON.stringify({executionId,component:SERVICE,operation:route,sourceCommit:env.SOURCE_COMMIT||'unknown'}));
    if(route==='health'&&method==='GET'){const source=provenance(env);return json({status:source?'ok':'unbound',service:SERVICE,executionId,sourceCommit:source?.commit_sha??null,verification:'not-established'},source?200:503);}
    if(path==='/evidence/oidc'&&method==='POST'){
      const token=oidcBearer(request);if(!token)return json({error:'unauthorized'},401);
      let empty=false;try{empty=await emptyBody(request);}catch{}if(!empty)return json({error:'body_not_allowed'},400);
      try{const result=await stub(env).admitGitHubRun(token);if(result.state==='conflict'||result.state==='replayed')return json({error:result.state},409);return json({...result,verification:'pending'},result.state==='admitted'?201:200);}
      catch(e){const code=e?.message;if(code==='oidc_policy_invalid'||code==='oidc_keys_unavailable'||code==='admission_disabled')return json({error:'admission_unavailable'},503);if(typeof code==='string'&&code.startsWith('oidc_'))return json({error:'unauthorized'},401);return json({error:'storage_unavailable'},503);}
    }
    if(route==='evidence'&&method==='POST'){
      if(!await authorized(request,env.EVIDENCE_WRITE_TOKEN))return json({error:'unauthorized'},401);
      let data;
      try{data=normalize(await readBoundedJSON(request));if(data.execution_id.startsWith('ghrun-'))throw new Error('invalid_body');}catch(e){return json({error:e.message==='too_large'?'too_large':'invalid_body'},e.message==='too_large'?413:400);}
      try{const hash=await digest(data);const result=await stub(env).record({...data,environment:'github-submission',outcome:'submitted',verification_outcome:'pending'},hash);return result.conflict?json({error:'execution_conflict'},409):json({...result,verification:'pending'},result.created?201:200);}catch{ return json({error:'storage_unavailable'},503);}
    }
    if(route==='receipts'&&method==='GET'){
      if(!await authorized(request,env.EVIDENCE_READ_TOKEN))return json({error:'unauthorized'},401);
      try{if(path==='/receipts'){const params=new URL(request.url).searchParams,limit=params.get('limit')??'20',cursor=params.get('cursor');try{pageArgs(limit,cursor);if(params.getAll('limit').length>1||params.getAll('cursor').length>1||params.has('offset'))throw new Error('invalid_page');}catch{return json({error:'invalid_page'},400);}return json({...await stub(env).list(limit,cursor),verification:'not-established'});} const id=path.slice('/receipts/'.length);if(!validId(id))return json({error:'invalid_id'},400);const row=await stub(env).get(id);return row?json({receipt:row,verification:'not-established'}):json({error:'not_found'},404);}catch{return json({error:'storage_unavailable'},503);}
    }
    return json({error:'not_found'},404);
  },
  async scheduled(event,env){
    const source=provenance(env);if(!source||!Number.isSafeInteger(event.scheduledTime)||event.scheduledTime<=0)throw new Error('unbound_scheduled_execution');
    await stub(env).recoverLeases();
    const data={execution_id:`cron-${event.scheduledTime}`,...source,environment:'cloudflare-cron',outcome:'scheduled',verification_outcome:'self-recorded'};
    const result=await stub(env).record(data,await digest(data));if(result.conflict)throw new Error('scheduled_identity_conflict');console.log(JSON.stringify({component:SERVICE,operation:'scheduled',executionId:data.execution_id,created:result.created}));
  }
};
